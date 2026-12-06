import { platform } from "nsh";
import { Fonts } from "nsh-fonts";

/**
 * Native system font enumeration via `nsh-fonts`.
 * HarmonyOS packaging replaces this file: that target has no `nsh-fonts` build.
 */

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    "then" in value &&
    typeof (value as { then?: unknown }).then === "function"
  );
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
export async function listNativeFontFamilies(): Promise<string[]> {
  if (platform.os === "web") return [];
  const raw = (await Fonts.families()) as unknown;
  return Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === "string")
    : [];
}
