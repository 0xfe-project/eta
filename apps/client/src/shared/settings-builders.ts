import type {
  AcpAgentView,
  AcpMachineList,
  AgentFields,
  AgentRuntime,
  AgentView,
  EtaModelConfig,
  MachineView,
  MemoryEntryView,
  PrivateNetworkEntryReason,
  ProjectView,
  ProviderHeaders,
  ProviderInput,
  ProviderKind,
  ProviderSummary,
  ThinkingLevel,
} from "@eta/client-contracts";
import type { HeaderDraft } from "./provider-connection";
import { isExternalRuntime } from "@eta/client-contracts";

/** Primary and daemon machines ordered with primary first, then alphabetically. */
export function acpMachines(machines: readonly MachineView[]): MachineView[] {
  return machines
    .filter(
      (machine) => machine.kind === "primary" || machine.kind === "daemon",
    )
    .sort(
      (a, b) =>
        Number(b.kind === "primary") - Number(a.kind === "primary") ||
        a.name.localeCompare(b.name),
    );
}

/** A machine that can be asked: primary always, daemon while online. */
export function acpReachable(machine: MachineView): boolean {
  return machine.kind === "primary" || machine.status === "online";
}

/** Whether external agents on a machine can be edited right now. */
export function acpWritable(
  machine: MachineView | undefined,
  lists: Record<string, AcpMachineList>,
): boolean {
  if (!machine || !acpReachable(machine)) return false;
  const list = lists[machine.id];
  return list !== undefined && list.error === undefined;
}

export interface GroupedAcpMachine {
  machineId: string;
  machineName: string;
  primary: boolean;
  online: boolean;
  writable: boolean;
  error?: string;
  agents: AcpAgentView[];
}

/** Group external ACP agents by machine (`primary` first, then daemons). */
export function groupAcpByMachine(
  machines: readonly MachineView[],
  lists: Record<string, AcpMachineList>,
): GroupedAcpMachine[] {
  const ordered = acpMachines(machines);
  const seen = new Set<string>();
  const groups: GroupedAcpMachine[] = [];

  for (const machine of ordered) {
    seen.add(machine.id);
    const list = lists[machine.id];
    groups.push({
      machineId: machine.id,
      machineName: machine.name,
      primary: machine.kind === "primary",
      online: acpReachable(machine),
      writable: acpWritable(machine, lists),
      error: list?.error,
      agents: list?.agents ?? [],
    });
  }

  for (const [machineId, list] of Object.entries(lists)) {
    if (seen.has(machineId)) continue;
    groups.push({
      machineId,
      machineName: machineId,
      primary: false,
      online: true,
      writable: list.error === undefined,
      error: list.error,
      agents: list.agents ?? [],
    });
  }

  return groups;
}

export interface AgentWorkerGuardrails {
  allowSpawnWorkers?: boolean;
  maxConcurrentWorkers?: number;
  maxWorkerDepth?: number;
}

type AgentViewWithWorkers = AgentView & AgentWorkerGuardrails;
type AgentFieldsWithWorkers = AgentFields & AgentWorkerGuardrails;

interface AgentDraft {
  name: string;
  instructions: string;
  model: string;
  runtime: AgentRuntime;
  plugins: readonly string[];
  persona: string;
  machineId: string | null;
  thinkingLevel?: ThinkingLevel | null;
  allowSpawnWorkers?: boolean;
  maxConcurrentWorkers?: number;
  maxWorkerDepth?: number;
}

/**
 * Whether an agent can be saved with this model: one on eta's own loop runs on the model it names,
 * an external runtime has a default of its own. One made before models were required keeps saving.
 */
export function agentModelChosen(
  draft: Pick<AgentDraft, "runtime" | "model">,
  saved: Pick<AgentView, "runtime" | "model"> | undefined,
): boolean {
  return (
    draft.runtime !== "eta" ||
    Boolean(draft.model.trim()) ||
    Boolean(saved?.runtime === "eta" && !saved.model)
  );
}

