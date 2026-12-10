/**
 * Persistent host settings for layered memory governance:
 * - `memory.autoConsolidate`: automatically consolidate hot MEMORY.md when it
 *   crosses its soft cap (default: `true`);
 * - `memory.trashDays`: retention window for `memory/_archive/` (default: 30).
 */

import type { MemoryGovernanceSettings } from "@eta/client-contracts";
import type { SettingStore } from "../settings/store";
import { MEMORY_TRASH_DAYS } from "@eta/client-contracts";

const AUTO_CONSOLIDATE_KEY = "memory.autoConsolidate";
const TRASH_DAYS_KEY = "memory.trashDays";

function isValidTrashDays(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MEMORY_TRASH_DAYS.min &&
    value <= MEMORY_TRASH_DAYS.max
  );
}

/** Reads current memory governance settings with defaults applied. */
export function memorySettings(
  store: Pick<SettingStore, "get">,
): MemoryGovernanceSettings {
  const rawAuto = store.get(AUTO_CONSOLIDATE_KEY);
  const rawDays = store.get(TRASH_DAYS_KEY);
  return {
    autoConsolidate: typeof rawAuto === "boolean" ? rawAuto : true,
    trashDays: isValidTrashDays(rawDays) ? rawDays : MEMORY_TRASH_DAYS.default,
  };
}

/** Validates and persists partial updates to memory governance settings. */
export function saveMemorySettings(
  store: Pick<SettingStore, "get" | "set">,
  patch: Partial<MemoryGovernanceSettings>,
): MemoryGovernanceSettings {
  if (patch.autoConsolidate !== undefined) {
    if (typeof patch.autoConsolidate !== "boolean") {
      throw new TypeError(
        "memory.setSettings: autoConsolidate must be boolean",
      );
    }
    store.set(AUTO_CONSOLIDATE_KEY, patch.autoConsolidate);
  }
  if (patch.trashDays !== undefined) {
    if (!isValidTrashDays(patch.trashDays)) {
      throw new RangeError(
        `memory.setSettings: trashDays must be an integer between ${MEMORY_TRASH_DAYS.min} and ${MEMORY_TRASH_DAYS.max}`,
      );
    }
    store.set(TRASH_DAYS_KEY, patch.trashDays);
  }
  return memorySettings(store);
}
