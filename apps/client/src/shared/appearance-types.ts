import type { Layout } from "./theme";

export type Theme = "system" | "light" | "dark";

export type ChatWidth = "extra-narrow" | "compact" | "standard" | "wide";

/**
 * Shared pixel max-width for chat message stream and composer columns.
 * Returns `undefined` for `"wide"` (full width).
 */
export function chatMaxWidth(
  width: ChatWidth,
  options?: { narrow?: boolean },
): number | undefined {
  switch (width) {
    case "extra-narrow":
      return 600;
    case "compact":
      return 640;
    case "standard":
      return options?.narrow ? 720 : 1040;
    case "wide":
      return undefined;
  }
}

export type UiVersion = "next" | "legacy";

export type IconVariant = "colorful" | "duotone" | "mono";

/**
 * Next UI is desktop-only: active ONLY when the viewport layout is `"desktop"`,
 * the platform OS is neither `"ios"` nor `"android"`, and the user selected `"next"`.
 * Phone and tablet unconditionally render legacy `Workspace`.
 */
export function isNextUiActive(params: {
  layout: Layout;
  os: string;
  uiVersion: UiVersion;
}): boolean {
  return (
    params.layout === "desktop" &&
    params.os !== "ios" &&
    params.os !== "android" &&
    params.uiVersion === "next"
  );
}
