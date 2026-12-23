/** Keeping an item's object while it stays the same, so the drawing cache can keep its drawing. */
import type { TranscriptItem } from "./contract";
import { isDeepStrictEqual } from "node:util";

/**
 * A function that hands its items back with each one replaced by the object it gave last time
 * under the same key, when the two are equal in every field. The transcript is rebuilt from the
 * rows on every change, so without this every item would be a new object each time.
 */
export function createItemKeeper(): (
  items: readonly TranscriptItem[],
) => readonly TranscriptItem[] {
  let kept: readonly TranscriptItem[] = [];
  return (items) => {
    let byKey: Map<string, TranscriptItem> | undefined;
    const next = items.map((item, at) => {
      const there = kept[at];
      if (there === item) return item;
      const before =
        there?.key === item.key
          ? there
          : (byKey ??= new Map(kept.map((each) => [each.key, each]))).get(
              item.key,
            );
      return before !== undefined && isDeepStrictEqual(before, item)
        ? before
        : item;
    });
    kept = next;
    return next;
  };
}
