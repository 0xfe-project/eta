import type { Theme } from "../config/types";
import type { Styles } from "./styles";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { LOGO_LINES, logoLineColors } from "./logo";
import { LOGO_GAP, SPLASH_LOGO_ROWS, splashLogoFits } from "./splash-size";

export interface SplashText {
  version: string;
  details: readonly string[];
  compactDetail: string;
}

const LOGO_WIDTH = Math.max(...LOGO_LINES.map((line) => visibleWidth(line)));

function title(styles: Styles, version: string): string {
  return styles.bold(styles.brand(`eta ${version}`));
}

export function splashLogo(
  styles: Styles,
  theme: Theme,
  { version, details }: SplashText,
  width: number,
): string[] {
  const colors = logoLineColors(theme);
  const beside = [title(styles, version), ...details];
  const top = Math.floor((SPLASH_LOGO_ROWS - beside.length) / 2);
  return LOGO_LINES.map((line, index) => {
    const color = colors[index];
    const logo = color === undefined ? line : styles.fg(color)(line);
    const text = beside[index - top];
    return text === undefined
      ? logo
      : truncateToWidth(
          `${logo}${" ".repeat(LOGO_WIDTH - visibleWidth(line) + LOGO_GAP)}${text}`,
          width,
          "…",
        );
  });
}

export function splashLine(
  styles: Styles,
  version: string,
  detail: string,
  width: number,
): string {
  return truncateToWidth(`${title(styles, version)} · ${detail}`, width, "…");
}

export function splash(
  styles: Styles,
  theme: Theme,
  text: SplashText,
  { width, rows }: { width: number; rows: number },
): string[] {
  return splashLogoFits(width) && rows >= SPLASH_LOGO_ROWS
    ? splashLogo(styles, theme, text, width)
    : [splashLine(styles, text.version, text.compactDetail, width)];
}
