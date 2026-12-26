/** Which item and line the transcript holds on to, and where that lands after the lines change. */
import type { Rows } from "../../src/ext/conversation/transcript/index-rows";
import { describe, expect, it } from "vitest";
import {
  anchorAt,
  blockAt,
  rowOfAnchor,
} from "../../src/ext/conversation/transcript/index-rows";

function rows(blocks: [string, number][], unready: string[] = []): Rows {
  const keys = blocks.map(([key]) => key);
  const counts = blocks.map(([, count]) => count);
  const starts = counts.map((_, at) =>
    counts.slice(0, at).reduce((sum, count) => sum + count, 0),
  );
  return {
    keys,
    counts,
    starts,
    ready: keys.map((key) => !unready.includes(key)),
    indexOf: new Map(keys.map((key, at) => [key, at])),
    total: counts.reduce((sum, count) => sum + count, 0),
  };
}

const before = rows([
  ["a", 3],
  ["b", 4],
  ["c", 2],
  ["d", 5],
]);

describe("the anchor", () => {
  it("finds the item a line belongs to", () => {
    expect([0, 2, 3, 6, 7, 13].map((line) => blockAt(before, line))).toEqual([
      0, 0, 1, 1, 2, 3,
    ]);
  });

  it("holds the item at the top and how far into it the top is", () => {
    expect(anchorAt(before, 5, 6)).toEqual({
      key: "b",
      offset: 2,
      screenRow: 0,
    });
    expect(anchorAt(rows([]), 0, 6)).toBeUndefined();
  });

  it("prefers the first item on screen that has been drawn", () => {
    const partly = rows(
      [
        ["a", 3],
        ["b", 4],
      ],
      ["a"],
    );
    expect(anchorAt(partly, 1, 6)).toEqual({
      key: "b",
      offset: 0,
      screenRow: 2,
    });
  });

  it("keeps the same line whatever grows above, below or inside it", () => {
    const anchor = anchorAt(before, 5, 6)!;
    const above = rows([
      ["z", 10],
      ["a", 3],
      ["b", 4],
    ]);
    expect(rowOfAnchor(above, anchor, before)).toBe(15);
    const below = rows([
      ["a", 3],
      ["b", 9],
      ["c", 2],
    ]);
    expect(rowOfAnchor(below, anchor, before)).toBe(5);
  });

  it("stays inside an item that got shorter than how far in it was", () => {
    const anchor = anchorAt(before, 5, 6)!;
    const folded = rows([
      ["a", 3],
      ["b", 1],
      ["c", 2],
    ]);
    expect(rowOfAnchor(folded, anchor, before)).toBe(3);
  });

  it("moves within its own reply when the item changes its key", () => {
    const live = rows([
      ["a", 3],
      ["m:at1:0", 8],
      ["z", 2],
    ]);
    const anchor = anchorAt(live, 7, 6)!;
    const done = rows([
      ["a", 3],
      ["m:text", 8],
      ["z", 2],
    ]);
    expect(rowOfAnchor(done, anchor, live)).toBe(7);
    const folded = rows([
      ["a", 3],
      ["m:steps", 1],
      ["z", 2],
    ]);
    expect(rowOfAnchor(folded, anchor, live)).toBe(3);
  });

  it("moves to the next item still there when its whole row is gone, else the one before", () => {
    const anchor = anchorAt(before, 5, 6)!;
    expect(
      rowOfAnchor(
        rows([
          ["a", 3],
          ["d", 5],
        ]),
        anchor,
        before,
      ),
    ).toBe(3);
    expect(rowOfAnchor(rows([["a", 3]]), anchor, before)).toBe(0);
    expect(rowOfAnchor(rows([["x", 3]]), anchor, before)).toBeUndefined();
  });
});
