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

export type UiVersion = "colorful" | "minimalist";

export type IconVariant = "colorful" | "duotone" | "mono";

/**
 * Colorful is available across desktop, web, tablet, and phone viewports
 * whenever the user selects `"colorful"`.
 */
export function isColorfulUiActive(params: {
  layout: Layout;
  os: string;
  uiVersion: UiVersion;
}): boolean {
  return params.uiVersion === "colorful";
}