/** Build either full create fields or minimal update patch for an agent. */
export function buildAgentPatch(
  saved: undefined,
  draft: AgentDraft,
): AgentFieldsWithWorkers;
export function buildAgentPatch(
  saved: AgentViewWithWorkers | undefined,
  draft: AgentDraft,
): AgentFieldsWithWorkers | Partial<AgentFieldsWithWorkers>;
export function buildAgentPatch(
  saved: AgentViewWithWorkers | undefined,
  draft: AgentDraft,
): AgentFieldsWithWorkers | Partial<AgentFieldsWithWorkers> {
  const rawModel = draft.model.trim();
  const normalizedModel = !rawModel
    ? null
    : draft.runtime !== "eta" &&
        !rawModel.includes(":") &&
        rawModel !== saved?.model
      ? `${draft.runtime}:${rawModel}`
      : rawModel;

  const thinkingLevel =
    "thinkingLevel" in draft
      ? (draft.thinkingLevel ?? null)
      : (saved?.thinkingLevel ?? null);

  const workerGuardrails: AgentWorkerGuardrails = {
    ...(draft.allowSpawnWorkers !== undefined && {
      allowSpawnWorkers: draft.allowSpawnWorkers,
    }),
    ...(draft.maxConcurrentWorkers !== undefined && {
      maxConcurrentWorkers: draft.maxConcurrentWorkers,
    }),
    ...(draft.maxWorkerDepth !== undefined && {
      maxWorkerDepth: draft.maxWorkerDepth,
    }),
  };

  const fields: AgentFieldsWithWorkers = {
    name: draft.name.trim(),
    instructions: draft.instructions,
    model: normalizedModel,
    runtime: draft.runtime,
    plugins: [...draft.plugins],
    persona: isExternalRuntime(draft.runtime) ? "" : draft.persona,
    machineId: draft.machineId,
    thinkingLevel,
    ...workerGuardrails,
  };

  if (!saved) return fields;

  const savedAllowSpawn = saved.allowSpawnWorkers ?? true;
  const savedMaxConcurrent = saved.maxConcurrentWorkers ?? 4;
  const savedMaxDepth = saved.maxWorkerDepth ?? 1;

  return {
    ...(fields.name !== saved.name && { name: fields.name }),
    ...(fields.instructions !== saved.instructions && {
      instructions: fields.instructions,
    }),
    ...(fields.model !== saved.model && { model: fields.model }),
    ...(fields.runtime !== saved.runtime && { runtime: fields.runtime }),
    ...(fields.persona !== saved.persona && { persona: fields.persona }),
    ...(fields.machineId !== saved.machineId && {
      machineId: fields.machineId,
    }),
    ...(fields.thinkingLevel !== saved.thinkingLevel && {
      thinkingLevel: fields.thinkingLevel,
    }),
    ...(JSON.stringify(fields.plugins) !== JSON.stringify(saved.plugins) && {
      plugins: fields.plugins,
    }),
    ...(draft.allowSpawnWorkers !== undefined &&
      draft.allowSpawnWorkers !== savedAllowSpawn && {
        allowSpawnWorkers: draft.allowSpawnWorkers,
      }),
    ...(draft.maxConcurrentWorkers !== undefined &&
      draft.maxConcurrentWorkers !== savedMaxConcurrent && {
        maxConcurrentWorkers: draft.maxConcurrentWorkers,
      }),
    ...(draft.maxWorkerDepth !== undefined &&
      draft.maxWorkerDepth !== savedMaxDepth && {
        maxWorkerDepth: draft.maxWorkerDepth,
      }),
  };
}

