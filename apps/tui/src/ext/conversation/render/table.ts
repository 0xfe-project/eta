import type { DefaultTextStyle, MarkdownTheme } from "@earendil-works/pi-tui";
import {
  Markdown,
  sliceByColumn,
  stripTerminalSequences,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { closeOpenStyles, trimEndStyled } from "./lines";

type Align = "left" | "center" | "right" | null;

type DrawTable = (
  this: Markdown,
  token: { align: readonly Align[] },
  width: number,
  ...rest: unknown[]
) => string[];

interface Cells {
  header: readonly string[];
  rows: readonly (readonly string[])[];
}

const UNWRAPPED = 1_000_000;
const SEPARATOR_WIDTH = 3;
const SHORT_CELL = 8;
const LONG_WORD = 16;
const PREFERRED_WORD = 30;
const CJK = "\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFF60";
const WORD = new RegExp(`[${CJK}]|[^\\s${CJK}]+`, "g");
const CHINESE = /[\u4E00-\u9FFF]/;

const drawFramed = Reflect.get(Markdown.prototype, "renderTable") as DrawTable;

export class TableMarkdown extends Markdown {
  readonly rule: (text: string) => string;
  readonly strong: (text: string) => string;

  constructor(
    text: string,
    theme: MarkdownTheme,
    defaultStyle: DefaultTextStyle,
  ) {
    super(text, 0, 0, theme, defaultStyle);
    this.rule = theme.hr;
    this.strong = theme.bold;
  }
}

function cellsIn(framed: readonly string[]): { cells: Cells; end: number } {
  const top = framed[0]!.slice("┌─".length, -"─┐".length);
  const widths = top.split("─┬─").map((run) => run.length);
  const split = (line: string) => {
    let from = "│ ".length;
    return widths.map((width) => {
      const cell = sliceByColumn(line, from, width, true);
      from += width + SEPARATOR_WIDTH;
      return trimEndStyled(cell);
    });
  };
  const found: string[][] = [];
  let end = 1;
  for (; !framed[end]!.startsWith("└"); end++)
    if (!framed[end]!.startsWith("├")) found.push(split(framed[end]!));
  const [header = [], ...rows] = found;
  return { cells: { header, rows }, end };
}

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

function measure({ header, rows }: Cells) {
  return header.map((_, column) => {
    const texts = [header, ...rows].map((row) =>
      stripTerminalSequences(row[column] ?? ""),
    );
    const natural = Math.max(1, ...texts.map((text) => visibleWidth(text)));
    const word = Math.max(
      1,
      ...texts.flatMap((text) => (text.match(WORD) ?? []).map(visibleWidth)),
    );
    const unbroken = Math.max(
      1,
      ...texts.flatMap((text) => text.split(/\s+/).map(visibleWidth)),
    );
    return {
      natural,
      readable: Math.max(
        Math.min(natural, SHORT_CELL),
        Math.min(word, LONG_WORD),
      ),
      preferred: Math.min(unbroken, PREFERRED_WORD),
    };
  });
}

function columnWidths(cells: Cells, width: number): number[] | undefined {
  const columns = measure(cells);
  const room = width - SEPARATOR_WIDTH * (columns.length - 1);
  const readable = columns.map((column) => column.readable);
  if (sum(readable) > room) return undefined;
  const natural = columns.map((column) => column.natural);
  if (sum(natural) <= room) return natural;
  const preferred = columns.map((column) =>
    Math.max(column.readable, column.preferred),
  );
  const floors = sum(preferred) <= room ? preferred : readable;
  const extra = room - sum(floors);
  const wanted = natural.map((value, at) => Math.max(0, value - floors[at]!));
  const total = Math.max(1, sum(wanted));
  const widths = floors.map(
    (floor, at) => floor + Math.floor((wanted[at]! / total) * extra),
  );
  let left = room - sum(widths);
  while (left > 0) {
    const before = left;
    for (let at = 0; at < widths.length && left > 0; at++)
      if (widths[at]! < natural[at]!) {
        widths[at]!++;
        left--;
      }
    if (left === before) break;
  }
  return widths;
}

function aligned(cell: string, width: number, align: Align): string {
  const content = trimEndStyled(cell);
  const room = Math.max(0, width - visibleWidth(content));
  const before =
    align === "right" ? room : align === "center" ? Math.floor(room / 2) : 0;
  return (
    " ".repeat(before) + closeOpenStyles(content) + " ".repeat(room - before)
  );
}

function grid(
  { header, rows }: Cells,
  widths: readonly number[],
  align: readonly Align[],
  rule: (text: string) => string,
): string[] {
  const drawn = (row: readonly string[]) => {
    const columns = widths.map((width, column) =>
      wrapTextWithAnsi(row[column] ?? "", width),
    );
    const height = Math.max(1, ...columns.map((lines) => lines.length));
    return Array.from({ length: height }, (_, line) =>
      widths
        .map((width, column) =>
          aligned(columns[column]![line] ?? "", width, align[column] ?? null),
        )
        .join(rule(" │ ")),
    );
  };
  const between = rule(widths.map((width) => "─".repeat(width)).join("─┼─"));
  const body = rows.map(drawn);
  return [
    ...drawn(header),
    between,
    ...body.flatMap((row, index) =>
      index > 0 && (row.length > 1 || body[index - 1]!.length > 1)
        ? [between, ...row]
        : row,
    ),
  ];
}

function hanging(text: string, width: number): string[] {
  return wrapTextWithAnsi(text, Math.max(1, width - 4)).map(
    (line, index) => (index === 0 ? "  " : "    ") + closeOpenStyles(line),
  );
}

function records(
  { header, rows }: Cells,
  width: number,
  markdown: TableMarkdown,
): string[] {
  const colon = header.some((name) => CHINESE.test(name)) ? "：" : ": ";
  const between = markdown.rule("─".repeat(width));
  if (rows.length === 0)
    return [
      ...header.flatMap((name) => wrapTextWithAnsi(name, width)),
      between,
    ];
  return rows.flatMap((row) => [
    ...wrapTextWithAnsi(markdown.strong(row[0] || "—"), width),
    ...header
      .slice(1)
      .flatMap((name, at) =>
        hanging(
          stripTerminalSequences(name) + colon + (row[at + 1] ?? ""),
          width,
        ),
      ),
    between,
  ]);
}

function heightAsGrid(
  cells: Cells,
  width: number,
  align: readonly Align[],
  rule: (text: string) => string,
): number {
  for (let count = cells.rows.length - 1; count >= 0; count--) {
    const part = { header: cells.header, rows: cells.rows.slice(0, count) };
    const widths = columnWidths(part, width);
    if (widths !== undefined) return grid(part, widths, align, rule).length;
  }
  return 0;
}

const drawTable: DrawTable = function (token, width, ...rest) {
  if (!(this instanceof TableMarkdown))
    return drawFramed.call(this, token, width, ...rest);
  const framed = drawFramed.call(this, token, UNWRAPPED, ...rest);
  if (!framed[0]?.startsWith("┌"))
    return drawFramed.call(this, token, width, ...rest);
  const { cells, end } = cellsIn(framed);
  const after = framed.slice(end + 1);
  const widths = columnWidths(cells, width);
  if (widths !== undefined)
    return [...grid(cells, widths, token.align, this.rule), ...after];
  const lines = records(cells, width, this);
  const short =
    heightAsGrid(cells, width, token.align, this.rule) - lines.length;
  if (short > 0)
    lines.splice(-1, 0, ...Array.from<string>({ length: short }).fill(""));
  return [...lines, ...after];
};

Reflect.set(TableMarkdown.prototype, "renderTable", drawTable);
