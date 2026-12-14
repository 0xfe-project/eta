import type { McpFileServer } from "./mcp";
import { parseAcpArgs, parseAcpEnv } from "./acp-form";

// The MCP server form as text, and back: what the user types (args and env one per line) and the
// entry the host stores. Checked here as the host checks it; the host still has the last word,
// and what it refuses is shown in its own words. The draft carries the transport's fields and
// `disabled`; everything else an entry has (headers, lifecycle, filters, anything unknown) stays
// as the file has it.

/** The fields a server entry starts with in the file: a remote one is a URL, a local one a command. */
export interface McpSaveServer {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  disabled?: boolean;
}

export interface McpDraft {
  name: string;
  /** `"url"`: reached over HTTP; `"command"`: started here (stdio). */
  transport: "url" | "command";
  url: string;
  command: string;
  /** One argument per line. */
  args: string;
  /** One KEY=VALUE per line. */
  env: string;
  disabled: boolean;
}

export const emptyMcpDraft: McpDraft = {
  name: "",
  transport: "command",
  url: "",
  command: "",
  args: "",
  env: "",
  disabled: false,
};

export function mcpDraftOf(server: McpFileServer): McpDraft {
  return {
    name: server.name,
    transport: server.command !== undefined ? "command" : "url",
    url: server.url ?? "",
    command: server.command ?? "",
    args: (server.args ?? []).join("\n"),
    env: Object.entries(server.env ?? {})
      .map(([key, value]) => `${key}=${value}`)
      .join("\n"),
    disabled: server.disabled === true,
  };
}

/** What the draft holds, as the host's `saveServer` takes it. */
export function mcpServerOf(draft: McpDraft): McpSaveServer {
  const name = draft.name.trim();
  const env = parseAcpEnv(draft.env);
  const command = draft.command.trim();
  const url = draft.url.trim();
  return {
    name,
    ...(draft.transport === "url"
      ? { url }
      : {
          command,
          args: parseAcpArgs(draft.args),
          ...(env.ok ? { env: env.env } : {}),
        }),
    ...(draft.disabled ? { disabled: true } : {}),
  };
}

export type McpDraftProblems = Partial<
  Record<"name" | "url" | "command" | "env", { key: string; line?: number }>
>;

function isHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * What stops the draft from being saved, by field, as message keys (the NSH client maps them to
 * its own); the entry to send when nothing does. A name already in the same file is not one of
 * these: saving onto it replaces that server, which the form says (see `mcpNameTaken`).
 */
export function checkMcpDraft(
  draft: McpDraft,
):
  | { ok: true; server: McpSaveServer }
  | { ok: false; problems: McpDraftProblems } {
  const problems: McpDraftProblems = {};
  if (draft.name.trim() === "") problems.name = { key: "errors.nameRequired" };
  if (draft.transport === "url") {
    const url = draft.url.trim();
    if (url === "") problems.url = { key: "errors.urlRequired" };
    else if (!isHttpUrl(url)) problems.url = { key: "errors.urlInvalid" };
  } else if (draft.command.trim() === "") {
    problems.command = { key: "errors.commandRequired" };
  }
  const env = parseAcpEnv(draft.env);
  if (!env.ok)
    problems.env = { key: `errors.env.${env.reason}`, line: env.line };
  if (Object.keys(problems).length > 0 || !env.ok)
    return { ok: false, problems };
  return { ok: true, server: mcpServerOf(draft) };
}

/** Whether the name is already in the same file, so saving replaces that server. */
export function mcpNameTaken(name: string, taken: readonly string[]): boolean {
  const checked = name.trim();
  return checked !== "" && taken.includes(checked);
}
