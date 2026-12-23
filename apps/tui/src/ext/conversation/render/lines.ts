import type { Paint } from "../../../ui/styles";
import {
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { expandTabs } from "./text";

export interface Lines {
  styled: string[];
  plain: string[];
}

export const NO_LINES: Lines = { styled: [], plain: [] };

export const MARK_WIDTH = 2;

/* eslint-disable no-control-regex */
const ESCAPES_AT_END =
  /(?:\u001B\[[\d;]*m|\u001B\]8;[^\u0007\u001B]*(?:\u0007|\u001B\\))*$/;
const SGR = /\u001B\[([\d;]*)m/g;
/* eslint-enable no-control-regex */

const CLOSERS = new Map<number, number>([
  [1, 22],
  [2, 22],
  [3, 23],
  [4, 24],
  [7, 27],
  [9, 29],
]);

function closerOf(code: number): number | undefined {
  if ((code >= 30 && code <= 38) || (code >= 90 && code <= 97)) return 39;
  if ((code >= 40 && code <= 48) || (code >= 100 && code <= 107)) return 49;
  return CLOSERS.get(code);
}

export function closeOpenStyles(line: string): string {
  const open = new Set<number>();
  for (const [, parameters = ""] of line.matchAll(SGR)) {
    const codes = parameters.split(";").map(Number);
    for (let i = 0; i < codes.length; i += 1) {
      const code = codes[i] ?? 0;
      const closer = closerOf(code);
      if (code === 0) open.clear();
      else if (closer === undefined) open.delete(code);
      else open.add(closer);
      if (code === 38 || code === 48) i += codes[i + 1] === 2 ? 4 : 2;
    }
  }
  return line + [...open].map((code) => `\u001B[${code}m`).join("");
}

export function trimEndStyled(line: string): string {
  let rest = line;
  for (;;) {
    const closing = ESCAPES_AT_END.exec(rest)?.[0] ?? "";
    const body = rest.slice(0, rest.length - closing.length);
    const trimmed = body.trimEnd();
    if (trimmed === body) return rest;
    rest = trimmed + closing;
  }
}

function fitted(line: string, width: number): string[] {
  if (visibleWidth(line) <= width) return [line];
  return wrapTextWithAnsi(line, width).map((part) =>
    visibleWidth(part) <= width ? part : truncateToWidth(part, width, "…"),
  );
}

export function linesOf(styled: readonly string[], width: number): Lines {
  const lines = styled
    .flatMap((line) => fitted(line, Math.max(1, width)))
    .map((line) => closeOpenStyles(trimEndStyled(line)));
  const plain = lines.map((line) => stripTerminalSequences(line).trimEnd());
  return {
    styled: lines.map((line, i) => (plain[i] === "" ? "" : line)),
    plain,
  };
}

const asIs: Paint = (text) => text;

export function wrapped(
  text: string,
  width: number,
  paint: Paint = asIs,
): Lines {
  if (text === "") return NO_LINES;
  const rows = wrapTextWithAnsi(expandTabs(text), Math.max(1, width));
  return linesOf(rows.map(paint), width);
}

function inner(width: number): number {
  return width > MARK_WIDTH ? width - MARK_WIDTH : width;
}

export function indented(
  width: number,
  content: (width: number) => Lines,
): Lines {
  const lines = content(inner(width));
  if (width <= MARK_WIDTH) return lines;
  return marked(" ".repeat(MARK_WIDTH), "", lines);
}

export function prefixed(
  mark: string,
  width: number,
  content: (width: number) => Lines,
): Lines {
  const lines = content(inner(width));
  if (width <= MARK_WIDTH) return lines;
  const plain = stripTerminalSequences(mark);
  const gap = " ".repeat(MARK_WIDTH - visibleWidth(plain));
  if (lines.plain.length === 0)
    return { styled: [mark], plain: [plain.trimEnd()] };
  const rest = marked(" ".repeat(MARK_WIDTH), "", slice(lines, 1));
  const first = slice(lines, 0, 1);
  const head =
    first.plain[0] === ""
      ? { styled: [mark], plain: [plain.trimEnd()] }
      : marked(mark + gap, plain + gap, first);
  return concat(head, rest);
}

function marked(start: string, plainStart: string, lines: Lines): Lines {
  const pad = plainStart === "" ? start : plainStart;
  return {
    styled: lines.styled.map((line, i) =>
      lines.plain[i] === "" ? "" : start + line,
    ),
    plain: lines.plain.map((line) => (line === "" ? "" : pad + line)),
  };
}

export function concat(...parts: Lines[]): Lines {
  return {
    styled: parts.flatMap((part) => part.styled),
    plain: parts.flatMap((part) => part.plain),
  };
}

export function slice(lines: Lines, start: number, end?: number): Lines {
  return {
    styled: lines.styled.slice(start, end),
    plain: lines.plain.slice(start, end),
  };
}

export function trimBlank(lines: Lines): Lines {
  let start = 0;
  let end = lines.plain.length;
  while (start < end && lines.plain[start] === "") start++;
  while (end > start && lines.plain[end - 1] === "") end--;
  return slice(lines, start, end);
}
