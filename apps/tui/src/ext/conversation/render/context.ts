import type { Locale, Theme } from "../../../config/types";
import type { Translate } from "../../../i18n/messages";
import type { Styles } from "../../../ui/styles";
import type { RenderOptions } from "../contract";
import type { Lines } from "./lines";
import type { RenderMessageKey } from "./messages";
import { translatorFor } from "../../../i18n/messages";
import { createStyles } from "../../../ui/styles";
import { renderMessages } from "./messages";

export interface DrawContext {
  width: number;
  previewLines: number;
  expanded: boolean;
  theme: Theme;
  styles: Styles;
  locale: Locale;
  t: Translate<RenderMessageKey>;
}

export interface DrawnItem {
  lines: Lines;
  source: string;
  foldable: boolean;
}

const stylesByTheme = new WeakMap<Theme, Styles>();

function stylesFor(theme: Theme): Styles {
  let styles = stylesByTheme.get(theme);
  if (styles === undefined) {
    styles = createStyles(() => theme);
    stylesByTheme.set(theme, styles);
  }
  return styles;
}

export function contextFor(options: RenderOptions): DrawContext {
  return {
    width: options.width,
    previewLines: options.previewLines,
    expanded: options.expanded,
    theme: options.theme,
    styles: stylesFor(options.theme),
    locale: options.locale,
    t: translatorFor(renderMessages, options.locale),
  };
}
