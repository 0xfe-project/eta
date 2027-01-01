/**
 * Reading the host's `~/.ssh/config` for daemon deployment targets.
 *
 * `machines.install` already passes the target to the user's own `ssh`, so an alias from this file
 * works with the keys, jump hosts and options the user has set up. What was missing is a way to see
 * which aliases exist: this file parses the OpenSSH config that `ssh` on this host reads (including
 * `Include`) and returns the concrete `Host` aliases, with the `HostName`, `User` and `Port` that
 * apply to them. Values are only shown, never used to open a connection: deployment still goes
 * through `ssh <alias>`.
 *
 * OpenSSH's rules are followed where they matter for a list of targets:
 * - the first value obtained for a parameter wins (so `Host *` above `Host dev` wins for a shared
 *   parameter, just as `ssh` does);
 * - `Host` patterns may be negated (`!`) or contain globs; globs are inherited by concrete aliases
 *   but are never offered as a target themselves;
 * - `Match` blocks cannot be evaluated without connecting, so they are skipped;
 * - `Include` uses the including file's directory for relative paths, and cycles are stopped.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import process from "node:process";
import { validHost } from "@eta/ssh";

/** One concrete alias from `~/.ssh/config`, ready to be handed to `ssh`. */
interface SshConfigHost {
  /** The alias to pass to `ssh` (or `machines.install`). */
  alias: string;
  /** Effective `HostName`, with `%h` expanded; null when not set. */
  hostname: string | null;
  /** Effective `User`; null when not set. */
  user: string | null;
  /** Effective `Port`; null when not set. */
  port: number | null;
}

/** What `machines.sshHosts` found on this host. */
export interface SshConfigDiscovery {
  available: boolean;
  /** Why there is no list, when `available` is false. */
  reason?: string | undefined;
  /** The config file that was read, for display. */
  path?: string | undefined;
  hosts: SshConfigHost[];
}

type Fields = Record<string, string>;
interface Section {
  kind: "global" | "host";
  patterns: string[];
  fields: Fields;
}

const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_INCLUDES = 64;
const MAX_DEPTH = 5;
const MAX_HOSTS = 500;

/** Where the host's SSH config is: `$HOME/.ssh/config` (the file `ssh` reads by default). */
function sshConfigPath(home: string = homedir()): string {
  return join(home, ".ssh", "config");
}

/** Read and parse the host's SSH config; a missing file is not an error. */
export async function readSshConfigHosts(
  home: string = homedir(),
): Promise<SshConfigDiscovery> {
  const path = sshConfigPath(home);
  let text: string;
  try {
    const size = statSync(path).size;
    if (size > MAX_CONFIG_BYTES)
      return {
        available: false,
        reason: "SSH config is too large to read on this host",
        path,
        hosts: [],
      };
    text = readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {
      available: false,
      reason:
        code === "ENOENT"
          ? "No ~/.ssh/config on this host"
          : `Could not read ~/.ssh/config: ${(error as Error).message}`,
      path,
      hosts: [],
    };
  }
  const budget = { includes: 0 };
  const sections = parseSections(
    text,
    dirname(path),
    home,
    0,
    new Set([resolve(path)]),
    budget,
  );
  return { available: true, path, hosts: resolveHosts(sections, home) };
}

/** Parse one config file and its `Include` directives, in file order. */
function parseSections(
  text: string,
  baseDir: string,
  home: string,
  depth: number,
  seen: Set<string>,
  budget: { includes: number },
): Section[] {
  const sections: Section[] = [{ kind: "global", patterns: [], fields: {} }];
  let current: Section = sections[0]!;
  let inMatch = false;

  for (const raw of text.split(/\r?\n/)) {
    const directive = splitDirective(raw);
    if (directive === undefined) continue;
    const { keyword, value } = directive;

    if (keyword === "host" || keyword === "match") {
      // A `Match` block depends on the remote host or local environment; skip it whole.
      inMatch = keyword === "match";
      if (keyword === "host") {
        current = {
          kind: "host",
          patterns: value.split(/\s+/).filter((pattern) => pattern !== ""),
          fields: {},
        };
        sections.push(current);
      } else {
        current = sections[0]!;
      }
      continue;
    }
    if (inMatch) continue;

    if (keyword === "include") {
      for (const token of value.split(/\s+/).filter((part) => part !== "")) {
        const included = readIncluded(
          token,
          baseDir,
          home,
          depth,
          seen,
          budget,
        );
        if (included === undefined) continue;
        if (current.kind === "global") sections.push(...included);
        else {
          // Inside a Host block, included top-level parameters apply to that host only.
          for (const section of included) {
            if (section.kind !== "global") continue;
            setFirst(current.fields, section.fields);
          }
        }
      }
      continue;
    }

    setFirst(current.fields, { [keyword]: value });
  }
  return sections;
}

/** Parse a single `Keyword value` or `Keyword=value` line, without comments or quotes. */
function splitDirective(
  line: string,
): { keyword: string; value: string } | undefined {
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.startsWith("#")) return undefined;
  let quote: string | undefined;
  let commentAt = -1;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (quote !== undefined) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(trimmed[i - 1]!))) {
      commentAt = i;
      break;
    }
  }
  const body = (commentAt < 0 ? trimmed : trimmed.slice(0, commentAt)).trim();
  if (body === "") return undefined;
  const eq = body.indexOf("=");
  const space = body.search(/\s/);
  const splitAt = eq !== -1 && (space === -1 || eq < space) ? eq : space;
  if (splitAt === -1) return undefined;
  const keyword = body.slice(0, splitAt).trim().toLowerCase();
  if (!/^[a-z0-9-]+$/i.test(keyword)) return undefined;
  let value = body.slice(splitAt + 1).trim();
  if (value.startsWith("=")) value = value.slice(1).trim();
  return { keyword, value: unquote(value) };
}

