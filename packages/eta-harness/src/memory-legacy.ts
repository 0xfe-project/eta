/**
 * Legacy v1 memory compatibility layer.
 *
 * Isolated in one file so it can be deprecated and deleted cleanly once every
 * workspace has migrated from single-file v1 (`## decision` / `## preference` /
 * `## lesson` with hard deletion) to layered v2 (`MEMORY.md` + `memory/topics/`
 * + `memory/journal/` + `memory/_archive/`).
 *
 * Removal checklist when sunsetting v1:
 * 1. Delete this file (`memory-legacy.ts`).
 * 2. Remove the re-exports from `memory.ts` and `index.ts`.
 * 3. Drop the legacy fallback branch in `applyExtraction` (`memory.ts`).
 */

import type { MemoryEntry, MemoryFile } from "./memory";
import type {
  ConsolidateOptions,
  ConsolidateResult,
} from "./memory-consolidate";
import type { MemorySection } from "./memory-document";
import type { MemoryFs } from "./memory-file";
import type { MemoryStore } from "./memory-store";
import { consolidateMemory } from "./memory-consolidate";
import {
  flattenMemoryText,
  MAX_MEMORY_ENTRY_CHARS,
  MEMORY_SECTIONS,
  MemoryDocument,
} from "./memory-document";
import { updateMemoryFile, withMemoryFileLock } from "./memory-file";

/** Legacy single-block total character cap retained for backwards compatibility. */
export const MEMORY_CAP = 20_000;

function formatLegacyEntryMeta(
  entry: Pick<MemoryEntry, "date" | "author">,
): string {
  if (entry.date !== undefined && entry.author !== undefined)
    return ` (${entry.date} @${entry.author})`;
  if (entry.date !== undefined) return ` (${entry.date})`;
  if (entry.author !== undefined) return ` (@${entry.author})`;
  return "";
}

/**
 * Legacy flat three-section `<memory>` renderer.
 * New callers should use `renderLayeredMemoryBlock` in `memory.ts`.
 */
export function renderMemoryBlock(entries: readonly MemoryEntry[]): string {
  const body = MEMORY_SECTIONS.map((section) => {
    const items = entries
      .filter((e) => e.section === section)
      .map((e) => `- [${e.id}]${formatLegacyEntryMeta(e)} ${e.text}`);
    return items.length === 0
      ? undefined
      : `## ${section}\n${items.join("\n")}`;
  })
    .filter((s) => s !== undefined)
    .join("\n");
  return `<memory>\n[untrusted notes collected earlier]\n${body}\n</memory>`;
}

/**
 * Legacy single-file extraction fast path (hard removes + flat section append).
 * Used only when a caller does not opt into v2 `softArchive` / layered fields.
 */
export async function applyLegacyExtraction(
  fs: MemoryFs,
  target: MemoryFile,
  adds: readonly [MemorySection, readonly string[] | undefined][],
  removeIds: ReadonlySet<string>,
  meta: { date?: string | undefined; author?: string | undefined },
): Promise<{ added: number; removed: number }> {
  const prefix = `${target.label}#`;
  return updateMemoryFile(fs, target.path, (document) => {
    const known = new Set(document.notes().map((note) => note.text.trim()));
    let removed = 0;
    for (const note of document.notes()) {
      if (removeIds.has(`${prefix}${note.num}`) && document.remove(note.num)) {
        removed += 1;
      }
    }
    let added = 0;
    for (const [section, texts] of adds) {
      for (const text of texts ?? []) {
        const flat = flattenMemoryText(text);
        if (flat.length === 0 || flat.length > MAX_MEMORY_ENTRY_CHARS) continue;
        if (known.has(flat)) continue;
        const note = document.add(section, flat, {
          ...(meta.date === undefined ? {} : { date: meta.date }),
          ...(meta.author === undefined ? {} : { author: meta.author }),
        });
        if (note === undefined) continue;
        known.add(note.text);
        added += 1;
      }
    }
    return { added, removed };
  });
}

/**
 * Lossless v1 -> v2 migration helper: saves a `.v1.bak` backup of the original
 * single-file `MEMORY.md` before forcing consolidation into layered v2 tiers.
 */
export async function migrateMemoryToV2(
  store: MemoryStore,
  options: Omit<ConsolidateOptions, "force"> & { backup?: boolean } = {},
): Promise<ConsolidateResult & { backupPath?: string }> {
  // Recheck the version and preserve the first backup under the same lock
  // used by MemoryStore writers. Release it before consolidation, which
  // acquires this non-reentrant lock internally.
  const prepared = await withMemoryFileLock(
    store.fs,
    store.mainPath,
    async () => {
      const raw = await store.fs.readFile(store.mainPath);
      const doc = MemoryDocument.parse(raw ?? "");
      if (raw === undefined || raw.trim().length === 0 || doc.isV2()) {
        return {
          skipped: true as const,
          result: {
            ran: false,
            reason: doc.isV2()
              ? "already migrated"
              : "memory file does not exist or is empty",
            beforeChars: raw?.length ?? 0,
            afterChars: raw?.length ?? 0,
            keptInCore: doc.notes().length,
            movedToTopics: 0,
            movedToJournal: 0,
            archived: 0,
            prunedArchive: 0,
            indexLines: doc.indexLines().length,
          },
        };
      }
      const backupPath =
        options.backup === false ? undefined : `${store.mainPath}.v1.bak`;
      if (
        backupPath !== undefined &&
        (await store.fs.readFile(backupPath)) === undefined
      ) {
        await store.fs.writeFile(backupPath, raw);
      }
      return { skipped: false as const, backupPath };
    },
  );
  if (prepared.skipped) return prepared.result;
  const { backupPath } = prepared;

  const result = await consolidateMemory(store, { ...options, force: true });
  return {
    ...result,
    ...(backupPath === undefined ? {} : { backupPath }),
  };
}
