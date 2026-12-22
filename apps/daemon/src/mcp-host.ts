/**
 * MCP on this machine, for the realm of the sessions opened here: the primary's own, and a
 * daemon's (`./node`). Both make one, so a session behaves the same wherever it runs.
 *
 * One `McpManager` per machine: connections, the metadata cache and launch resolutions under
 * `<dataDir>/mcp/`. Every session gets a scope of it keyed by its agent, so the sessions of one
 * agent share that agent's connections and two agents never do. What a session's realm sees is
 * `createMcpRealmAdapter(scope)`: `import "mcp:<server>"` and `eta.mcp`.
 *
 * Where servers are declared, later overriding earlier by name: the agent's plugins (a source
 * `plugin:<plugin>` each, servers named `<plugin>-<server>`, given by `pluginSources`), then the
 * user's `~/.eta/mcp.json`, then the `.mcp.json` of the session's working directory. All are read
 * when a session opens; settings writes also update that file in open sessions.
 *
 * OAuth: `authProviderFor` is the caller's. On the primary it reads the credential table; on a
 * daemon it reads the same rows over the link (`./mcp-auth`), so a daemon keeps no credentials.
 * Without one an `auth: "oauth"` server reports that it needs sign-in. A plugin's remote server's
 * `auth` is its extension's, else `"oauth"` unless the extension sends `Authorization` (`authOf`).
 */
import type {
  AuthProviderFor,
  McpConfigSource,
  McpManagerOptions,
  McpScope,
} from "@eta/mcp";
import type { SessionMcpWiring, SessionMeta } from "@eta/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createMcpRealmAdapter,
  globalMcpPath,
  McpManager,
  parseMcpServers,
  projectMcpPath,
} from "@eta/mcp";

/** Whose plugins a session gets. */
export interface PluginOwner {
  agentId: string;
  conversationId?: string | undefined;
}

/** The owner of sessions that belong to no agent. */
const BARE = "session";

export interface McpHostOptions {
  /** The host's state directory; the library's files go under `mcp/`. */
  dataDir: string;
  /** The user's home: `~/.eta/mcp.json` is under it. */
  home: string;
  warn: (message: string) => void;
  /** OAuth for `auth: "oauth"` servers; without it such a server reports it needs sign-in. */
  authProviderFor?: AuthProviderFor | undefined;
  /** The fetch of HTTP transports and their token requests. */
  fetch?: McpManagerOptions["fetch"] | undefined;
  /**
   * The servers an agent's plugins declare, one source per plugin (`pluginMcpSources`); this file
   * does not read plugin directories. `conversationId` is the session's, absent for the status
   * page: a daemon knows an agent's plugins by the conversation it was opened in.
   */
  pluginSources?: ((owner: PluginOwner) => McpConfigSource[]) | undefined;
  /** Overrides of the library's manager (a test turns timers and launch resolution off). */
  manager?: Partial<McpManagerOptions> | undefined;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** One `mcp.json`: a missing file is no servers, a broken one is a warning. */
function readSource(
  name: string,
  path: string,
  warn: (message: string) => void,
): McpConfigSource | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      warn(`[eta] ${path}: ${messageOf(error)}`);
    return undefined;
  }
  try {
    const { servers, issues } = parseMcpServers(JSON.parse(text));
    for (const issue of issues) warn(`[eta] ${path}: ${issue}`);
    return { name, servers };
  } catch (error) {
    warn(`[eta] ${path}: ${messageOf(error)}`);
    return undefined;
  }
}

/** A session's sources, in the order that decides a clash: the user's file, then the project's. */
function mcpSources(
  home: string,
  cwd: string | undefined,
  warn: (message: string) => void,
): McpConfigSource[] {
  const files: [string, string][] = [
    ["~/.eta/mcp.json", join(home, ".eta", "mcp.json")],
    ...(cwd === undefined
      ? []
      : [[".mcp.json", join(cwd, ".mcp.json")] as [string, string]]),
  ];
  return files.flatMap(([name, path]) => {
    const source = readSource(name, path, warn);
    return source === undefined || Object.keys(source.servers).length === 0
      ? []
      : [source];
  });
}

export class McpHost {
  readonly manager: McpManager;
  readonly #options: McpHostOptions;
  /** One background warm-up at a time per owner: a second session finds the cache the first filled. */
  readonly #warming = new Map<string, Promise<unknown>>();
  /** Open sessions retain their source order across settings writes. */
  readonly #live = new Map<
    McpScope,
    { owner: string; cwd: string; sources: McpConfigSource[] }
  >();
  /** One scope per owner that no session holds, for the status page and sign-ins. */
  readonly #inspectors = new Map<string, McpScope>();

