import type { McpSaveServer } from "./mcp-form";

/**
 * The `mcp` target: the MCP servers of every agent on the primary, as the settings page sees them.
 *
 * One section, `list`: for each agent and each source its servers come from (the user's
 * a plugin, the user's `~/.eta/mcp.json`, a project's `.mcp.json`), the server's name, how it is reached, whether it is
 * connected, how many tools it has, its last error and, for an OAuth server, whether anyone has
 * signed in. Credentials never leave the host: a sign-in is a URL to open and a redirect URL to
 * hand back.
 *
 * The write half is per file, not per agent: `servers` reads one writable file whole (global, or
 * a project's `.mcp.json`, whose path the host resolves from the project), `saveServer` adds,
 * changes or renames one of its entries, `deleteServer` takes one out. A plugin's servers are not
 * writable: they live in the plugin, not in these files.
 */

/** The actions this target has. One list, so the wire and the plugin cannot disagree. */
export const MCP_ACTIONS = [
  "connect",
  "reconnect",
  "login",
  "completeLogin",
  "logout",
  "servers",
  "saveServer",
  "deleteServer",
] as const;
export type McpAction = (typeof MCP_ACTIONS)[number];

export type McpTransport = "stdio" | "http" | "sse";
export type McpLifecycleKind = "lazy" | "keep-alive" | "lazy-keep-alive";
export type McpConnectionState =
  | "connected"
  | "cached"
  | "not-connected"
  | "failed"
  | "needs-auth"
  | "disabled";
/** `none`: the server needs no sign-in; `needs_login`: it does, and nobody has (or it expired). */
export type McpAuthState = "none" | "signed_in" | "needs_login";

export interface McpServerView {
  agentId: string;
  agentName: string;
  server: string;
  /** Where the server is declared: `plugin:<plugin>`, `~/.eta/mcp.json` or `.mcp.json`. */
  source: string;
  transport: McpTransport;
  lifecycle: McpLifecycleKind;
  state: McpConnectionState;
  toolCount: number;
  /** The last error, while there is one. */
  error: string | null;
  auth: McpAuthState;
  /**
   * Set on a plugin's server that a later source declares again by name: it is replaced whole
   * (none of its url, headers or auth is used), never connects and has nothing to act on. `source`
   * is where the server that is used comes from, `name` its name.
   */
  overriddenBy: { source: string; name: string } | null;
  /** On the server that is used instead of a plugin's: that plugin's source, `plugin:<plugin>`. */
  overrides: string | null;
}

export interface McpSections {
  list: McpServerView[];
}

/** Names a server the way the list does: an agent's server of that name. */
export interface McpServerRef {
  agentId: string;
  server: string;
}

export interface McpArgs {
  /** Connect now, as a first call would (fetches the tool list). */
  connect: McpServerRef;
  /** Drop the connection and the failure memory, then connect again. */
  reconnect: McpServerRef;
  /**
   * Start a sign-in. `redirectOrigin` is the origin the browser reaches the host at
   * (`location.origin`); the host uses its configured public address instead when it has one.
   */
  login: McpServerRef & { redirectOrigin?: string };
  /** Finish a sign-in from the redirect URL the provider sent the browser to (for a headless host). */
  completeLogin: { pendingId: string; callbackUrl: string };
  /** Forget the credentials of the server (they are shared by every agent that uses its URL). */
  logout: McpServerRef;
  /** The servers one writable file lists now: global, or a project's `.mcp.json`. */
  servers: { scope: McpFileScope };
  /**
   * Add a server to the file the scope names, change one in place (`previousName` is its name) or
   * rename one. `server` is the form's fields; the host checks it and keeps what it does not name.
   */
  saveServer: {
    scope: McpFileScope;
    server: McpSaveServer | McpFileServer | Record<string, unknown>;
    previousName?: string;
  };
  /** Remove the server from the file the scope names. */
  deleteServer: { scope: McpFileScope; name: string };
}
export interface McpResults {
  connect: { ok: boolean; message: string | null };
  reconnect: { ok: boolean; message: string | null };
  login: { pendingId: string; authorizationUrl: string };
  completeLogin: { ok: true };
  logout: Record<string, never>;
  servers: McpFileView;
  saveServer: { path: string };
  deleteServer: { path: string };
}

/**
 * Which writable file a call is about: the user's `~/.eta/mcp.json`, or a project's `.mcp.json`.
 * The path is the host's to resolve (from the project it knows), never the caller's to name.
 */
export type McpFileScope =
  | { kind: "global" }
  | { kind: "project"; projectId: string };

/** One server as a writable file holds it: the fields the form edits, plus the ones it shows. */
export interface McpFileServer {
  name: string;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  headers?: Record<string, string>;
  description?: string;
  lifecycle?: McpLifecycleKind;
  disabled?: boolean;
}

/** A file's servers and where it lives; what `servers` answers. */
export interface McpFileView {
  /** The host-resolved file; the client never names paths. */
  path: string;
  servers: McpFileServer[];
}
