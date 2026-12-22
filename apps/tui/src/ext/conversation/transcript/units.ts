import type { TranscriptItem } from "../contract";
import type { TranscriptColumn } from "./column";
import { rowOfKey } from "../model/items";

export interface UnitRef {
  key: string;
  from: number;
}

export interface Unit extends UnitRef {
  to: number;
  source: string;
}

const FENCE_LINE = /^\s*(?:```|~~~)/;

function fencePairs(lines: readonly string[]): [number, number][] {
  const fences = lines.flatMap((line, at) =>
    FENCE_LINE.test(line) ? [at] : [],
  );
  const pairs: [number, number][] = [];
  for (let at = 0; at + 1 < fences.length; at += 2)
    pairs.push([fences[at]!, fences[at + 1]!]);
  return pairs;
}

function codeSources(item: TranscriptItem): string[] {
  if (item.kind !== "text" && item.kind !== "voice") return [];
  const lines = item.text.split("\n");
  return fencePairs(lines).map(([open, close]) =>
    lines.slice(open + 1, close).join("\n"),
  );
}

export function unitsOf(column: TranscriptColumn, index: number): Unit[] {
  const item = column.items[index];
  if (item === undefined || item.kind === "author") return [];
  const drawn = column.drawnAt(index);
  if (drawn === undefined || drawn.lines.length === 0) return [];
  const { key } = item;
  const sources = codeSources(item);
  return [
    { key, from: 0, to: drawn.lines.length, source: drawn.source },
    ...fencePairs(drawn.plain)
      .slice(0, sources.length)
      .map(([open, close], at) => ({
        key,
        from: open,
        to: close + 1,
        source: sources[at]!,
      })),
  ];
}

export function unitAt(
  column: TranscriptColumn,
  ref: UnitRef,
): Unit | undefined {
  const index = column.indexOfKey(ref.key);
  if (index === undefined) return undefined;
  const units = unitsOf(column, index);
  return units.find((unit) => unit.from === ref.from) ?? units[0];
}

export function followUnit(
  column: TranscriptColumn,
  ref: UnitRef & { source: string },
): Unit | undefined {
  const own = unitAt(column, ref);
  if (own !== undefined) return own;
  const row = rowOfKey(ref.key);
  const kin = column.items.flatMap((item, index) =>
    rowOfKey(item.key) === row ? unitsOf(column, index) : [],
  );
  return kin.find((unit) => unit.source.includes(ref.source)) ?? kin.at(-1);
}

export function lastUnit(
  column: TranscriptColumn,
  from: number,
): Unit | undefined {
  for (let index = from; index >= 0; index -= 1) {
    const unit = unitsOf(column, index).at(-1);
    if (unit !== undefined) return unit;
  }
  return undefined;
}

export function stepUnit(
  column: TranscriptColumn,
  ref: UnitRef,
  direction: -1 | 1,
): Unit | undefined {
  const start = column.indexOfKey(ref.key);
  if (start === undefined) return lastUnit(column, column.items.length - 1);
  const own = unitsOf(column, start);
  const at = own.findIndex((other) => other.from === ref.from);
  const beside = own[at + direction];
  if (at >= 0 && beside !== undefined) return beside;
  for (
    let index = start + direction;
    index >= 0 && index < column.items.length;
    index += direction
  ) {
    const units = unitsOf(column, index);
    const found = direction < 0 ? units.at(-1) : units[0];
    if (found !== undefined) return found;
  }
  return undefined;
}
