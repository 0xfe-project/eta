/**
 * A directly openable path, or the best directory completions from recent places and the machine.
 *
 * Adapted from Paseo (`packages/app/src/utils/working-directory-suggestions.ts` and
 * `buildProjectPickerOptions`, commit `b24eab7`, Apache License 2.0; see `./LICENSE`).
 */
import type { PathFlavor, PlaceRef } from "./types";
import { scorePathMatch } from "./match";
import { isOpenablePath } from "./openable";

/** Never a native absolute path. Only the unambiguous equivalent of the typed row can inherit it. */
export const TYPED_PATH_KEY = "typed-path";

interface ListedSuggestion<T extends PlaceRef> {
  kind: "recent" | "found";
  place: T;
  alternateKey?: string;
}

export type Suggestion<T extends PlaceRef> =
  | { kind: "typed"; path: string }
  | ListedSuggestion<T>;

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
  home?: string | null | undefined;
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
  const exact: ListedSuggestion<T>[] = [];
  const foldedExact: ListedSuggestion<T>[] = [];
  const prefix: ListedSuggestion<T>[] = [];
  const foldedPrefix: ListedSuggestion<T>[] = [];
  const other: ListedSuggestion<T>[] = [];
  const add = (kind: "recent" | "found", place: T) => {
    if (seen.has(place.path)) return;
    let bucket = other;
    if (relative) {
      // The abbreviation `~/api` can hide the parent of a qualified query like `work/api`.
      const candidate = separators(
        parentLength ? place.path : place.display,
      ).replace(/\/+$/, "");
      // A UNC share is a root, not a child of a directory named after its server.
      if (
        listChildren &&
        input.flavor === "win32" &&
        /^\/\/[^/]+\/+[^/]+$/.test(candidate)
      )
        return;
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
      scorePathMatch(needle, separators(place.display)) === null
    )
      return;
    seen.add(place.path);
    bucket.push({ kind, place });
  };
  for (const place of input.recent) add("recent", place);
  if (query !== "") for (const place of input.found) add("found", place);
  if (relative) return exact.concat(foldedExact, prefix, foldedPrefix, other);
  if (!openable) return other;
  const normalize = (value: string) =>
    separators(value)
      .replace(/([^/])\/{2,}/g, "$1/")
      .replace(/\/+$/, "");
  const shorthand = normalize(query);
  const fromHome = shorthand === "~" || shorthand.startsWith("~/");
  const typed =
    fromHome && input.home
      ? normalize(input.home) + shorthand.slice(1)
      : shorthand;
  const folded = foldsCase(input.os, input.flavor)
    ? typed.toLowerCase()
    : undefined;
  let equivalent = -1;
  let ambiguous = false;
  for (let i = 0; i < other.length; i++) {
    const row = other[i]!;
    const spelling = normalize(
      fromHome && !input.home ? row.place.display : row.place.path,
    );
    if (spelling === typed) {
      equivalent = i;
      ambiguous = false;
      break;
    }
    if (folded !== undefined && spelling.toLowerCase() === folded) {
      ambiguous = equivalent !== -1;
      equivalent = i;
    }
  }
  // Never give two native paths the same row key, even on a normally case-insensitive machine.
  // If there is no clear equivalent, let the machine resolve the explicit spelling on Enter.
  if (equivalent === -1 || ambiguous)
    return [{ kind: "typed", path: query }, ...other];
  const match = other[equivalent]!;
  match.alternateKey = TYPED_PATH_KEY;
  // It replaces the typed row at the top without changing the order of any other results.
  if (equivalent > 0) {
    other.copyWithin(1, 0, equivalent);
    other[0] = match;
  }
  return other;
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
