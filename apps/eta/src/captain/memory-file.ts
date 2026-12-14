/**
 * Captain's view of a MEMORY.md: the notes of the shared document
 * (`@eta/harness`'s `MemoryDocument`, which every memory writer uses), with an
 * id that follows from the path, the section and the text, so a note keeps its
 * id in Captain's archive however the file's numbers move.
 */
import type { MemoryDocument, MemoryNote, MemorySection } from "@eta/harness";
import { createHash } from "node:crypto";

export type { MemorySection } from "@eta/harness";

export interface FileEntry {
  id: string;
  text: string;
  section: MemorySection;
  path: string;
}

const hashText = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 12);

export function fileEntry(path: string, note: MemoryNote): FileEntry {
  return {
    id: `file:${hashText(`${path}\0${note.section}\0${note.text}`)}`,
    text: note.text,
    section: note.section,
    path,
  };
}

/** The notes of `document` as Captain lists them. */
export function fileEntries(
  path: string,
  document: MemoryDocument,
): FileEntry[] {
  return document.notes().map((note) => fileEntry(path, note));
}
