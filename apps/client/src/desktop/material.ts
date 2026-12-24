import type { ViewStyle } from "nsh";
import type { light } from "../shared/theme";
import { platform, signal, Storage } from "nsh";
import { isAvailable } from "nsh/desktop";
import { palette } from "../shared/theme";
import { border, shadow } from "../shared/tokens";

export const desktopWindow =
  isAvailable && ["macos", "windows", "linux"].includes(platform.os);

// Window attributes must be set before the first frame. A solid fill lets the
// user turn off transparency without recreating the window or its workspace.
export function windowMaterial(os: string) {
  return {
    transparent: os === "linux",
    backdrop:
      os === "windows" ? "popover" : os === "macos" ? "sidebar" : "none",
  } as const;
}

const key = "eta.appearance.windowTransparency";
export const transparentNavigation = signal(
  desktopWindow && platform.os !== "linux",
);
let changed = false;

export function loadWindowMaterial() {
  void Storage.getItem(key)
    .then((value) => {
      if (!changed && (value === "true" || value === "false")) {
        transparentNavigation.set(value === "true");
      }
    })
    .catch(() => {});
}

export function setWindowTransparency(enabled: boolean) {
  changed = true;
  transparentNavigation.set(enabled);
  void Storage.setItem(key, String(enabled)).catch(() => {});
}

function tint(color: string, alpha: string) {
  return /^#[\da-f]{6}$/i.test(color) ? `${color}${alpha}` : color;
}

// AppKit keeps text legible on the sidebar material with vibrant label colors.
// Eta's text has fixed colors, so on macOS a half fill does that instead: muted
// text stays above 4.5:1 with pure white or pure black behind the window.
const fillAlpha =
  platform.os === "macos" ? "80" : platform.os === "linux" ? "e6" : "d6";

export function navigationFill(color: string) {
  return transparentNavigation() ? tint(color, fillAlpha) : color;
}

const etaMuted = [palette("light").muted, palette("dark").muted];

/** The palette on the window material, where faint text needs the contrast of muted text. Several
 * themes' muted text falls below 4.5:1 there, so a theme's `mutedInk` takes its place. */
export function materialPalette(c: typeof light): typeof light {
  if (!transparentNavigation()) return c;
  const muted = etaMuted.includes(c.muted) ? c.muted : c.mutedInk;
  return { ...c, muted, faint: muted };
}

/** A denser tint than the sidebar keeps text legible over other content. */
export function floatingMaterial(surface: string, ink: string): ViewStyle {
  if (!desktopWindow || !transparentNavigation()) return {};
  return {
    backgroundColor: tint(surface, "f2"),
    borderWidth: border.hair,
    borderColor: tint(ink, "22"),
    backdropFilter: platform.os === "linux" ? undefined : "blur(12px)",
    boxShadow: [shadow.float],
  };
}
