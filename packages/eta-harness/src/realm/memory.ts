/**
 * `eta:{layer}:memory`: structured access to one layer's MEMORY.md.
 *
 * The file is the storage and a human may edit it at any time, so nothing is
 * cached: every read reads it, and every write re-reads it first, so a hand
 * edit is neither missed nor overwritten. The format, and what happens to
 * hand-written lines and sections, is `../memory-document.ts`, shared with the
 * end-of-run extraction; writes go through the same `updateMemoryFile`.
 */

import type { ErrnoException } from "node:fs";
import type { MemoryEntry } from "../memory";
import type { MemoryNote, MemorySection } from "../memory-document";
import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import {
  isMemorySection,
  MEMORY_SECTIONS,
  MemoryDocument,
} from "../memory-document";
import { nodeMemoryFs, updateMemoryFile } from "../memory-file";

export type { MemoryEntry } from "../memory";
export type { MemorySection } from "../memory-document";
export { MEMORY_FILE, MEMORY_SECTIONS } from "../memory-document";

export interface MemoryApi {
  list: (section?: MemorySection) => MemoryEntry[];
  get: (id: string) => MemoryEntry | undefined;
  add: (section: MemorySection, text: string) => Promise<string>;
  remove: (id: string) => Promise<boolean>;
}

/** FNV-1a, 4 hex chars: same as the harness so ids agree across both. */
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
 * (matching the harness, e.g. `eta~dcdc`); any other file after its directory
 * (`~/.eta/sessions/{id}` → `{id}~…`, `~/.eta/global` → `global~…`).
 */
export function memoryFileLabel(path: string): string {
  const dir = dirname(path);
  const owner = basename(dir) === ".eta" ? dirname(dir) : dir;
  const name = basename(owner).replace(/[^\w.-]/g, "_") || "root";
  return `${name}~${shortHash(owner)}`;
}

/** A section name from realm code is untrusted input. */
function checkSection(section: unknown): MemorySection {
  if (!isMemorySection(section))
    throw new TypeError(
      `memory section must be one of ${MEMORY_SECTIONS.join(" / ")}, got ${String(section)}`,
    );
  return section;
}

/** One line per entry: newlines would split it into lines the parser reads differently. */
function checkText(text: unknown): string {
  if (typeof text !== "string")
    throw new TypeError("memory text must be a string");
  const flat = text.replace(/\s*\n\s*/g, " ").trim();
  if (flat.length === 0) throw new TypeError("memory text must not be empty");
  return flat;
}

/**
 * The API over one MEMORY.md. A missing file reads as `[]`.
 *
 * `list`/`get` are synchronous (that is the module's API), so they read with
 * `readFileSync`. Writes go through `updateMemoryFile`.
 */
export function createMemoryModule(path: string): MemoryApi {
  const label = memoryFileLabel(path);
  const fs = nodeMemoryFs();
  const entry = (note: MemoryNote): MemoryEntry => ({
    id: `${label}#${note.num}`,
    num: note.num,
    file: path,
    section: note.section,
    text: note.text,
  });
  /** The number an id of this file names; undefined for another file's id. */
  const numberOf = (id: string): number | undefined => {
    const num = id.startsWith(`${label}#`) ? id.slice(label.length + 1) : "";
    return /^\d+$/.test(num) ? Number(num) : undefined;
  };

  /** Synchronous because `list`/`get` are; a missing file is just empty. */
  function readNow(): MemoryEntry[] {
    try {
      return MemoryDocument.parse(readFileSync(path, "utf8"))
        .notes()
        .map(entry);
    } catch (error) {
      if ((error as ErrnoException).code === "ENOENT") return [];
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
  };
}
