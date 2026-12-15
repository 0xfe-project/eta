import type {
  AcpMachineList,
  ContextReading,
  SessionCompaction,
} from "@eta/client-contracts";
import { displayContext } from "@eta/client-contracts";
import { formatLocale, uiText } from "../i18n";
import { BUILTIN_RUNTIME_LABELS } from "./agent-runtimes";

/** Folded row representation shared between Legacy and Next `MemberContext` panels. */
export interface ContextFoldItem {
  key: string;
  name: string;
  brief?: string;
  meta?: string;
  body: string;
}

/**
 * Assigns stable keys to named prompt sections or tool entries coming from another process
 * so appending duplicates does not shift expanded row state.
 */
export function keyedContextItems<T extends { name: string }>(
  items: readonly T[],
): { item: T; key: string }[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const nth = (seen.get(item.name) ?? 0) + 1;
    seen.set(item.name, nth);
    return { item, key: nth === 1 ? item.name : `${item.name}#${nth}` };
  });
}

/** Resolves a human-readable runtime label for built-in and ACP agent runtimes. */
export function resolveRuntimeLabel(
  id: string,
  acp: Record<string, AcpMachineList>,
): string {
  const builtin = (BUILTIN_RUNTIME_LABELS as Record<string, string>)[id];
  if (builtin) return builtin;
  if (!id.startsWith("acp.")) return id;
  const label = Object.values(acp)
    .flatMap((list) => list.agents ?? [])
    .find((agent) => agent.runtime === id)?.label;
  return label ?? id.slice(4);
}

/** Parses and keys session prompt sections from untrusted IPC diagnostics JSON. */
export function parsePromptBlocks(sections: unknown): ContextFoldItem[] {
  const valid = (Array.isArray(sections) ? sections : [])
    .filter(
      (block): block is Record<string, unknown> =>
        block !== null && typeof block === "object",
    )
    .map((block) => ({
      name: typeof block.name === "string" ? block.name : "?",
      stable: block.stable === true,
      text: typeof block.text === "string" ? block.text : "",
    }));
  return keyedContextItems(valid).map(({ item, key }) => ({
    key: `prompt:${key}`,
    name: item.name,
    meta: uiText("contextBlockMeta", {
      half: item.stable ? "stable" : "adaptive",
      chars: item.text.length.toLocaleString(),
    }),
    body: item.text,
  }));
}

/** Parses and keys session tool descriptions from untrusted IPC diagnostics JSON. */
export function parseContextTools(tools: unknown): ContextFoldItem[] {
  const valid = (Array.isArray(tools) ? tools : []).map((entry) => {
    const tool = entry as Record<string, unknown> | null | undefined;
    return {
      name: typeof tool?.name === "string" ? tool.name : "?",
      description:
        typeof tool?.description === "string" ? tool.description.trim() : "",
    };
  });
  return keyedContextItems(valid).map(({ item, key }) => ({
    key: `tool:${key}`,
    name: item.name,
    brief: (item.description.split("\n")[0] ?? "").trim(),
    body: item.description,
  }));
}

/** Formats the header summary line describing current context usage and compactions. */
export function contextSummaryLine(
  reading: ContextReading | undefined,
  sessionId: string | undefined,
  compaction: SessionCompaction | undefined,
  compactionEpoch: number | undefined,
): string {
  if (compaction?.active) return uiText("contextCompacting");
  if (!reading || !sessionId) return "";
  const formatted = displayContext(reading, sessionId, formatLocale());
  const epoch = compactionEpoch ?? 0;
  return [
    uiText("contextRing", { detail: formatted.detail }),
    epoch > 0 ? uiText("contextCompactions", { count: String(epoch) }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
