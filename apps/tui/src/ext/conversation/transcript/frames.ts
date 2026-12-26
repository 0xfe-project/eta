/**
 * Which items a group reply's frame holds, and the width they are drawn at inside it.
 */
import type { TranscriptItem } from "../contract";
import { rowOfKey } from "../model/items";

/** Below this many columns no reply is framed. */
const FRAME_MIN_WIDTH = 40;
/** Columns a frame takes from its items: a bar and a space on either side. */
export const FRAME_INSET = 4;

export function framesShown(width: number): boolean {
  return width >= FRAME_MIN_WIDTH;
}

export function frameOwners(
  items: readonly TranscriptItem[],
  known: readonly number[] = [],
): number[] {
  const owners = known.slice();
  let owner = owners.at(-1) ?? -1;
  let row = owner < 0 ? "" : rowOfKey(items[owners.length - 1]!.key);
  for (let index = owners.length; index < items.length; index += 1) {
    const item = items[index]!;
    if (item.kind === "author") {
      const above = items[owners[index - 1] ?? -1];
      owner =
        above?.kind === "author" &&
        rowOfKey(item.key) !== row &&
        above.agentId === item.agentId &&
        item.agentId !== ""
          ? owners[index - 1]!
          : index;
      row = rowOfKey(item.key);
    } else if (owner >= 0 && rowOfKey(item.key) !== row) owner = -1;
    owners.push(owner);
  }
  return owners;
}

/** `frameOwners` where the transcript is `width` wide: every item in no frame below 40 columns. */
export function framedOwners(
  items: readonly TranscriptItem[],
  width: number,
): readonly number[] {
  return shownOwners(frameOwners(items), width);
}

/** `owners` (as `frameOwners` gives them) as they show at `width`. */
export function shownOwners(
  owners: readonly number[],
  width: number,
): readonly number[] {
  return framesShown(width) ? owners : owners.map(() => -1);
}

/**
 * The columns each item is drawn in when the transcript is `width` wide: an item inside a frame
 * gets the width inside it, an author and an item in no frame the whole width.
 */
export function drawWidth(
  item: TranscriptItem,
  owner: number,
  width: number,
): number {
  return owner >= 0 && item.kind !== "author" ? width - FRAME_INSET : width;
}

export function drawWidths(
  items: readonly TranscriptItem[],
  width: number,
): number[] {
  const owners = framedOwners(items, width);
  return items.map((item, index) => drawWidth(item, owners[index]!, width));
}
