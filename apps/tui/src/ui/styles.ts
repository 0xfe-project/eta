import type {
  EditorTheme,
  MarkdownTheme,
  SelectListTheme,
  TerminalColorMode,
} from "@earendil-works/pi-tui";
import type { Theme, ThemeToken } from "../config/types";
import process from "node:process";
import {
  backgroundAnsi,
  foregroundAnsi,
  getTerminalColorMode,
  parseColor,
} from "@earendil-works/pi-tui";
import { highlightLines } from "./highlight";

export type Paint = (text: string) => string;

type ColourToken = Exclude<ThemeToken, "selection" | "brandDim">;

export interface Styles extends Record<ColourToken, Paint> {
  selection: Paint;
  fg: (colour: string) => Paint;
  bold: Paint;
  dim: Paint;
  italic: Paint;
  underline: Paint;
  inverse: Paint;
  markdown: MarkdownTheme;
  editor: EditorTheme;
  selectList: SelectListTheme;
}

const ANSI_NAMES = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
];
const NAMED = new Map<string, number>([
  ...ANSI_NAMES.map((name, index): [string, number] => [name, 30 + index]),
  ...ANSI_NAMES.map((name, index): [string, number] => [
    `${name}Bright`,
    90 + index,
  ]),
  ["gray", 90],
  ["grey", 90],
]);
const BACKGROUND_OFFSET = 10;
const DEFAULT_FOREGROUND = "\u001B[39m";
const DEFAULT_BACKGROUND = "\u001B[49m";

const sgr = (code: number) => `\u001B[${code}m`;

function wrap(open: string, close: string, text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line === ""
        ? ""
        : `${open}${line.replaceAll(close, close + open)}${close}`,
    )
    .join("\n");
}

const attribute =
  (on: number, off: number): Paint =>
  (text) =>
    wrap(sgr(on), sgr(off), text);

function foreground(colour: string, mode: () => TerminalColorMode): string {
  const named = NAMED.get(colour);
  return named === undefined
    ? foregroundAnsi(parseColor(colour), mode())
    : sgr(named);
}

function background(colour: string, mode: () => TerminalColorMode): string {
  const named = NAMED.get(colour);
  return named === undefined
    ? backgroundAnsi(parseColor(colour), mode())
    : sgr(named + BACKGROUND_OFFSET);
}

export function createStyles(
  getTheme: () => Theme,
  env: NodeJS.ProcessEnv = process.env,
): Styles {
  const colourless = () => env.NO_COLOR !== undefined && env.NO_COLOR !== "";
  const plainOr = (
    colour: string,
    text: string,
    open: (colour: string, mode: () => TerminalColorMode) => string,
    close: string,
  ) =>
    colourless() || colour === "default"
      ? text
      : wrap(open(colour, getTerminalColorMode), close, text);
  const fg =
    (colour: string): Paint =>
    (text) =>
      plainOr(colour, text, foreground, DEFAULT_FOREGROUND);
  const token =
    (name: ColourToken): Paint =>
    (text) =>
      fg(getTheme()[name])(text);

  const paints = {
    text: token("text"),
    muted: token("muted"),
    accent: token("accent"),
    warning: token("warning"),
    error: token("error"),
    success: token("success"),
    border: token("border"),
    brand: token("brand"),
  };
  const { muted, accent, warning, error, success, border, text } = paints;
  const bold = attribute(1, 22);
  const italic = attribute(3, 23);
  const underline = attribute(4, 24);
  const selectList: SelectListTheme = {
    selectedPrefix: accent,
    selectedText: accent,
    description: muted,
    scrollInfo: muted,
    noMatch: muted,
  };
  const markdown: MarkdownTheme = {
    heading: accent,
    link: accent,
    linkUrl: muted,
    code: accent,
    codeBlock: text,
    codeBlockBorder: muted,
    quote: muted,
    quoteBorder: border,
    hr: border,
    listBullet: muted,
    bold,
    italic,
    strikethrough: attribute(9, 29),
    underline,
    highlightCode: (code, language) =>
      highlightLines(code, language, {
        keyword: accent,
        string: success,
        value: warning,
        comment: muted,
        addition: success,
        deletion: error,
        plain: text,
      }),
  };

  return {
    ...paints,
    selection: (value) =>
      plainOr(getTheme().selection, value, background, DEFAULT_BACKGROUND),
    fg,
    bold,
    dim: attribute(2, 22),
    italic,
    underline,
    inverse: attribute(7, 27),
    markdown,
    editor: { borderColor: border, selectList },
    selectList,
  };
}