/** Generate a unique provider id slug from its display name. */
export function uniqueProviderId(
  name: string,
  taken: readonly string[],
): string {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}._-]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "provider";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** Parse comma/newline-separated model IDs into `EtaModelConfig[]`, preserving existing metadata. */
export function parseModelsCsv(
  raw: string,
  existing: readonly EtaModelConfig[] = [],
): EtaModelConfig[] {
  const byId = new Map(existing.map((m) => [m.id, m]));
  const ids = [
    ...new Set(
      raw
        .split(/[,\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  return ids.map((id) => byId.get(id) ?? { id, name: id });
}

export interface ProviderSavePatch {
  id?: string;
  kind?: ProviderKind;
  name?: string;
  baseUrl?: string;
  apiKey?: string | null;
  headers?: ProviderHeaders | null;
  models?: EtaModelConfig[];
}

/** Build a `ProviderInput` payload for `providers.save` (editing or creating). */
export function buildProviderSavePayload(
  current: ProviderSummary | undefined,
  patch: ProviderSavePatch,
): ProviderInput {
  const headers = "headers" in patch ? patch.headers : current?.headers;
  return {
    id: patch.id ?? current?.id ?? "provider",
    name: "name" in patch ? patch.name : current?.name,
    baseUrl: patch.baseUrl ?? current?.baseUrl ?? "",
    kind: patch.kind ?? current?.kind ?? "openai-compatible",
    ...(headers === undefined ? {} : { headers }),
    ...("apiKey" in patch && patch.apiKey !== undefined
      ? { apiKey: patch.apiKey }
      : {}),
    models: patch.models ?? current?.models ?? [],
  };
}

/** Parse `Header-Name: value` lines into `HeaderDraft[]` for `buildProviderHeaders`. */
export function parseHeaderLines(raw: string): HeaderDraft[] {
  const lines = raw.split(/\r?\n/);
  const drafts: HeaderDraft[] = [];
  let id = 1;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    const eq = trimmed.indexOf("=");
    const sep =
      colon >= 0 && (eq < 0 || colon < eq) ? colon : eq >= 0 ? eq : -1;
    if (sep < 0) {
      drafts.push({ id: id++, name: trimmed, value: "" });
    } else {
      drafts.push({
        id: id++,
        name: trimmed.slice(0, sep).trim(),
        value: trimmed.slice(sep + 1).trim(),
      });
    }
  }
  return drafts;
}

/** Format saved `ProviderHeaders` into editable `Header-Name: value` lines. */
export function formatHeaderLines(
  headers: ProviderHeaders | undefined,
): string {
  return Object.entries(headers ?? {})
    .map(([k, v]) => (v === null ? `${k}:` : `${k}: ${v}`))
    .join("\n");
}

/** Extract structured private network rejection reason from host error message. */
export function parsePrivateNetworkError(
  error: unknown,
): PrivateNetworkEntryReason | undefined {
  const message = error instanceof Error ? error.message : String(error);
  const match = /invalid_private_network: (\w+) /.exec(message);
  const reason = match?.[1] as PrivateNetworkEntryReason | undefined;
  const known: readonly PrivateNetworkEntryReason[] = [
    "syntax",
    "url",
    "port",
    "prefix",
    "never",
    "loopback",
  ];
  return reason && known.includes(reason) ? reason : undefined;
}

/** Validate a user-typed font family name (matching legacy appearance.tsx). */
export function validateFontName(raw: string): boolean {
  return /^[\p{L}\p{N}\p{M} ._-]{0,64}$/u.test(raw.trim());
}

/** Projects hosted on the primary machine whose `.mcp.json` this host can write. */
export function primaryWritableProjects(
  machines: readonly MachineView[],
  projects: readonly ProjectView[],
): ProjectView[] {
  const primary = machines.find((item) => item.kind === "primary");
  if (!primary) return [];
  return projects
    .filter((item) => item.machineId === primary.id && !item.archived)
    .sort((a, b) => a.display.localeCompare(b.display));
}

/** Validate a plugin marketplace source URL (http/https and not duplicate). */
export function validateMarketSourceUrl(
  address: string,
  existingUrls: readonly string[],
): "invalid" | "duplicate" | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return "invalid";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "invalid";
  if (existingUrls.includes(address)) return "duplicate";
  return undefined;
}

/** Validate an optional plugin marketplace GitHub proxy URL. */
export function validateMarketProxyUrl(raw: string): boolean {
  const clean = raw.trim();
  return clean === "" || /^https?:\/\/[^\s/]+/i.test(clean);
}

/** Validate a machine max-active-runs limit (integer 1..20). */
export function validateMaxActiveRuns(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^(?:[1-9]|1\d|20)$/.test(trimmed)) return undefined;
  return Number(trimmed);
}

/** Format a memory entry's metadata line (matching legacy memory.tsx). */
export function formatMemoryEntryMeta(entry: MemoryEntryView): string {
  const parts = [entry.id, entry.section];
  if (entry.topic) parts.push(`topic:${entry.topic}`);
  if (entry.month) parts.push(entry.month);
  if (entry.date) parts.push(entry.date);
  if (entry.author) parts.push(`@${entry.author}`);
  if (entry.archiveReason) parts.push(entry.archiveReason);
  return parts.join(" · ");
}
