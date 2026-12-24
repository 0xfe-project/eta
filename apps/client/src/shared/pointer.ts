import { platform } from "nsh";

interface MediaQueryHost {
  matchMedia?: (query: string) => { matches: boolean };
}

interface PointerPlatform {
  readonly os: string;
  readonly desktop: boolean;
}

/** Whether a browser's primary pointer matches `query`, else `fallback`. */
function pointerMatches(
  query: string,
  fallback: boolean,
  current: PointerPlatform = platform,
  media: MediaQueryHost = globalThis as MediaQueryHost,
) {
  if (current.os !== "web") return fallback;
  const match = media.matchMedia?.(query);
  return match ? match.matches : fallback;
}

/**
 * Whether typing uses a touch / mobile soft-keyboard IME (native iOS/iPadOS,
 * Android, HarmonyOS where `!platform.desktop`, or coarse-pointer web).
 * Evaluated on call so platform/media overrides apply at editor/view creation.
 */
export function isTouchIme(
  current: PointerPlatform = platform,
  media: MediaQueryHost = globalThis as MediaQueryHost,
): boolean {
  return pointerMatches("(pointer: coarse)", !current.desktop, current, media);
}

/**
 * A finger is the pointer: menu rows and tap areas grow to the touch size,
 * whatever the layout (it does not change how a menu shows).
 */
export const touchScreen = isTouchIme();

/**
 * The pointer can rest over a view, so hover feedback means something there;
 * a touch would leave it behind. NSH reports no pointer capability, so a
 * native app counts its desktops (a mouse), a browser asks its media query.
 */
export const canHover = pointerMatches("(hover: hover)", platform.desktop);
