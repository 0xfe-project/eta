/**
 * What the search page's box asks for, read from what was typed: nothing yet, a name, a path to
 * walk folder by folder, a new folder on such a path, a repository to clone, or another machine.
 */
import type { PathFlavor } from "./types";
import { isGitRemote } from "./github";
import { isOpenablePath } from "./openable";

export type QueryMode =
  | { kind: "start" }
  | { kind: "name"; words: string }
  /**
   * `folder` is what to list, as typed up to its last separator; `part` filters its folders.
   * `make` is set when `new` and a space come first: `part` names a folder to make in `folder`.
   */
  | { kind: "path"; folder: string; part: string; make?: true }
  | { kind: "github"; words: string }
  | { kind: "machine"; words: string };

export function queryMode(query: string, flavor: PathFlavor): QueryMode {
  const typed = query.trim();
  if (typed === "") return { kind: "start" };
  if (typed.startsWith("@"))
    return { kind: "machine", words: typed.slice(1).trim() };
  if (/^gh\s/i.test(query.trimStart()))
    return { kind: "github", words: typed.slice(2).trim() };
  if (/^new\s/i.test(query.trimStart())) {
    // What follows is the new folder's path; a bare name is one in the home.
    const rest = typed.slice(3).trim();
    return {
      ...walked(
        isOpenablePath(rest, flavor) ? rest : `${walkInto("~", flavor)}${rest}`,
        flavor,
      ),
      make: true,
    };
  }
  if (isOpenablePath(typed, flavor)) return walked(typed, flavor);
  if (isGitRemote(typed)) return { kind: "github", words: typed };
  return { kind: "name", words: typed };
}

/** A typed path as the folder to list and what filters its folders. */
function walked(
  typed: string,
  flavor: PathFlavor,
): Extract<QueryMode, { kind: "path" }> {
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
