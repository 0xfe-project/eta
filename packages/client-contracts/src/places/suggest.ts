/**
 * A directly openable path, or the best directory completions from recent places and the machine.
 *
 * Adapted from Paseo (`packages/app/src/utils/working-directory-suggestions.ts` and
 * `buildProjectPickerOptions`, commit `b24eab7`, Apache License 2.0; see `./LICENSE`).
 */
import type { PathFlavor, PlaceRef } from "./types";
import { scorePathMatch } from "./match";
import { isOpenablePath } from "./openable";

export type Suggestion<T extends PlaceRef> =
  | { kind: "typed"; path: string }
  | { kind: "recent"; place: T }
  | { kind: "found"; place: T };

/** Rank a relative query against the last path segments, not a substring of an ancestor's name. */
function completion(
  path: string,
  query: string,
  parentLength: number,
): "exact" | "prefix" | undefined {
  const start = path.lastIndexOf("/") + 1 - parentLength;
  if (
    start < 0 ||
    (start > 0 && path[start - 1] !== "/") ||
    !path.startsWith(query, start)
  )
    return undefined;
  return start + query.length === path.length ? "exact" : "prefix";
}

/**
 * Whether a machine's filesystem treats `/Home` and `/home` as one: Windows and macOS by default,
 * not Linux and the other Unixes. `os` is the machine's `process.platform`.
 */
export function foldsCase(
  os: string | null | undefined,
  flavor: PathFlavor,
): boolean {
  return flavor === "win32" || os === "win32" || os === "darwin";
}

export function buildSuggestions<T extends PlaceRef>(input: {
  query: string;
  flavor: PathFlavor;
  /** The machine's `process.platform`: whether a typed path equals a listed one ignoring case. */
  os?: string | null | undefined;
  recent: readonly T[];
  found: readonly T[];
}): Suggestion<T>[] {
  const query = input.query.trim();
  const separators = (value: string) =>
    input.flavor === "win32" ? value.replace(/\\/g, "/") : value;
  const openable = isOpenablePath(query, input.flavor);
  const relative = !openable && query !== "";
  const needle = relative
    ? separators(query).replace(/\/+/g, "/")
    : separators(query);
  const lower = needle.toLowerCase();
  const parentLength = needle.lastIndexOf("/") + 1;
  const lowerParentLength = lower.lastIndexOf("/") + 1;
  const listChildren = relative && needle.endsWith("/");
  const seen = new Set<string>();
  // Stable within each tier: keep recency and the machine's existing order without sorting.
  const exact: Suggestion<T>[] = [];
  const foldedExact: Suggestion<T>[] = [];
  const prefix: Suggestion<T>[] = [];
  const foldedPrefix: Suggestion<T>[] = [];
  const other: Suggestion<T>[] = [];
  const add = (kind: "recent" | "found", place: T) => {
    if (seen.has(place.path)) return;
    // A listing is about the actual parent, even when the display abbreviates it with `~`.
    const display = separators(listChildren ? place.path : place.display);
    let bucket = other;
    if (relative) {
      const candidate = display.replace(/\/+$/, "");
      const match = completion(candidate, needle, parentLength);
      if (match === "exact") bucket = exact;
      else if (match === "prefix") bucket = prefix;
      else {
        const text = candidate.toLowerCase();
        const folded = completion(text, lower, lowerParentLength);
        if (folded === "exact") bucket = foldedExact;
        else if (folded === "prefix") bucket = foldedPrefix;
        // Neither fuzzy recents nor machine fallback hits belong in a child listing.
        else if (listChildren) return;
      }
    }
    // Match what a person sees (`~/…`), not the home's own name.
    if (
      bucket === other &&
      kind === "recent" &&
      needle !== "" &&
      needle !== "~" &&
      needle !== "~/" &&
      scorePathMatch(needle, display) === null
    )
      return;
    seen.add(place.path);
    bucket.push({ kind, place });
  };
  for (const place of input.recent) add("recent", place);
  if (query !== "") for (const place of input.found) add("found", place);
  if (relative) return exact.concat(foldedExact, prefix, foldedPrefix, other);
  if (!openable) return other;
  // The same place, by the machine's rules: on Linux `/home` is not `/Home`, and a typed `/home`
  // must stay openable even when only `/Home` was found.
  const fold = foldsCase(input.os, input.flavor);
  const same = (value: string): string => {
    const text = separators(value.trim()).replace(/\/+$/, "");
    return fold ? text.toLowerCase() : text;
  };
  const typed = same(query);
  const listed = other.some(
    (entry) =>
      entry.kind !== "typed" &&
      (same(entry.place.display) === typed || same(entry.place.path) === typed),
  );
  return listed ? other : [{ kind: "typed", path: query }, ...other];
}

/**
 * The directories the recent places are in, each once, most recent first: where a clone or a new
 * directory is likely to go, as Paseo offers the parents of its projects.
 */
export function parentsOf(
  places: readonly { parent: PlaceRef | null }[],
): PlaceRef[] {
  const seen = new Set<string>();
  const out: PlaceRef[] = [];
  for (const { parent } of places) {
    if (parent === null || seen.has(parent.path)) continue;
    seen.add(parent.path);
    out.push(parent);
  }
  return out;
}
