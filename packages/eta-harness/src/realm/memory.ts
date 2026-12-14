/**
 * `eta:{layer}:memory`: structured access to one layer's MEMORY.md and its
 * companion `memory/topics/`, `memory/journal/`, and `memory/_archive/` tiers.
 *
 * Keeps synchronous `list`/`get` and async `add`/`remove` fully backwards-compatible,
 * while exposing layered read/search/write/archive/restore backed by `MemoryStore`.
 */

import type { MemoryEntry } from "../memory";
import type { MemoryNote, MemorySection } from "../memory-document";
import type {
  MemorySearchHit,
  StoredMemoryEntry,
  TopicMeta,
  TopicOverview,
  WriteMemoryInput,
  WriteMemoryResult,
} from "../memory-store";
import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import {
  isMemorySection,
  MEMORY_SECTIONS,
  MemoryDocument,
} from "../memory-document";
import { nodeMemoryFs, updateMemoryFile } from "../memory-file";
import { MemoryStore } from "../memory-store";

export type { MemoryEntry } from "../memory";
export type { MemorySection } from "../memory-document";
export { MEMORY_FILE, MEMORY_SECTIONS } from "../memory-document";

export interface MemoryApi {
  /** Synchronously lists hot entries in MEMORY.md. */
  list: (section?: MemorySection) => MemoryEntry[];
  /** Synchronously looks up one hot entry in MEMORY.md by id. */
  get: (id: string) => MemoryEntry | undefined;
  /** Appends one hot entry to MEMORY.md. */
  add: (section: MemorySection, text: string) => Promise<string>;
  /** Removes one hot entry from MEMORY.md by id. */
  remove: (id: string) => Promise<boolean>;
  /** Lists all topic files under `memory/topics/`. */
  listTopics: () => Promise<TopicOverview[]>;
  /** Reads a topic file's frontmatter and entries. */
  readTopic: (
    slug: string,
  ) => Promise<
    { meta: TopicMeta; file: string; entries: StoredMemoryEntry[] } | undefined
  >;
  /** Searches across hot, topic, journal, and optionally archived notes. */
  search: (
    query: string,
    options?: { includeArchived?: boolean; limit?: number },
  ) => Promise<MemorySearchHit[]>;
  /** Looks up an entry by id across all tiers including archive. */
  getAny: (id: string) => Promise<StoredMemoryEntry | undefined>;
  /** Layered write supporting core, topic, journal, and atomic supersedes. */
  write: (input: WriteMemoryInput) => Promise<WriteMemoryResult>;
  /** Soft-deletes an entry into `memory/_archive/`. */
  archive: (
    id: string,
    reason?: string,
  ) => Promise<StoredMemoryEntry | undefined>;
  /** Restores a soft-deleted entry from `memory/_archive/`. */
  restore: (id: string) => Promise<StoredMemoryEntry | undefined>;
}

/** FNV-1a, 4 hex chars: matches the harness so ids agree across both. */
function shortHash(value: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0").slice(0, 4);
}

/**
 * Path-derived label. `{project}/.eta/MEMORY.md` is named after `{project}`
 * (e.g. `eta~dcdc`); any other file after its parent directory.
 */
export function memoryFileLabel(path: string): string {
  const dir = dirname(path);
  const owner = basename(dir) === ".eta" ? dirname(dir) : dir;
  const name = basename(owner).replace(/[^\w.-]/g, "_") || "root";
  return `${name}~${shortHash(owner)}`;
}

function checkSection(section: unknown): MemorySection {
  if (!isMemorySection(section))
    throw new TypeError(
      `memory section must be one of ${MEMORY_SECTIONS.join(" / ")}, got ${String(section)}`,
    );
  return section;
}

function checkText(text: unknown): string {
  if (typeof text !== "string")
    throw new TypeError("memory text must be a string");
  const flat = text.replace(/\s*\n\s*/g, " ").trim();
  if (flat.length === 0) throw new TypeError("memory text must not be empty");
  return flat;
}

/**
 * Creates the realm API over one layer's MEMORY.md directory.
 * A missing file reads as empty.
 */
export function createMemoryModule(path: string): MemoryApi {
  const label = memoryFileLabel(path);
  const fs = nodeMemoryFs();
  const store = new MemoryStore({
    fs,
    mainPath: path,
    label,
    scope: "project",
  });

  const entry = (note: MemoryNote): MemoryEntry => ({
    id: `${label}#${note.num}`,
    num: note.num,
    file: path,
    section: note.section,
    text: note.text,
    ...(note.date === undefined ? {} : { date: note.date }),
    ...(note.author === undefined ? {} : { author: note.author }),
    ...(note.inCore === true ? { inCore: true } : {}),
  });

  const numberOf = (id: string): number | undefined => {
    const num = id.startsWith(`${label}#`) ? id.slice(label.length + 1) : "";
    return /^\d+$/.test(num) ? Number(num) : undefined;
  };

  function readNow(): MemoryEntry[] {
    try {
      return MemoryDocument.parse(readFileSync(path, "utf8"))
        .notes()
        .map(entry);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  return {
    list(section) {
      const wanted = section === undefined ? undefined : checkSection(section);
      return readNow().filter(
        (e) => wanted === undefined || e.section === wanted,
      );
    },
    get(id) {
      return readNow().find((e) => e.id === id);
    },
    async add(section, text) {
      const s = checkSection(section);
      const t = checkText(text);
      return updateMemoryFile(
        fs,
        path,
        (document) => entry(document.add(s, t)!).id,
      );
    },
    async remove(id) {
      const num = numberOf(id);
      if (num === undefined) return false;
      return updateMemoryFile(fs, path, (document) => document.remove(num));
    },
    listTopics: () => store.listTopics(),
    readTopic: (slug) => store.readTopic(slug),
    search: (query, options) => store.search(query, options),
    getAny: (id) => store.get(id),
    write: (input) => store.write(input),
    archive: (id, reason) =>
      store.archive(id, {
        ...(reason === undefined ? {} : { reason }),
        actor: "realm",
      }),
    restore: (id) => store.restore(id),
  };
}