function unquote(value: string): string {
  if (
    value.length >= 2 &&
    (value[0] === '"' || value[0] === "'") &&
    value[0] === value[value.length - 1]
  )
    return value.slice(1, -1).replace(/\\(["'\\])/g, "$1");
  return value;
}

/** OpenSSH's "first obtained value wins", for one field map. */
function setFirst(into: Fields, from: Fields): void {
  for (const [key, value] of Object.entries(from)) {
    if (!(key in into)) into[key] = value;
  }
}

/** Expand one `Include` token, respecting limits and avoiding cycles. */
function readIncluded(
  token: string,
  baseDir: string,
  home: string,
  depth: number,
  seen: Set<string>,
  budget: { includes: number },
): Section[] | undefined {
  if (depth >= MAX_DEPTH || budget.includes >= MAX_INCLUDES) return undefined;
  const pattern = token.replaceAll("%d", home).replace(/^~(?=$|[\\/])/, home);
  const full =
    isAbsolute(pattern) || pattern.startsWith("~")
      ? pattern
      : join(baseDir, pattern);
  const files = expandInclude(full);
  const sections: Section[] = [];
  for (const file of files) {
    if (budget.includes >= MAX_INCLUDES) break;
    const real = resolve(file);
    if (seen.has(real)) continue;
    let size: number;
    try {
      size = statSync(real).size;
    } catch {
      continue;
    }
    if (size > MAX_CONFIG_BYTES) continue;
    seen.add(real);
    budget.includes += 1;
    try {
      sections.push(
        ...parseSections(
          readFileSync(real, "utf8"),
          dirname(real),
          home,
          depth + 1,
          seen,
          budget,
        ),
      );
    } catch {
      // An unreadable included file is skipped, like in ssh.
    }
  }
  return sections;
}

/** Expand `*`/`?` in an `Include` path; plain paths are checked directly. */
function expandInclude(pattern: string): string[] {
  const dir = dirname(pattern);
  const name = basename(pattern);
  if (!/[*?]/.test(name)) return existsSync(pattern) ? [pattern] : [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const regex = globToRegex(name, process.platform === "win32");
  return entries
    .filter((entry) => regex.test(entry))
    .sort()
    .map((entry) => join(dir, entry))
    .filter((path) => {
      try {
        return statSync(path).isFile();
      } catch {
        return false;
      }
    });
}

/** Concrete aliases with their effective parameters, in the order they appear. */
function resolveHosts(sections: Section[], home: string): SshConfigHost[] {
  const aliases: string[] = [];
  const seen = new Set<string>();
  for (const section of sections) {
    if (section.kind !== "host") continue;
    for (const pattern of section.patterns) {
      if (
        pattern.startsWith("!") ||
        /[*?[\]]/.test(pattern) ||
        !validHost(pattern) ||
        seen.has(pattern)
      )
        continue;
      seen.add(pattern);
      aliases.push(pattern);
    }
  }
  const hosts: SshConfigHost[] = [];
  for (const alias of aliases.slice(0, MAX_HOSTS)) {
    const fields: Fields = {};
    for (const section of sections) {
      if (
        section.kind === "global" ||
        hostSectionMatches(section.patterns, alias)
      )
        setFirst(fields, section.fields);
    }
    hosts.push({
      alias,
      hostname: fields.hostname
        ? fields.hostname.replaceAll("%h", alias).replaceAll("%d", home)
        : null,
      user: fields.user ?? null,
      port: portOf(fields.port),
    });
  }
  return hosts;
}

/** OpenSSH's `Host` pattern match: `*`, `?` and `[...]` classes; `!` negates the whole block. */
function matchesPattern(pattern: string, alias: string): boolean {
  if (pattern.startsWith("!")) return false;
  return globToRegex(pattern, true).test(alias);
}

/** Translate an OpenSSH config glob into a RegExp, without letting config text break out. */
function globToRegex(pattern: string, ignoreCase: boolean): RegExp {
  let out = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === "*") {
      out += ".*";
      continue;
    }
    if (ch === "?") {
      out += ".";
      continue;
    }
    if (ch === "[") {
      let end = i + 1;
      if (pattern[end] === "!") end += 1;
      if (pattern[end] === "]") end += 1;
      while (end < pattern.length && pattern[end] !== "]") end += 1;
      if (end < pattern.length) {
        let body = pattern.slice(i + 1, end);
        if (body.startsWith("!")) body = `^${body.slice(1)}`;
        out += `[${body.replaceAll("\\", "\\\\")}]`;
        i = end;
        continue;
      }
    }
    out += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${out}$`, ignoreCase ? "i" : undefined);
}

function portOf(value: string | undefined): number | null {
  if (value === undefined) return null;
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : null;
}

/** A `Host` block applies when a positive pattern matches and no `!` pattern does. */
function hostSectionMatches(patterns: string[], alias: string): boolean {
  const negated = patterns.some((pattern) => {
    if (!pattern.startsWith("!")) return false;
    const bare = pattern.slice(1);
    return bare === alias || matchesPattern(bare, alias);
  });
  return !negated && patterns.some((pattern) => matchesPattern(pattern, alias));
}
