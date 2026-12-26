import type { Paint, Styles } from "../../../ui/styles";
import type { Lines } from "./lines";
import { concat, linesOf, NO_LINES, wrapped } from "./lines";

type Sign = " " | "+" | "-";

interface Row {
  sign: Sign;
  number: number | undefined;
  text: string;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const GAP = "⋯";

function signOf(line: string): Sign {
  return line.startsWith("+") ? "+" : line.startsWith("-") ? "-" : " ";
}

function hunksOf(patch: string): Row[][] {
  const hunks: Row[][] = [];
  let before = 0;
  let after = 0;
  for (const line of patch.split("\n")) {
    const header = HUNK.exec(line);
    if (header) {
      before = Number(header[1]);
      after = Number(header[2]);
      hunks.push([]);
      continue;
    }
    const hunk = hunks.at(-1);
    if (hunk === undefined || !/^[ +-]/.test(line)) continue;
    const sign = signOf(line);
    hunk.push({
      sign,
      number: sign === "-" ? before : after,
      text: line.slice(1),
    });
    if (sign !== "+") before += 1;
    if (sign !== "-") after += 1;
  }
  return hunks;
}

function headerless(patch: string): Row[] {
  if (patch === "") return [];
  return patch
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => {
      const sign = signOf(line);
      return {
        sign,
        number: undefined,
        text: sign === " " ? line : line.slice(1),
      };
    });
}

export function drawDiff(patch: string, width: number, styles: Styles): Lines {
  const parsed = hunksOf(patch);
  const hunks = parsed.length === 0 ? [headerless(patch)] : parsed;
  const digits = Math.max(
    0,
    ...hunks.flat().map((row) => String(row.number ?? "").length),
  );
  const paints: Record<Sign, Paint> = {
    " ": styles.text,
    "+": styles.success,
    "-": styles.error,
  };
  const drawRow = (row: Row): Lines => {
    const number = String(row.number ?? "").padStart(digits);
    const gutter = digits === 0 ? `${row.sign} ` : `${number} ${row.sign} `;
    const room = width - gutter.length;
    if (room < 1) return wrapped(gutter + row.text, width, paints[row.sign]);
    const body = wrapped(row.text, room, paints[row.sign]);
    const pad = " ".repeat(gutter.length);
    const start =
      digits === 0
        ? paints[row.sign](gutter)
        : styles.muted(`${number} `) + paints[row.sign](`${row.sign} `);
    if (body.plain.length === 0) return linesOf([start], width);
    return {
      styled: body.styled.map((line, i) => (i === 0 ? start : pad) + line),
      plain: body.plain.map((line, i) =>
        ((i === 0 ? gutter : pad) + line).trimEnd(),
      ),
    };
  };
  return concat(
    ...hunks.flatMap((hunk, index) => [
      index === 0 ? NO_LINES : wrapped(GAP, width, styles.muted),
      ...hunk.map(drawRow),
    ]),
  );
}
