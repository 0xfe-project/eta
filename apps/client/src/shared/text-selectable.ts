import type { TextStyle } from "nsh";
import { context } from "nsh";

/**
 * Inherited text-selection policy for `NextText` and `Label` / `Caption`.
 *
 * `undefined` defaults to `true` (read-only content text is selectable with native
 * right-click Copy/Share actions). Interactive chrome scopes provide `false` so
 * buttons, tabs, nav items, menu rows, and draggable controls stay non-selectable
 * unless a descendant explicitly opts back in with `selectable={true}`.
 */
export const TextSelectable = context<boolean | undefined>(undefined);

export interface TextSelectableProbeEntry {
  key: symbol;
  testID?: string;
  text: string;
  selectable: boolean;
  userSelect: "text" | "none";
}

export interface TextSelectableProbeHandle {
  upsert: (entry: TextSelectableProbeEntry) => void;
  remove: (key: symbol) => void;
}

/** Optional test-only probe context observed by `nsh/test` policy tests. */
export const TextSelectableProbe = context<
  TextSelectableProbeHandle | undefined
>(undefined);

/** Resolves the effective `userSelect` style value for a text primitive. */
export function resolveTextUserSelect(
  selectable: boolean | undefined,
  inherited: boolean | undefined,
  styleUserSelect?: TextStyle["userSelect"],
): "text" | "none" {
  if (selectable !== undefined) return selectable ? "text" : "none";
  if (styleUserSelect === "text" || styleUserSelect === "none") {
    return styleUserSelect;
  }
  return (inherited ?? true) ? "text" : "none";
}
