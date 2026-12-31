import type {
  AgentResults,
  AgentRuntime,
  AgentRuntimeInfo,
  BuiltinAgentRuntime,
  MachineView,
} from "@eta/client-contracts";
import { AGENT_RUNTIMES, isExternalRuntime } from "@eta/client-contracts";

/** Display names for all built-in external (OAR) runtimes, aligned with `@botiverse/oar/brands`. */
export const BUILTIN_RUNTIME_LABELS: Readonly<
  Record<Exclude<BuiltinAgentRuntime, "eta">, string>
> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  pi: "Pi",
  antigravity: "Antigravity",
  grok: "Grok Build",
  qwen: "Qwen Code",
  qoder: "Qoder",
  codebuddy: "CodeBuddy Code",
  devin: "Devin",
  dsh: "DeepSeek Harness",
  factory: "Factory Droid",
  kimi: "Kimi Code",
  muse: "Muse Code",
  bottega: "Bottega",
  "minimax-code": "MiniMax Code",
  bub: "Bub",
  cybion: "Cybion",
  dim: "Dim",
  fx: "fx",
  morph: "Mister Morph",
  oi: "oi",
  omp: "Oh My Pi",
  vibe: "Mistral Vibe",
};

/** Why a runtime cannot be picked, in a few words. */
export type RuntimeReason =
  | "unauthenticated"
  | "missing"
  | "timeout"
  | "failed";

/**
 * Why a runtime cannot be picked, or undefined when it can. The probe's own words (a stack of
 * oar's, often) are the details under the field, never the option: an `error` whose words say it
 * timed out is a timeout (a runtime gets 30s to list its models), any other one a failure.
 */
export function runtimeReason(
  runtime: AgentRuntimeInfo,
): RuntimeReason | undefined {
  if (runtime.status === "available") return undefined;
  if (runtime.status !== "error") return runtime.status;
  return /timed? ?out/i.test(runtime.detail ?? "") ? "timeout" : "failed";
}

/** The short reason as the picker and the Runtimes section say it. */
export const reasonText = {
  unauthenticated: "runtimeNotSignedIn",
  missing: "runtimeNotInstalled",
  timeout: "runtimeProbeTimedOut",
  failed: "runtimeProbeFailed",
} as const satisfies Record<RuntimeReason, string>;

/** Amber for what the user can fix on the machine, red for a probe that went wrong. */
export function reasonTone(reason: RuntimeReason | undefined) {
  return reason === undefined
    ? "green"
    : reason === "timeout" || reason === "failed"
      ? "red"
      : "warning";
}

/** What signs a runtime in, run in a terminal on its machine; eta never signs one in itself. */
export const LOGIN_COMMANDS: Partial<Record<string, string>> = {
  claude: "claude",
  codex: "codex login",
  antigravity: "agy acp --login",
  grok: "grok login",
  qoder: "qodercli login",
  codebuddy: "codebuddy",
  devin: "devin auth login",
  factory: "droid",
  kimi: "kimi login",
  muse: "muse login",
  "minimax-code": "mcode login",
  dim: "dima --auth-setup",
  vibe: "vibe --setup",
};

/**
 * Past a runtime's own 30s: a client that gave up with it would call the whole machine
 * unreachable, and "timed out" would never be said.
 */
export const RUNTIMES_TIMEOUT_MS = 70_000;

export interface RuntimesCaller {
  call: <T>(
    target: string,
    action: string,
    args: Record<string, unknown>,
    options?: { timeoutMs?: number; silent?: boolean },
  ) => Promise<T>;
}

/**
 * A machine's runtimes (`machineId` undefined or null is the primary). `fresh` asks them again
 * past the host's cache, which keeps a failed answer as long as a good one.
 */
export async function askRuntimes(
  host: RuntimesCaller,
  machineId: string | null | undefined,
  fresh = false,
) {
  const result = await host.call<AgentResults["runtimes"]>(
    "agents",
    "runtimes",
    {
      ...(fresh ? { fresh: true } : {}),
      ...(machineId ? { machineId } : {}),
    },
    { timeoutMs: RUNTIMES_TIMEOUT_MS, silent: !fresh },
  );
  return result.runtimes;
}

/** Preferred machine ID for external runtimes (primary first, otherwise first available). */
export function preferredMachineId(
  machines: readonly MachineView[],
): string | null {
  return (
    machines.find((item) => item.kind === "primary")?.id ??
    machines[0]?.id ??
    null
  );
}

/**
 * Normalizes a machine ID for runtime probing and caching:
 * empty/null/undefined or the primary machine's ID all resolve to `null` (primary),
 * so `"Default (Primary)"` (`""`) and the primary machine's explicit ID share the
 * same cache key and never trigger a duplicate probe.
 */
export function normalizeRuntimeMachineId(
  machineId: string | null | undefined,
  machines?: readonly MachineView[],
): string | null {
  if (!machineId) return null;
  const primaryId = machines?.find((item) => item.kind === "primary")?.id;
  if (primaryId && machineId === primaryId) return null;
  return machineId;
}

