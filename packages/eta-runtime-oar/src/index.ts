/**
 * Claude Code, Codex, OpenCode, Pi, Antigravity, Grok Build and Qwen Code as runtimes an eta
 * session can run on, through oar.
 *
 * `createOarRuntimes` is what a session host is given (`SessionRuntimes`): for a session whose
 * metadata names one of these runtimes it opens a delegate that takes the session's runs, and the
 * runtime's catalog as the session's model layer. `catalog` is the same answer a settings screen
 * reads: which runtimes this machine has, and their models.
 */
import type { RuntimeRegistry } from "@botiverse/oar";
import type { McpBridgeLauncher } from "@eta/runtime-kit";
import type {
  SessionRuntime,
  SessionRuntimeInput,
  SessionRuntimes,
} from "@eta/server";
import type { PiRpcOptions } from "./pi-rpc";
import { defaultRuntimes } from "@botiverse/oar";
import { isRuntimeId, RuntimeCatalog } from "./catalog";
import { OarDelegate } from "./delegate";
import { runtimeModels } from "./models";
import { piRpcDescription, piRpcOptions, registryWithPiRpc } from "./pi-rpc";

export {
  isRuntimeId,
  RUNTIME_IDS,
  type RuntimeId,
  type RuntimeInfo,
  type RuntimeModel,
} from "./catalog";
export { effortFor } from "./models";
export {
  hostOf,
  PI_RPC_ARGS_ENV,
  PI_RPC_COMMAND_ENV,
  PI_RPC_ENV,
  type PiHost,
  type PiRpcOptions,
  piRpcOptions,
  registryWithPiRpc,
} from "./pi-rpc";
export { type McpBridgeLauncher, runMcpBridge } from "@eta/runtime-kit";

export interface OarRuntimes extends SessionRuntimes {
  readonly catalog: RuntimeCatalog;
}

export interface OarRuntimesOptions {
  /** The runtimes to reach; oar's built-in ones by default (a test hands in scripted ones). */
  registry?: RuntimeRegistry;
  /**
   * How Pi runs: a native RPC process, when the environment asks for one. `null` says Pi runs in
   * this process, whatever the environment says.
   */
  pi?: PiRpcOptions | null | undefined;
  /** How a runtime that refuses credentials on `mcpServers` starts the stdio host MCP bridge. */
  mcpBridge?: McpBridgeLauncher;
  warn?: (message: string) => void;
}

export function createOarRuntimes(
  options: OarRuntimesOptions = {},
): OarRuntimes {
  const base = options.registry ?? defaultRuntimes;
  // The environment says how Pi runs, for the runtimes oar brings; a host's own registry is its
  // own business.
  const asked =
    options.pi !== undefined
      ? options.pi
      : options.registry === undefined
        ? piRpcOptions()
        : null;
  const registry = registryWithPiRpc(base, asked);
  const catalog = new RuntimeCatalog({ registry });
  const warn = options.warn ?? (() => undefined);
  if (asked !== undefined && asked !== null) {
    if (registry.get("pi")?.execution === "process")
      warn(
        `[eta-runtime-oar] pi runs as a native RPC process (${piRpcDescription(asked)})`,
      );
    else
      warn(
        "[eta-runtime-oar] oar's bundled Pi entry starts with the host's own executable, and that needs a Node host: pi runs in this process. Set ETA_PI_RPC_COMMAND to a Pi CLI (1.4.0 or newer) to run it as one.",
      );
  }
  return {
    catalog,
    open: (input: SessionRuntimeInput): SessionRuntime | undefined => {
      if (!isRuntimeId(input.runtime)) return undefined;
      // The first look at a runtime fills the catalog the model lookups read.
      if (catalog.peek(input.runtime) === undefined) void catalog.list();
      const delegate = new OarDelegate({
        runtime: input.runtime,
        catalog,
        sessionId: input.sessionId,
        cwd: input.cwd,
        resume: input.resume,
        agentPrompt: input.agentPrompt,
        remember: input.remember,
        hostTools: input.hostTools,
        mcpServers: input.mcpServers,
        mcpBridge: options.mcpBridge,
        launchArgs: input.launchArgs,
        wake: input.wake,
        warn,
      });
      return {
        models: runtimeModels(input.runtime, catalog),
        delegate,
        compact: async (config) => await delegate.compact(config),
        residency: () => delegate.residency(),
        release: async () => await delegate.release(),
        dispose: async () => await delegate.dispose(),
      };
    },
  };
}