  constructor(options: McpHostOptions) {
    this.#options = options;
    const dir = join(options.dataDir, "mcp");
    this.manager = new McpManager({
      cacheFile: (owner) =>
        join(dir, "cache", `${encodeURIComponent(owner)}.json`),
      resolverCacheFile: join(dir, "launch-resolutions.json"),
      ...(options.authProviderFor === undefined
        ? {}
        : { authProviderFor: options.authProviderFor }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...options.manager,
    });
  }

  /**
   * The sources a session of this agent in this directory would get: its plugins', the user's
   * file, then the project's. No directory leaves the project's out.
   */
  sourcesFor(
    owner: PluginOwner | undefined,
    cwd: string | undefined,
  ): McpConfigSource[] {
    let plugins: McpConfigSource[] = [];
    if (owner !== undefined && this.#options.pluginSources !== undefined)
      try {
        plugins = this.#options.pluginSources(owner);
      } catch (error) {
        this.#options.warn(
          `[eta] MCP servers of ${owner.agentId}'s plugins: ${messageOf(error)}`,
        );
      }
    return [
      ...plugins,
      ...mcpSources(this.#options.home, cwd, this.#options.warn),
    ];
  }

  /**
   * A scope no session holds, for the status page: an owner's servers from its plugins and the
   * user's file, as a new session would see them. It shares the owner's connections and cache.
   */
  inspect(owner: string): McpScope {
    const sources = this.sourcesFor(
      owner === BARE ? undefined : { agentId: owner },
      undefined,
    );
    const found = this.#inspectors.get(owner);
    if (found !== undefined) {
      found.setSources(sources);
      return found;
    }
    const scope = this.manager.scope({ owner, sources });
    this.#inspectors.set(owner, scope);
    return scope;
  }

  /** The scopes the open sessions hold, for the status page. */
  scopes(): { owner: string; scope: McpScope }[] {
    return [...this.#live].map(([scope, { owner }]) => ({ owner, scope }));
  }

  /** Replace only the written file, preserving plugin sources and project precedence. */
  refreshFile(path: string): void {
    const global = path === globalMcpPath(this.#options.home);
    const name = global ? "~/.eta/mcp.json" : ".mcp.json";
    const source = readSource(name, path, this.#options.warn);
    const hasServers = source && Object.keys(source.servers).length > 0;
    for (const [scope, live] of this.#live) {
      if (!global && projectMcpPath(live.cwd) !== path) continue;
      const sources = live.sources.filter((item) => item.name !== name);
      if (hasServers) {
        const project = global
          ? sources.findIndex((item) => item.name === ".mcp.json")
          : -1;
        if (project < 0) sources.push(source);
        else sources.splice(project, 0, source);
      }
      live.sources = sources;
      scope.setSources(sources);
      if (hasServers) this.#warm(live.owner, scope);
    }
  }

  /** Keep the realm wired even before settings adds its first server. */
  readonly sessionMcp = (meta: SessionMeta): SessionMcpWiring => {
    const sources = this.sourcesFor(
      meta.agentId === undefined
        ? undefined
        : { agentId: meta.agentId, conversationId: meta.conversationId },
      meta.cwd,
    );
    const owner = meta.agentId ?? BARE;
    const scope = this.manager.scope({ owner, sources, cwd: meta.cwd });
    this.#live.set(scope, { owner, cwd: meta.cwd, sources });
    if (sources.length) this.#warm(owner, scope);
    return {
      sink: createMcpRealmAdapter(scope),
      dispose: () => {
        scope.dispose();
        this.#live.delete(scope);
      },
    };
  };

  #warm(owner: string, scope: McpScope): void {
    // Discovery reads the cache; a server never read yet is read once in the background, so
    // opening a session never waits for one. `import "mcp:<server>"` connects on its own.
    const warming = (this.#warming.get(owner) ?? Promise.resolve())
      .then(() => (this.#live.has(scope) ? scope.warmUp() : undefined))
      .catch((error: unknown) =>
        this.#options.warn(
          `[eta] MCP warm-up for ${owner}: ${messageOf(error)}`,
        ),
      )
      .finally(() => {
        if (this.#warming.get(owner) === warming) this.#warming.delete(owner);
      });
    this.#warming.set(owner, warming);
  }

  async close(): Promise<void> {
    await this.manager.closeAll();
  }
}
