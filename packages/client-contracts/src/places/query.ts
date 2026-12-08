/**
 * What the search page's box asks for, read from what was typed: nothing yet, a name, a path to
 * walk folder by folder, a repository to clone, or another machine.
 */
import type { PathFlavor } from "./types";
import { isGitRemote } from "./github";
import { isOpenablePath } from "./openable";

export type QueryMode =
  | { kind: "start" }
  /**
   * `create` is set when the text starts with `new` and a space: what follows it, the name or
   * path of a folder to make. The whole text is still searched as a name.
   */
  | { kind: "name"; words: string; create?: string }
  /** `folder` is what to list, as typed up to its last separator; `part` filters its folders. */
  | { kind: "path"; folder: string; part: string }
  | { kind: "github"; words: string }
  | { kind: "machine"; words: string };

export function queryMode(query: string, flavor: PathFlavor): QueryMode {
  const typed = query.trim();
  if (typed === "") return { kind: "start" };
  if (typed.startsWith("@"))
    return { kind: "machine", words: typed.slice(1).trim() };
  if (/^gh\s/i.test(query.trimStart()))
    return { kind: "github", words: typed.slice(2).trim() };
  if (isOpenablePath(typed, flavor)) {
    if (typed === "~") return { kind: "path", folder: "~", part: "" };
    const separators = flavor === "win32" ? /[\\/]/ : /\//;
    let cut = typed.length - 1;
    while (cut >= 0 && !separators.test(typed[cut]!)) cut -= 1;
    return {
      kind: "path",
      folder: typed.slice(0, cut + 1),
      part: typed.slice(cut + 1),
    };
  }
  if (isGitRemote(typed)) return { kind: "github", words: typed };
  if (/^new\s/i.test(query.trimStart()))
    return { kind: "name", words: typed, create: typed.slice(3).trim() };
  return { kind: "name", words: typed };
}

/** A folder written so the box walks into it: its display with one separator at the end. */
export function walkInto(display: string, flavor: PathFlavor): string {
  const separator = flavor === "win32" ? "\\" : "/";
  return /[\\/]$/.test(display) ? display : `${display}${separator}`;
}

/** The folder a walk is in, one level up, written the same way; null at a root or `~`'s top. */
export function walkUp(folder: string, flavor: PathFlavor): string | null {
  const trimmed = folder.replace(/[\\/]+$/, "");
  const separators = flavor === "win32" ? /[\\/]/ : /\//;
  let cut = trimmed.length - 1;
  while (cut >= 0 && !separators.test(trimmed[cut]!)) cut -= 1;
  if (cut < 0) return null;
  return trimmed.slice(0, cut + 1);
}
