/**
 * The write half of an `mcp.json`, as the settings page edits one: the user's
 * `~/.eta/mcp.json` or a project's `.mcp.json`.
 *
 * The file is read whole every time (the user may edit it by hand), and written whole. Because it
 * is written whole, a file that cannot be read whole refuses every change: one broken file fails
 * the read, and nothing is written until the user fixes it. What a save does not name is left as
 * it is: the other entries, and the edited entry's fields the form does not know (headers,
 * lifecycle, tool filters, anything unknown). A transport change drops only the fields that would
 * describe the other transport.
 */
import type { McpServerEntry } from "./types";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { parseMcpServers } from "./config";

/** The user's file: one per machine, every project's sessions see it. */
export function globalMcpPath(home: string): string {
  return join(home, ".eta", "mcp.json");
}

/** A project's file, beside its sessions. */
export function projectMcpPath(directory: string): string {
  return join(directory, ".mcp.json");
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The file is there but cannot be used as a whole. Nothing may be written over it until it is
 * fixed, or the next write would drop what could not be read.
 */
export class McpFileError extends Error {
  readonly path: string;
  constructor(path: string, reason: string) {
    super(
      `${path} ${reason}. Fix the file by hand; nothing is changed until it reads.`,
    );
    this.name = "McpFileError";
    this.path = path;
  }
}

const NAME_MAX = 128;

/**
 * The server's name as the file should hold it: what the user typed, trimmed. Throws with words a
 * person can act on when it does not hold up.
 */
export function checkServerName(raw: string): string {
  const name = raw.trim();
  if (name === "") throw new Error("the name is empty");
  if (name.length > NAME_MAX)
    throw new Error(`the name is longer than ${NAME_MAX} characters`);
  if (/\p{Cc}/u.test(name)) throw new Error("the name has control characters");
  // A plugin's source prefix (`McpHost`): a file server of that name could never be told apart
  // from one a plugin declares, and would be shown where the plugin's is.
  if (name.startsWith("plugin:"))
    throw new Error(
      'the name cannot start with "plugin:"; that prefix is for servers a plugin declares',
    );
  return name;
}

function optionalStrings(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string"))
    throw new Error(`${field} is a list of strings`);
  return value.length > 0 ? [...value] : undefined;
}

function optionalStringRecord(
  value: unknown,
  field: string,
): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${field} is an object of strings`);
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key.trim() === "")
      throw new Error(`${field} has an entry with an empty name`);
    if (typeof item !== "string")
      throw new Error(`the ${field} entry ${key} is not a string`);
    out[key] = item;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function optionalText(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "")
    throw new Error(`${field} is a non-empty string`);
  return value;
}

function optionalFlag(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new Error(`${field} is true or false`);
  return value;
}

function httpUrlOf(raw: string): string {
  const url = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${JSON.stringify(url)} is not an address`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    throw new Error(`${JSON.stringify(url)} is not an http(s) address`);
  return url;
}

/**
 * One server entry as the form sends it, as the file should hold it: the transport it names and
 * nothing else. Throws with words a person can act on; anything it does not know is ignored, the
 * way the reader ignores what a file holds beyond this.
 */
export function checkServerEntry(raw: unknown): McpServerEntry {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error("an MCP server is an object");
  const value = raw as Record<string, unknown>;
  const command = typeof value.command === "string" ? value.command.trim() : "";
  const url = typeof value.url === "string" ? value.url.trim() : "";
  if (command !== "" && url !== "")
    throw new Error(
      'a server is reached by a "url" or started by a "command", not both',
    );
  const entry: McpServerEntry = {};
  if (command !== "") {
    entry.command = command;
    const args = optionalStrings(value.args, "args");
    if (args) entry.args = args;
    const env = optionalStringRecord(value.env, "env");
    if (env) entry.env = env;
    const inheritEnv = optionalFlag(value.inheritEnv, "inheritEnv");
    if (inheritEnv !== undefined) entry.inheritEnv = inheritEnv;
    const cwd = optionalText(value.cwd, "cwd");
    if (cwd) entry.cwd = cwd;
  } else if (url !== "") {
    entry.url = httpUrlOf(url);
    const headers = optionalStringRecord(value.headers, "headers");
    if (headers) entry.headers = headers;
  } else {
    throw new Error('a server needs a "url" or a "command"');
  }
  const description = optionalText(value.description, "description");
  if (description) entry.description = description;
  if (value.disabled === true) entry.disabled = true;
  else if (value.disabled !== undefined && value.disabled !== false)
    throw new Error("disabled is true or false");
  return entry;
}

