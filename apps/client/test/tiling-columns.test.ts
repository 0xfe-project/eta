import type { ConversationSummary } from "@eta/client-contracts";
import { describe, expect, test } from "nsh/test";
import {
  captainTile,
  closeTile,
  openTile,
  parseStoredTiles,
  reconcileTiles,
  storedTilesKey,
  tileOrder,
} from "../src/shared/tiling-columns";

/** A group whose newest activity is `at` (a larger number is newer). */
function group(id: string, at: number): ConversationSummary {
  return {
    id,
    name: id,
    kind: "group",
    archived: false,
    updatedAt: at,
    lastMessageAt: at,
    participants: [],
  } as unknown as ConversationSummary;
}

describe("openTile", () => {
  test("a new column goes to the end", () => {
    expect(openTile(["a", "b"], "c")).toEqual(["a", "b", "c"]);
  });

  test("an open column keeps its place", () => {
    expect(openTile(["a", "b", "c"], "a")).toEqual(["a", "b", "c"]);
  });
});

describe("closeTile", () => {
  test("the focus goes to the group column on the left", () => {
    expect(closeTile(["a", "b", "c"], "c")).toEqual({
      open: ["a", "b"],
      next: "b",
    });
    expect(closeTile(["a", "b", "c"], "b")).toEqual({
      open: ["a", "c"],
      next: "a",
    });
  });

  test("the first column hands the focus to the one on its right", () => {
    expect(closeTile(["a", "b", "c"], "a")).toEqual({
      open: ["b", "c"],
      next: "b",
    });
  });

  test("Captain's column is passed over when the focus moves", () => {
    expect(closeTile(["a", captainTile, "b"], "b")).toEqual({
      open: ["a", captainTile],
      next: "a",
    });
    expect(closeTile([captainTile, "a", "b"], "a")).toEqual({
      open: [captainTile, "b"],
      next: "b",
    });
  });

  test("the last group column stays, even next to Captain's", () => {
    expect(closeTile(["a"], "a")).toBeUndefined();
    expect(closeTile([captainTile, "a"], "a")).toBeUndefined();
  });

  test("Captain's column closes while a group column stays", () => {
    expect(closeTile(["a", captainTile], captainTile)).toEqual({
      open: ["a"],
      next: "a",
    });
  });

  test("the strip never goes empty, and an unknown column changes nothing", () => {
    expect(closeTile([captainTile], captainTile)).toBeUndefined();
    expect(closeTile(["a", "b"], "z")).toBeUndefined();
  });
});

describe("tileOrder", () => {
  test("Captain's place shows Captain's conversation where it was opened", () => {
    expect(tileOrder(["a", captainTile, "b"], "cap")).toEqual([
      "a",
      "cap",
      "b",
    ]);
  });

  test("Captain's place is left out until its conversation is known", () => {
    expect(tileOrder(["a", captainTile, "b"], undefined)).toEqual(["a", "b"]);
  });
});

describe("reconcileTiles", () => {
  const groups = [group("old", 1), group("new", 9), group("mid", 5)];

  test("the columns of groups that are gone close, the others keep their order", () => {
    expect(
      reconcileTiles({
        open: ["mid", "gone", captainTile, "old"],
        groups,
        selected: "mid",
        started: true,
      }).open,
    ).toEqual(["mid", captainTile, "old"]);
  });

  test("a selected group that is not open opens at the end", () => {
    expect(
      reconcileTiles({
        open: ["new", "mid"],
        groups,
        selected: "old",
        started: true,
      }).open,
    ).toEqual(["new", "mid", "old"]);
  });

  test("a selected group that is open does not move, however recent", () => {
    expect(
      reconcileTiles({
        open: ["old", "mid", "new"],
        groups,
        selected: "new",
        started: true,
      }).open,
    ).toEqual(["old", "mid", "new"]);
  });

  test("the first fill adds the newest other group next to the selected one", () => {
    expect(
      reconcileTiles({ open: [], groups, selected: "old", started: false }),
    ).toEqual({ open: ["old", "new"], started: true });
    expect(
      reconcileTiles({ open: [], groups, selected: "new", started: false }),
    ).toEqual({ open: ["new", "mid"], started: true });
  });

  test("after the first fill a lone column stays alone", () => {
    expect(
      reconcileTiles({ open: ["mid"], groups, selected: "mid", started: true })
        .open,
    ).toEqual(["mid"]);
  });

  test("with nothing selected the two newest groups open and the newest is selected", () => {
    expect(
      reconcileTiles({ open: [], groups, selected: "", started: false }),
    ).toEqual({ open: ["new", "mid"], started: true, select: "new" });
  });

  test("an archived or deleted selection opens nothing", () => {
    expect(
      reconcileTiles({
        open: ["mid", "new"],
        groups,
        selected: "archived-one",
        started: true,
      }).open,
    ).toEqual(["mid", "new"]);
  });

  test("columns kept from the last visit come back in their order, Captain's included", () => {
    expect(
      reconcileTiles({
        open: ["new", "mid"],
        groups,
        selected: "old",
        started: true,
        restored: ["old", captainTile, "gone", "new"],
      }),
    ).toEqual({ open: ["old", captainTile, "new"], started: true });
  });

  test("kept columns that all disappeared leave the strip as it is", () => {
    expect(
      reconcileTiles({
        open: ["new", "mid"],
        groups,
        selected: "new",
        started: true,
        restored: ["gone", "also-gone"],
      }).open,
    ).toEqual(["new", "mid"]);
  });

  test("a restored strip gets no neighbor added", () => {
    expect(
      reconcileTiles({
        open: [],
        groups,
        selected: "old",
        started: false,
        restored: ["old"],
      }).open,
    ).toEqual(["old"]);
  });

  test("with no groups Captain's column stays", () => {
    expect(
      reconcileTiles({
        open: [captainTile],
        groups: [],
        selected: "",
        started: false,
      }).open,
    ).toEqual([captainTile]);
  });
});

describe("stored columns", () => {
  test("a stored list reads back without duplicates", () => {
    expect(parseStoredTiles(JSON.stringify(["a", captainTile, "a"]))).toEqual([
      "a",
      captainTile,
    ]);
  });

  test("anything but a list of ids is ignored", () => {
    expect(parseStoredTiles(null)).toBeUndefined();
    expect(parseStoredTiles("")).toBeUndefined();
    expect(parseStoredTiles("not json")).toBeUndefined();
    expect(parseStoredTiles(JSON.stringify({ a: 1 }))).toBeUndefined();
    expect(parseStoredTiles(JSON.stringify(["a", 2]))).toBeUndefined();
    expect(parseStoredTiles(JSON.stringify(["a", ""]))).toBeUndefined();
  });

  test("each host keeps its own list", () => {
    expect(storedTilesKey("http://a.test")).not.toBe(
      storedTilesKey("http://b.test"),
    );
    expect(storedTilesKey(undefined)).toBe(storedTilesKey(undefined));
  });
});