/** Reason a runtime ID cannot run on the probed machine, or undefined when available/unknown. */
export function runtimeReasonOf(
  id: AgentRuntime,
  installed: readonly AgentRuntimeInfo[] | null | undefined,
): RuntimeReason | undefined {
  const info = installed?.find((item) => item.id === id);
  return info ? runtimeReason(info) : undefined;
}

/** Ordered list of runtimes: available/unknown first, unavailable (with a reason) last. */
export function runtimeListFor(
  installed: readonly AgentRuntimeInfo[] | null | undefined,
  current: AgentRuntime,
): AgentRuntime[] {
  const all = [
    ...new Set<AgentRuntime>([
      ...AGENT_RUNTIMES,
      ...(installed?.map((item) => item.id) ?? []),
      current,
    ]),
  ];
  return [
    ...all.filter((id) => !runtimeReasonOf(id, installed)),
    ...all.filter((id) => runtimeReasonOf(id, installed)),
  ];
}

/** Display label for a runtime ID, preferring the probed label, then built-in label. */
export function runtimeLabelFor(
  id: AgentRuntime,
  installed: readonly AgentRuntimeInfo[] | null | undefined,
  etaLabel: string,
): string {
  if (id === "eta") return etaLabel;
  return (
    installed?.find((item) => item.id === id)?.label ??
    (BUILTIN_RUNTIME_LABELS as Record<string, string>)[id] ??
    id
  );
}

/** Probed runtime info for the selected external runtime, if present. */
export function externalRuntimeInfo(
  installed: readonly AgentRuntimeInfo[] | null | undefined,
  runtime: AgentRuntime,
): AgentRuntimeInfo | undefined {
  return installed?.find((item) => item.id === runtime);
}

export type ExternalModelPickerState = "loading" | "error" | "select" | "input";

/**
 * UI state for the external-harness model control:
 * - `"loading"` while `installed === undefined` or `probing === true`
 * - `"error"` when `installed === null` (probe failed)
 * - `"select"` when probe resolved and `external.models.length > 0`
 * - `"input"` only when probe resolved with 0 models
 */
export function externalModelPickerState(
  installed: readonly AgentRuntimeInfo[] | null | undefined,
  probing: boolean,
  runtime: AgentRuntime,
): ExternalModelPickerState {
  if (!isExternalRuntime(runtime)) return "input";
  if (installed === undefined || probing) return "loading";
  if (installed === null) return "error";
  const info = externalRuntimeInfo(installed, runtime);
  return info && info.models.length > 0 ? "select" : "input";
}

/** Display label for the currently selected external model. */
export function externalModelDisplayValue(
  runtime: AgentRuntime,
  model: string,
  models: readonly AgentRuntimeInfo["models"][number][],
  defaultLabel: string,
): string {
  return (
    models.find((entry) => `${runtime}:${entry.id}` === model)?.name ||
    model ||
    defaultLabel
  );
}

/** Whether a runtime id is a user-configured ACP runtime (`acp.<id>`). */
function isAcpRuntimeId(runtime: AgentRuntime): runtime is `acp.${string}` {
  return runtime.startsWith("acp.");
}

/**
 * If the currently selected ACP model is listed as `effortsUnknown: true`, return its bare model
 * id so the UI can lazily probe only that single model; otherwise return `undefined`.
 */
export function unprobedAcpModelId(
  runtime: AgentRuntime,
  model: string,
  installed: readonly AgentRuntimeInfo[] | null | undefined,
): string | undefined {
  if (!isAcpRuntimeId(runtime) || !installed) return undefined;
  const info = installed.find((item) => item.id === runtime);
  if (!info || info.status !== "available") return undefined;
  const raw = model.trim();
  const bareId = raw.startsWith(`${runtime}:`)
    ? raw.slice(runtime.length + 1)
    : raw;
  const entry =
    bareId === ""
      ? info.models.find((item) => item.default)
      : info.models.find((item) => item.id === bareId);
  return entry?.effortsUnknown === true ? entry.id : undefined;
}

/** Lazily probe a single ACP model's exact `thought_level` options on the target machine. */
export async function askProbeRuntimeModel(
  host: RuntimesCaller,
  args: {
    runtime: AgentRuntime;
    modelId: string;
    machineId?: string | null | undefined;
  },
): Promise<AgentResults["probeModel"]> {
  return await host.call<AgentResults["probeModel"]>(
    "agents",
    "probeModel",
    {
      runtime: args.runtime,
      modelId: args.modelId,
      ...(args.machineId ? { machineId: args.machineId } : {}),
    },
    { timeoutMs: RUNTIMES_TIMEOUT_MS, silent: true },
  );
}

/** Merge a single-model lazy probe result into a cached runtimes list without clobbering others. */
export function mergeProbedRuntimeModels(
  installed: readonly AgentRuntimeInfo[],
  runtime: AgentRuntime,
  result: AgentResults["probeModel"],
): AgentRuntimeInfo[] {
  if (result.models.length === 0 && result.model === null) {
    return [...installed];
  }
  return installed.map((info) => {
    if (info.id !== runtime) return info;
    if (result.models.length > 0) {
      return { ...info, models: result.models };
    }
    const updated = result.model!;
    return {
      ...info,
      models: info.models.map((item) =>
        item.id === updated.id ? updated : item,
      ),
    };
  });
}
