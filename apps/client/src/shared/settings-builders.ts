import type {
  AcpAgentView,
  AcpMachineList,
  AgentFields,
  AgentRuntime,
  AgentView,
  EtaModelConfig,
  MachineView,
  PrivateNetworkEntryReason,
  ProviderHeaders,
  ProviderInput,
  ProviderKind,
  ProviderSummary,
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

/** Build either full create fields or minimal update patch for an agent. */
export function buildAgentPatch(
  saved: AgentView | undefined,
  draft: {
    name: string;
    instructions: string;
    model: string;
    runtime: AgentRuntime;
    plugins: readonly string[];
    persona: string;
    machineId: string | null;
  },
): AgentFields | Partial<AgentFields> {
  const rawModel = draft.model.trim();
  const normalizedModel = !rawModel
    ? null
    : draft.runtime !== "eta" &&
        !rawModel.includes(":") &&
        rawModel !== saved?.model
      ? `${draft.runtime}:${rawModel}`
      : rawModel;

  const fields: AgentFields = {
    name: draft.name.trim(),
    instructions: draft.instructions,
    model: normalizedModel,
    runtime: draft.runtime,
    plugins: [...draft.plugins],
    persona: isExternalRuntime(draft.runtime) ? "" : draft.persona,
    machineId: draft.machineId,
    thinkingLevel: saved?.thinkingLevel ?? null,
  };

  if (!saved) return fields;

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
    ...(JSON.stringify(fields.plugins) !== JSON.stringify(saved.plugins) && {
      plugins: fields.plugins,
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
