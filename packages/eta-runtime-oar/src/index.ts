/**
 * Claude Code, Codex, OpenCode, Pi, Antigravity, Grok Build, Qwen Code, Qoder, CodeBuddy Code,
 * Devin, DeepSeek Harness, Factory Droid, Kimi Code, Muse Code, Bottega, and community OAR runtimes
 * (MiniMax Code, Bub, Cybion, Dim, fx, Mister Morph, oi, Mistral Vibe) as runtimes an eta session
 * can run on, through oar.
 *
 * `createOarRuntimes` is what a session host is given (`SessionRuntimes`): for a session whose
 * metadata names one of these runtimes it opens a delegate that takes the session's runs, and the
 * runtime's catalog as the session's model layer. `catalog` is the same answer a settings screen
 * reads: which runtimes this machine has, and their models.
 */
import type { Runtime, RuntimeRegistry } from "@botiverse/oar";
import type { CybionOptions } from "@botiverse/oar/community";
import type { McpBridgeLauncher } from "@eta/runtime-kit";
import type {
  SessionRuntime,
  SessionRuntimeInput,
  SessionRuntimes,
} from "@eta/server";
import process from "node:process";
import { createRuntimeRegistry, defaultRuntimes } from "@botiverse/oar";
import {
  createBubRuntime,
  createCybionRuntime,
  createDimRuntime,
  createFxRuntime,
  createMiniMaxCodeRuntime,
  createMorphRuntime,
  createOiRuntime,
  createOmpRuntime,
  createVibeRuntime,
} from "@botiverse/oar/community";
import { isRuntimeId, RuntimeCatalog } from "./catalog";
import { OarDelegate } from "./delegate";
import { runtimeModels } from "./models";

export {
  isRuntimeId,
  RUNTIME_IDS,
  type RuntimeId,
  type RuntimeInfo,
  type RuntimeModel,
} from "./catalog";
export { effortFor } from "./models";
export { type McpBridgeLauncher, runMcpBridge } from "@eta/runtime-kit";

export interface OarRuntimes extends SessionRuntimes {
  readonly catalog: RuntimeCatalog;
}

export interface OarRuntimesOptions {
  /** The runtimes to reach; oar's built-in and community ones by default (a test hands in scripted ones). */
  registry?: RuntimeRegistry;
  /** How a runtime that refuses credentials on `mcpServers` starts the stdio host MCP bridge. */
  mcpBridge?: McpBridgeLauncher;
  warn?: (message: string) => void;
}

function cybionConfig(
  overlay?: Readonly<Record<string, string | null>>,
): CybionOptions | undefined {
  const read = (key: string): string | undefined => {
    const raw =
      overlay !== undefined && Object.hasOwn(overlay, key)
        ? (overlay[key] ?? undefined)
        : process.env[key];
    const trimmed = raw?.trim();
    return trimmed === undefined || trimmed === "" ? undefined : trimmed;
  };
  const baseUrl = read("CYBION_BASE_URL");
  const apiKey = read("CYBION_API_KEY");
  return baseUrl !== undefined && apiKey !== undefined
    ? { baseUrl, apiKey }
    : undefined;
}

/**
 * Cybion reaches a remote Agent API over HTTP and requires `{ baseUrl, apiKey }` at construction.
 * Read `CYBION_BASE_URL` and `CYBION_API_KEY` from the host/session environment so an unconfigured
 * machine reports Cybion as unavailable instead of advertising it as ready.
 */
function createEnvCybionRuntime(): Runtime {
  const template = createCybionRuntime({
    baseUrl: "https://cybion.invalid",
    apiKey: "unconfigured",
  });
  return {
    ...template,
    installation: async (options = {}) => {
      const config = cybionConfig(options.env);
      if (config === undefined) {
        return {
          kind: "unsupported",
          code: "dependency_missing",
          reason:
            "set CYBION_BASE_URL and CYBION_API_KEY to connect to a Cybion deployment",
        };
      }
      return await createCybionRuntime(config).installation(options);
    },
    session: async (installation, options, context) => {
      const config = cybionConfig(options.env);
      if (config === undefined) {
        throw new Error(
          "Cybion requires CYBION_BASE_URL and CYBION_API_KEY in the environment",
        );
      }
      return await createCybionRuntime(config).session(
        installation,
        options,
        context,
      );
    },
  };
}

/** Build the default OAR registry: all built-in `defaultRuntimes` plus all community adapters. */
export function createDefaultOarRegistry(): RuntimeRegistry {
  return createRuntimeRegistry([
    ...defaultRuntimes.list(),
    createMiniMaxCodeRuntime(),
    createBubRuntime(),
    createEnvCybionRuntime(),
    createDimRuntime(),
    createFxRuntime(),
    createMorphRuntime(),
    createOiRuntime(),
    createOmpRuntime(),
    createVibeRuntime(),
  ]);
}

export function createOarRuntimes(
  options: OarRuntimesOptions = {},
): OarRuntimes {
  const catalog = new RuntimeCatalog({
    registry: options.registry ?? createDefaultOarRegistry(),
  });
  const warn = options.warn ?? (() => undefined);
  return {
    catalog,
    capabilities: (runtime) =>
      isRuntimeId(runtime) ? catalog.capabilities(runtime) : undefined,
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
        onCapabilities: input.onCapabilities,
        mcpServers: input.mcpServers,
        mcpBridge: options.mcpBridge,
        launchArgs: input.launchArgs,
        wake: input.wake,
        lost: input.lost,
        lostTold: input.lostTold,
        backgroundChanged: input.backgroundChanged,
        warn,
      });
      return {
        models: runtimeModels(input.runtime, catalog),
        delegate,
        compact: async (config) => await delegate.compact(config),
        manualCompaction: () => delegate.manualCompaction(),
        residency: () => delegate.residency(),
        background: () => delegate.background(),
        backgroundTasks: () => delegate.backgroundTasks(),
        stopTask: async (taskId) => await delegate.stopTask(taskId),
        release: async () => await delegate.release(),
        dispose: async () => await delegate.dispose(),
      };
    },
  };
}
