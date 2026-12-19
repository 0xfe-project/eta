import { platform } from "nsh";

interface MediaQueryHost {
  matchMedia?: (query: string) => { matches: boolean };
}

/** Whether a browser's primary pointer matches `query`, else `fallback`. */
function pointerMatches(query: string, fallback: boolean) {
  if (platform.os !== "web") return fallback;
  const match = (globalThis as MediaQueryHost).matchMedia?.(query);
  return match ? match.matches : fallback;
}

/**
 * A finger is the pointer: menu rows and tap areas grow to the touch size,
 * whatever the layout (it does not change how a menu shows).
 */
export const touchScreen = pointerMatches(
  "(pointer: coarse)",
  !platform.desktop,
);

/**
 * The pointer can rest over a view, so hover feedback means something there;
 * a touch would leave it behind. NSH reports no pointer capability, so a
 * native app counts its desktops (a mouse), a browser asks its media query.
 */
export const canHover = pointerMatches("(hover: hover)", platform.desktop);