/** Fields only a `command` entry can mean, and fields only a `url` entry can mean. */
const COMMAND_ONLY = ["command", "args", "env", "inheritEnv", "cwd"] as const;
const URL_ONLY = [
  "url",
  "headers",
  "type",
  "auth",
  "bearerToken",
  "bearerTokenEnv",
  "tokenHeader",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function setOrDelete(
  entry: Record<string, unknown>,
  field: string,
  value: unknown,
): void {
  if (value === undefined) delete entry[field];
  else entry[field] = value;
}

/**
 * The servers map of a parsed file, and the file to write back: `{ "mcpServers": { ... } }` when
 * the file has one; otherwise, when every top-level entry is a server (the bare map the reader
 * also takes), that map nested where the reader finds it, so its entries stay visible; otherwise
 * an empty map beside whatever else the file keeps. A file that mixes servers and settings at the
 * top level is refused: adding `mcpServers` would hide the top-level servers from the reader.
 */
function serverMapOf(file: unknown): {
  file: Record<string, unknown>;
  map: Record<string, unknown>;
} {
  if (file === undefined || file === null) return { file: {}, map: {} };
  if (!isRecord(file))
    throw new Error("the file does not hold an object of servers");
  const existing = file.mcpServers;
  if (existing !== undefined) {
    if (!isRecord(existing))
      throw new Error('the "mcpServers" field is not an object of servers');
    return { file, map: existing };
  }
  const entries = Object.entries(file);
  if (entries.length === 0) return { file, map: {} };
  if (entries.every(([, value]) => isRecord(value)))
    return { file: { mcpServers: file }, map: file };
  throw new Error(
    'the file mixes servers and settings at the top level; move the servers under "mcpServers" by hand',
  );
}

/**
 * Add a server to the file's map, change one in place, or rename one. The same-named entry is
 * what the form says over what the file had: its fields the form does not know stay, and its
 * other transport's fields go when the transport changes. Throws when the entry would not read
 * back, so a write is never one the runtime ignores.
 */
export function upsertServer(
  file: unknown,
  name: string,
  entry: unknown,
  previousName?: string,
): Record<string, unknown> {
  const checkedName = checkServerName(name);
  const checked = checkServerEntry(entry);
  const { file: record, map } = serverMapOf(file);
  if (previousName !== undefined && previousName !== checkedName) {
    const old = checkServerName(previousName);
    if (!(old in map))
      throw new Error(
        `There is no server named ${JSON.stringify(old)} in this file.`,
      );
    if (checkedName in map)
      throw new Error(
        `Cannot rename ${JSON.stringify(old)} to ${JSON.stringify(checkedName)}: this file already has a server with that name.`,
      );
    delete map[old];
  }
  const current = map[checkedName];
  const base = isRecord(current) ? current : {};
  const merged: Record<string, unknown> = { ...base };
  const switched =
    (base.command !== undefined) !== (checked.command !== undefined);
  if (checked.command !== undefined) {
    if (switched) {
      for (const field of URL_ONLY) delete merged[field];
      delete merged.inheritEnv;
      delete merged.cwd;
    }
    merged.command = checked.command;
    setOrDelete(merged, "args", checked.args);
    setOrDelete(merged, "env", checked.env);
  } else {
    if (switched) for (const field of COMMAND_ONLY) delete merged[field];
    merged.url = checked.url;
  }
  setOrDelete(merged, "description", checked.description);
  if (checked.disabled === true) merged.disabled = true;
  else delete merged.disabled;
  // What the entry reads back as decides: a write the runtime would drop (or half-drop) is
  // refused here, where it can still be answered with a reason.
  const { servers, issues } = parseMcpServers({
    mcpServers: { [checkedName]: merged },
  });
  if (servers[checkedName] === undefined)
    throw new Error(
      `the server would not read back from the file: ${issues.join("; ") || "it has no transport"}`,
    );
  return { ...record, mcpServers: { ...map, [checkedName]: merged } };
}

/** Take the server out of the file's map; everything else in the file stays. */
export function removeServer(
  file: unknown,
  name: string,
): Record<string, unknown> {
  const checked = checkServerName(name);
  const { file: record, map } = serverMapOf(file);
  if (!(checked in map))
    throw new Error(
      `There is no server named ${JSON.stringify(checked)} in this file.`,
    );
  const next = { ...map };
  delete next[checked];
  return { ...record, mcpServers: next };
}

/**
 * One writable `mcp.json`. `save` and `remove` run from read to write without yielding, so two
 * calls cannot interleave and lose one another's change.
 */
export class McpServersFile {
  readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  /**
   * The file's parsed JSON; `undefined` when there is none. Throws an `McpFileError` naming the
   * file when it is there but cannot be read whole.
   */
  read(): unknown {
    let text: string;
    try {
      text = readFileSync(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new McpFileError(this.path, `cannot be read: ${messageOf(error)}`);
    }
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new McpFileError(
        this.path,
        `is not valid JSON: ${messageOf(error)}`,
      );
    }
  }

  /** The file as an object; a missing file is an empty one. */
  readObject(): Record<string, unknown> {
    const file = this.read();
    if (file === undefined) return {};
    if (!isRecord(file))
      throw new McpFileError(this.path, "is not an object of servers");
    return file;
  }

  /**
   * The servers the file lists now, as the runtime reads them: a malformed entry is dropped
   * (the reader reports it) and never stops the others.
   */
  servers(): { name: string; entry: McpServerEntry }[] {
    const { servers } = parseMcpServers(this.readObject());
    return Object.entries(servers).map(([name, entry]) => ({ name, entry }));
  }

  /** Add a server, change one in place, or rename one (`previousName` is its old name). The entry is whatever the caller handed in; it is checked here. */
  save(name: string, entry: unknown, previousName?: string): void {
    this.write(upsertServer(this.readObject(), name, entry, previousName));
  }

  /** Take a server out. Throws when there is none of that name. */
  remove(name: string): void {
    this.write(removeServer(this.readObject(), name));
  }

  /**
   * Replace the file: written whole, through a temporary file next to it. The mode is the user's
   * alone to read, as `~/.eta/acp.json`'s is: entries may hold bearer tokens.
   */
  write(file: unknown): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.${process.pid}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, `${JSON.stringify(file, null, 2)}\n`, {
        mode: 0o600,
      });
      renameSync(temporary, this.path);
    } catch (error) {
      try {
        rmSync(temporary, { force: true });
      } catch {
        // Ignore cleanup failure while propagating the original write error.
      }
      throw error;
    }
  }
}
