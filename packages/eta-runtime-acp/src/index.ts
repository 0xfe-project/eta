/**
 * ACP (Agent Client Protocol) agents as runtimes an eta session can run on.
 *
 * `createAcpRuntimes` is what a session host is given (`SessionRuntimes`), beside oar's: every
 * agent in this machine's `~/.eta/acp.json` is a runtime `acp.<id>`. For a session whose metadata
 * names one, it opens a delegate that starts the agent as a stdio child and hands it the
 * session's runs. `catalog` is what a settings screen reads; `config` is the file.
 */
import type { McpBridgeLauncher } from "@eta/runtime-kit";
import type {
  SessionRuntime,
  SessionRuntimeInput,
  SessionRuntimes,
} from "@eta/server";
import type { AcpModelCapabilityLookup } from "./models";
import { dirname, join } from "node:path";
import { AcpCatalog } from "./catalog";
import { acpAgentId, AcpConfigFile, defaultAcpConfigPath } from "./config";
import { AcpDelegate } from "./delegate";
import { acpModels } from "./models";

export { AcpAdmin } from "./admin";
export type { AcpAdminOptions } from "./admin";
export { AcpCatalog } from "./catalog";
export {
  acpAgentId,
  AcpConfigError,
  AcpConfigFile,
  acpRuntimeId,
  checkAcpAgent,
  defaultAcpConfigPath,
} from "./config";
export { acpRuntimeCapabilities } from "./delegate";

export interface AcpRuntimes extends SessionRuntimes {
  readonly catalog: AcpCatalog;
  readonly config: AcpConfigFile;
}

export interface AcpRuntimesOptions {
  /** The file that lists the agents; `~/.eta/acp.json` by default. */
  configPath?: string;
  /** How a stdio-only ACP peer starts the stdio→HTTP host MCP bridge. */
  mcpBridge?: McpBridgeLauncher;
  warn?: (message: string) => void;
  /** How long a catalog answer is good for. */
  ttlMs?: number;
  /** How long an agent may take to answer each step. */
  timeoutMs?: number;
  /** Optional path to persist learned `(runtime, modelId)` `thought_level` options. */
  thoughtLevelsCachePath?: string;
  /** Optional capability lookup (e.g. Host-side `models.dev` cache). */
  modelCapabilities?: AcpModelCapabilityLookup;
}

export function createAcpRuntimes(
  options: AcpRuntimesOptions = {},
): AcpRuntimes {
  const warn = options.warn ?? (() => undefined);
  const config = new AcpConfigFile(
    options.configPath ?? defaultAcpConfigPath(),
  );
  const catalog = new AcpCatalog({
    config,
    warn,
    thoughtLevelsCachePath:
      options.thoughtLevelsCachePath ??
      join(dirname(config.path), "cache", "acp-thought-levels.json"),
    ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
    ...(options.timeoutMs === undefined
      ? {}
      : { timeoutMs: options.timeoutMs }),
    ...(options.modelCapabilities === undefined
      ? {}
      : { modelCapabilities: options.modelCapabilities }),
  });
  return {
    catalog,
    config,
    capabilities: (runtime) => {
      const id = acpAgentId(runtime);
      return id === undefined ? undefined : catalog.capabilities(id);
    },
    open: (input: SessionRuntimeInput): SessionRuntime | undefined => {
      const id = acpAgentId(input.runtime);
      if (id === undefined) return undefined;
      const delegate = new AcpDelegate({
        runtime: input.runtime,
        // Read at each start: what the user changed holds from the next process on.
        agent: () => {
          const agent = config.get(id);
          if (agent === undefined)
            throw new Error(
              `runtime_unavailable: the ACP agent ${id} is not configured on this machine (${config.path})`,
            );
          return agent;
        },
        sessionId: input.sessionId,
        cwd: input.cwd,
        resume: input.resume,
        agentPrompt: input.agentPrompt,
        remember: input.remember,
        mcpServers: input.mcpServers,
        hostTools: input.hostTools,
        ask: input.ask,
        mcpBridge: options.mcpBridge,
        learn: (choices) => catalog.learn(id, choices),
        learnCapabilities: (capabilities) =>
          catalog.learnCapabilities(id, capabilities),
        onCapabilities: input.onCapabilities,
        warn,
      });
      return {
        models: acpModels(input.runtime, () => catalog.models(id)),
        delegate,
        residency: () => delegate.residency(),
        release: async () => await delegate.release(),
        dispose: async () => await delegate.dispose(),
      };
    },
  };
}
