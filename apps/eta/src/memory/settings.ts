/**
 * Persistent host settings for layered memory governance:
 * - `memory.agentHotCap`: character budget for each agent prompt block;
 * - `memory.autoConsolidate`: automatically consolidate hot MEMORY.md when it
 *   crosses its soft cap (default: `true`);
 * - `memory.trashDays`: retention window for `memory/_archive/` (default: 30).
 */

import type { MemoryGovernanceSettings } from "@eta/client-contracts";
import type { SettingStore } from "../settings/store";
import { MEMORY_AGENT_HOT_CAP, MEMORY_TRASH_DAYS } from "@eta/client-contracts";
import { AGENT_HOT_CAP } from "@eta/harness";

const AGENT_HOT_CAP_KEY = "memory.agentHotCap";

const AUTO_CONSOLIDATE_KEY = "memory.autoConsolidate";
const TRASH_DAYS_KEY = "memory.trashDays";

function inRange(
  value: unknown,
  range: { min: number; max: number },
): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= range.min &&
    value <= range.max
  );
}

/** Reads current memory governance settings with defaults applied. */
export function memorySettings(
  store: Pick<SettingStore, "get">,
): Required<MemoryGovernanceSettings> {
  const cap = store.get(AGENT_HOT_CAP_KEY);
  const rawAuto = store.get(AUTO_CONSOLIDATE_KEY);
  const rawDays = store.get(TRASH_DAYS_KEY);
  return {
    agentHotCap: inRange(cap, MEMORY_AGENT_HOT_CAP) ? cap : AGENT_HOT_CAP,
    autoConsolidate: typeof rawAuto === "boolean" ? rawAuto : true,
    trashDays: inRange(rawDays, MEMORY_TRASH_DAYS)
      ? rawDays
      : MEMORY_TRASH_DAYS.default,
  };
}

/** Validates and persists partial updates to memory governance settings. */
export function saveMemorySettings(
  store: Pick<SettingStore, "get" | "set">,
  patch: Partial<MemoryGovernanceSettings>,
): MemoryGovernanceSettings {
  const { autoConsolidate, trashDays, agentHotCap } = patch;
  if (autoConsolidate !== undefined && typeof autoConsolidate !== "boolean") {
    throw new TypeError("memory.setSettings: autoConsolidate must be boolean");
  }
  if (trashDays !== undefined && !inRange(trashDays, MEMORY_TRASH_DAYS)) {
    throw new RangeError(
      `memory.setSettings: trashDays must be an integer between ${MEMORY_TRASH_DAYS.min} and ${MEMORY_TRASH_DAYS.max}`,
    );
  }
  if (
    agentHotCap !== undefined &&
    !inRange(agentHotCap, MEMORY_AGENT_HOT_CAP)
  ) {
    throw new RangeError(
      `memory.setSettings: agentHotCap must be an integer between ${MEMORY_AGENT_HOT_CAP.min} and ${MEMORY_AGENT_HOT_CAP.max}`,
    );
  }
  if (autoConsolidate !== undefined)
    store.set(AUTO_CONSOLIDATE_KEY, autoConsolidate);
  if (trashDays !== undefined) store.set(TRASH_DAYS_KEY, trashDays);
  if (agentHotCap !== undefined) store.set(AGENT_HOT_CAP_KEY, agentHotCap);
  return memorySettings(store);
}
