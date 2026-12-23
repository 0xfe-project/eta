import type { Anchor } from "./ui";
import { rowOfKey } from "../model/items";

export interface Rows {
  keys: readonly string[];
  starts: readonly number[];
  counts: readonly number[];
  ready: readonly boolean[];
  indexOf: Pick<ReadonlyMap<string, number>, "get">;
  total: number;
  width?: number;
  textOf?: (block: number) => readonly string[];
}

export const NO_ROWS: Rows = {
  keys: [],
  starts: [],
  counts: [],
  ready: [],
  indexOf: new Map(),
  total: 0,
};

export function blockAt(rows: Rows, line: number): number {
  let low = 0;
  let high = rows.starts.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows.starts[middle]! <= line) low = middle + 1;
    else high = middle;
  }
  return Math.max(0, low - 1);
}

const SAMPLE_LENGTH = 32;

const ink = (text: string) => text.replace(/\s/g, "");
const inkOf = (line: string) => ink(line).length;

function placeAt(
  rows: Rows,
  index: number,
  offset: number,
  was: Anchor | undefined,
): Anchor["place"] {
  const { width, textOf } = rows;
  if (width === undefined || textOf === undefined) return undefined;
  const lines = textOf(index);
  const start = lines
    .slice(0, offset)
    .reduce((sum, line) => sum + inkOf(line), 0);
  const end = start + inkOf(lines[offset] ?? "");
  const held = was?.key === rows.keys[index] ? was?.place?.chars : undefined;
  const chars =
    held !== undefined && held >= start && held < end ? held : start;
  const under = lines.slice(offset);
  const sample = ink(under.join("")).slice(0, SAMPLE_LENGTH);
  const blanks = Math.max(
    0,
    under.findIndex((line) => inkOf(line) > 0),
  );
  return { width, chars, sample, blanks };
}

function lineHolding(lines: readonly string[], chars: number): number {
  let seen = 0;
  for (const [at, line] of lines.entries()) {
    seen += inkOf(line);
    if (seen > chars) return at;
  }
  return lines.length - 1;
}

export function anchorAt(
  rows: Rows,
  top: number,
  height: number,
  was?: Anchor,
): Anchor | undefined {
  if (rows.keys.length === 0) return undefined;
  const first = blockAt(rows, top);
  let index = first;
  while (
    index < rows.keys.length &&
    rows.starts[index]! < top + height &&
    !rows.ready[index]
  )
    index += 1;
  if (index >= rows.keys.length || rows.starts[index]! >= top + height)
    index = first;
  const start = rows.starts[index]!;
  const offset = Math.max(0, top - start);
  const place = placeAt(rows, index, offset, was);
  return {
    key: rows.keys[index]!,
    offset,
    screenRow: Math.max(0, start - top),
    ...(place === undefined ? {} : { place }),
  };
}

const heldLine = (
  lines: readonly string[],
  chars: number,
  place: NonNullable<Anchor["place"]>,
) => Math.max(0, lineHolding(lines, chars) - place.blanks);

function rowInReply(
  rows: Rows,
  anchor: Anchor,
  before: Rows,
): number | undefined {
  const row = rowOfKey(anchor.key);
  const kin = rows.keys.flatMap((key, at) =>
    rowOfKey(key) === row ? [at] : [],
  );
  const { place } = anchor;
  for (const at of place?.sample && rows.textOf ? kin : []) {
    const lines = rows.textOf!(at);
    const found = ink(lines.join("")).indexOf(place!.sample);
    if (found >= 0) return rows.starts[at]! + heldLine(lines, found, place!);
  }
  const was = before.indexOf.get(anchor.key);
  const read = was === undefined ? 0 : before.starts[was]! + anchor.offset;
  const away = (at: number) =>
    Math.max(
      rows.starts[at]! - read,
      read - rows.starts[at]! - rows.counts[at]! + 1,
      0,
    );
  const [nearest] = [...kin].sort((a, b) => away(a) - away(b));
  return nearest === undefined
    ? undefined
    : rows.starts[nearest]! +
        Math.max(0, Math.min(anchor.offset, rows.counts[nearest]! - 1));
}

export function rowOfAnchor(
  rows: Rows,
  anchor: Anchor,
  before: Rows,
): number | undefined {
  const own = rows.indexOf.get(anchor.key);
  if (own !== undefined) {
    const rewrapped =
      anchor.place !== undefined &&
      rows.textOf !== undefined &&
      rows.width !== anchor.place.width &&
      rows.ready[own] &&
      anchor.offset > 0;
    const offset = rewrapped
      ? heldLine(rows.textOf!(own), anchor.place!.chars, anchor.place!)
      : Math.min(anchor.offset, rows.counts[own]! - 1);
    return Math.max(
      0,
      rows.starts[own]! + Math.max(0, offset) - anchor.screenRow,
    );
  }
  const kept = rowInReply(rows, anchor, before);
  if (kept !== undefined) return Math.max(0, kept - anchor.screenRow);
  const was = before.indexOf.get(anchor.key);
  if (was === undefined) return undefined;
  const survivors = [
    ...before.keys.slice(was + 1),
    ...before.keys.slice(0, was).reverse(),
  ];
  for (const key of survivors) {
    const index = rows.indexOf.get(key);
    if (index !== undefined)
      return Math.max(0, rows.starts[index]! - anchor.screenRow);
  }
  return undefined;
}
