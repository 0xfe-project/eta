import { platform } from "nsh";
import { Fonts } from "nsh-fonts";

/** A font family on this machine, as the browser's Local Font Access reports it. */
export interface LocalFont {
  family: string;
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    "then" in value &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/**
 * The browser's Local Font Access, where it exists (Chromium browsers; the
 * native webviews, Firefox and Safari don't have it), else undefined. Listing
 * this machine's fonts has to happen where they are, so the browser is the
 * only one to ask, never the host: on a remote page the two are not the same
 * machine. In a browser the global object is its window, so the API hangs off
 * `globalThis` there, and is nowhere on the native engines.
 */
export function localFontAccess(): (() => Promise<LocalFont[]>) | undefined {
  const browser = globalThis as {
    queryLocalFonts?: () => Promise<LocalFont[]>;
  };
  const query = browser.queryLocalFonts;
  return typeof query === "function" ? query.bind(globalThis) : undefined;
}

/** Normalizes font family names: trims whitespace, drops blanks, deduplicates, and sorts. */
export function normalizeFontFamilies(names: readonly string[]): string[] {
  const cleaned = names
    .filter((name): name is string => typeof name === "string")
    .map((name) => name.trim())
    .filter(Boolean);
  return [...new Set(cleaned)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The families a Local Font Access answer holds: one of each, by name. */
export function localFontFamilies(fonts: LocalFont[]): string[] {
  return normalizeFontFamilies(fonts.map((font) => font.family));
}

/** Filters font family names by a case-insensitive substring query. */
export function filterFontFamilies(
  families: readonly string[],
  query: string,
): string[] {
  const needle = query.trim().toLowerCase();
  return needle
    ? families.filter((family) => family.toLowerCase().includes(needle))
    : [...families];
}

/**
 * Reports whether `nsh-fonts` supports system font enumeration on this platform.
 * Returns a boolean synchronously in production (and for literal module mocks),
 * or a promise when `nsh/test` mocks `Fonts.available` with a function.
 */
export function checkNativeFontsAvailable(): boolean | Promise<boolean> {
  if (platform.os === "web") return false;
  try {
    const result = Fonts.available() as boolean | PromiseLike<boolean>;
    if (isPromiseLike(result)) {
      return Promise.resolve(result).then(
        (value) => Boolean(value),
        () => false,
      );
    }
    return Boolean(result);
  } catch {
    return false;
  }
}

/**
 * Enumerates installed system font family names from `nsh-fonts`.
 * Returns `[]` on web/wasm; throws if the underlying native query fails.
 */
async function listNativeFontFamilies(): Promise<string[]> {
  if (platform.os === "web") return [];
  const raw = (await Fonts.families()) as unknown;
  return Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === "string")
    : [];
}

/**
 * Enumerates system font families using native `nsh-fonts` when available,
 * falling back to the browser's Local Font Access API when provided.
 * Throws if no families can be listed.
 */
export async function enumerateSystemFontFamilies(options: {
  nativeAvailable: boolean;
  queryLocalFonts?: () => Promise<LocalFont[]>;
}): Promise<string[]> {
  let found: string[] = [];
  if (options.nativeAvailable) {
    try {
      found = normalizeFontFamilies(await listNativeFontFamilies());
    } catch {
      found = [];
    }
  }
  if (!found.length && options.queryLocalFonts) {
    found = localFontFamilies(await options.queryLocalFonts());
  }
  if (!found.length) throw new Error("no families listed");
  return found;
}
