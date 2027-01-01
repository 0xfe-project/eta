import type { ConversationSummary } from "@eta/client-contracts";
import { describe, expect, test } from "nsh/test";
import {
  captainTile,
  clampTileChatWidth,
  closeTile,
  draggedTilePlace,
  moveTile,
  openTile,
  parseStoredTiles,
  parseStoredTileSizes,
  phoneTileAt,
  phoneTileWidth,
  reconcileTiles,
  resizeTilePanel,
  storedTileSizesKey,
  storedTilesKey,
  tileChatLimits,
  tileDragGeometry,
  tileOrder,
  tilePanelMax,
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

describe("a phone's columns", () => {
  test("each is a screen wide but for the gaps, and the next one's edge while there is one", () => {
    const size = { view: 360, gap: 8, peek: 16 };
    expect(phoneTileWidth({ ...size, columns: 1 })).toBe(344);
    expect(phoneTileWidth({ ...size, columns: 2 })).toBe(328);
    expect(phoneTileWidth({ ...size, view: 0, columns: 2 })).toBe(0);
  });

  test("the strip shows the column it is scrolled nearest to, the last one at its end too", () => {
    expect(phoneTileAt(0, 336, 3)).toBe(0);
    expect(phoneTileAt(167, 336, 3)).toBe(0);
    expect(phoneTileAt(169, 336, 3)).toBe(1);
    // The end of the strip: 16 short of the last column's own place.
    expect(phoneTileAt(656, 336, 3)).toBe(2);
    expect(phoneTileAt(5000, 336, 3)).toBe(2);
    expect(phoneTileAt(100, 0, 3)).toBe(0);
  });
});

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

  test("the last group column closes beside Captain's, and the focus is Captain's then", () => {
    expect(closeTile([captainTile, "a"], "a")).toEqual({
      open: [captainTile],
      next: undefined,
    });
    expect(closeTile(["a", captainTile], "a")).toEqual({
      open: [captainTile],
      next: undefined,
    });
  });

  test("Captain's column closes while a group column stays", () => {
    expect(closeTile(["a", captainTile], captainTile)).toEqual({
      open: ["a"],
      next: "a",
    });
  });

  test("the last column closes too, the strip may be left empty, and an unknown column changes nothing", () => {
    expect(closeTile(["a"], "a")).toEqual({ open: [], next: undefined });
    expect(closeTile([captainTile], captainTile)).toEqual({
      open: [],
      next: undefined,
    });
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

  test("a strip the reader emptied stays so: Captain's column alone, until a group is selected", () => {
    expect(
      reconcileTiles({
        open: [captainTile],
        groups,
        selected: "",
        started: true,
      }),
    ).toEqual({ open: [captainTile], started: true });
    expect(
      reconcileTiles({
        open: [captainTile],
        groups,
        selected: "old",
        started: true,
      }),
    ).toEqual({ open: [captainTile, "old"], started: true });
    // Kept from the last visit the same way, whatever is selected (the shell keeps a group selected).
    expect(
      reconcileTiles({
        open: [],
        groups,
        selected: "",
        started: false,
        restored: [captainTile],
      }),
    ).toEqual({ open: [captainTile], started: true });
    expect(
      reconcileTiles({
        open: [],
        groups,
        selected: "old",
        started: false,
        restored: [captainTile, "gone"],
      }),
    ).toEqual({ open: [captainTile], started: true });
  });

  test("a strip kept empty comes back empty, and is not filled; one whose kept columns all disappeared is", () => {
    expect(
      reconcileTiles({
        open: ["old"],
        groups,
        selected: "",
        started: false,
        restored: [],
      }),
    ).toEqual({ open: [], started: true });
    // A group named by the address still opens.
    expect(
      reconcileTiles({
        open: ["old", "mid"],
        groups,
        selected: "old",
        started: false,
        restored: [],
      }),
    ).toEqual({ open: ["old"], started: true });
    expect(
      reconcileTiles({
        open: [],
        groups,
        selected: "",
        started: false,
        restored: ["gone"],
      }),
    ).toEqual({ open: ["new", "mid"], started: true, select: "new" });
  });

  test("a strip with no group column is filled only once the kept columns are read back", () => {
    expect(
      reconcileTiles({
        open: [],
        groups,
        selected: "",
        started: false,
        settled: false,
      }),
    ).toEqual({ open: [], started: false });
    expect(
      reconcileTiles({
        open: [],
        groups,
        selected: "",
        started: false,
        settled: true,
      }),
    ).toEqual({ open: ["new", "mid"], started: true, select: "new" });
    // Kept columns that all disappeared: a new strip all the same.
    expect(
      reconcileTiles({
        open: [],
        groups,
        selected: "",
        started: false,
        settled: true,
        restored: ["gone"],
      }),
    ).toEqual({ open: ["new", "mid"], started: true, select: "new" });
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

describe("column widths", () => {
  test("a chat is held to 360–1280 and rounded; what is not a width is the narrowest", () => {
    expect(clampTileChatWidth(300)).toBe(tileChatLimits.min);
    expect(clampTileChatWidth(900.4)).toBe(900);
    expect(clampTileChatWidth(900.6)).toBe(901);
    expect(clampTileChatWidth(9000)).toBe(tileChatLimits.max);
    expect(clampTileChatWidth(Number.NaN)).toBe(tileChatLimits.min);
  });

  test("a panel grows only into the chat's width beyond its last 360 points", () => {
    // 292 + 560 - 360
    expect(tilePanelMax(560, 292)).toBe(492);
    // A chat at its narrowest leaves the panel nowhere to go.
    expect(tilePanelMax(360, 292)).toBe(292);
    // The panel's own limit holds.
    expect(tilePanelMax(1280, 292)).toBe(720);
    // Never under the panel's own minimum.
    expect(tilePanelMax(360, 260)).toBe(260);
  });

  test("a panel's edge keeps the column's width: the chat gives what the panel takes, and takes back", () => {
    expect(resizeTilePanel(560, 292, 360)).toEqual({ chat: 492, panel: 360 });
    expect(resizeTilePanel(492, 360, 352)).toEqual({ chat: 500, panel: 352 });
    // The chat never goes under 360: the panel gets what is left over.
    expect(resizeTilePanel(492, 360, 900)).toEqual({ chat: 360, panel: 492 });
    // The panel never goes under 260: the chat gets what is left over.
    expect(resizeTilePanel(560, 292, 100)).toEqual({ chat: 592, panel: 260 });
  });

  test("stored widths read back held to their ranges; anything else is left out", () => {
    expect(
      parseStoredTileSizes(
        JSON.stringify({
          eta: { chat: 500.4, panel: 300 },
          design: { chat: "wide" },
          notes: { chat: 9000 },
          ops: null,
          "": { chat: 500 },
          captain: { chat: 500, panel: "narrow" },
        }),
      ),
    ).toEqual({
      eta: { chat: 500, panel: 300 },
      notes: { chat: 1280 },
      captain: { chat: 500 },
    });
    expect(parseStoredTileSizes(null)).toBeUndefined();
    expect(parseStoredTileSizes("")).toBeUndefined();
    expect(parseStoredTileSizes("not json")).toBeUndefined();
    expect(parseStoredTileSizes(JSON.stringify(["eta"]))).toBeUndefined();
  });

  test("each host keeps its own widths, apart from its list of columns", () => {
    expect(storedTileSizesKey("http://a.test")).not.toBe(
      storedTileSizesKey("http://b.test"),
    );
    expect(storedTileSizesKey("http://a.test")).not.toBe(
      storedTilesKey("http://a.test"),
    );
  });
});

describe("draggedTilePlace", () => {
  // Four columns of 500, laid out 8 apart: their centers at 250, 758, 1266, 1774.
  const widths = [500, 500, 500, 500];

  test("a column lands past the middle of every one it has crossed", () => {
    // The first, carried right: not yet at the second's middle, then past it, past two.
    expect(draggedTilePlace({ from: 0, dx: 0, widths, gap: 8 })).toBe(0);
    expect(draggedTilePlace({ from: 0, dx: 400, widths, gap: 8 })).toBe(0);
    expect(draggedTilePlace({ from: 0, dx: 509, widths, gap: 8 })).toBe(1);
    expect(draggedTilePlace({ from: 0, dx: 1017, widths, gap: 8 })).toBe(2);
    expect(draggedTilePlace({ from: 0, dx: 5000, widths, gap: 8 })).toBe(3);
    // One in the middle, carried left.
    expect(draggedTilePlace({ from: 2, dx: -509, widths, gap: 8 })).toBe(1);
    expect(draggedTilePlace({ from: 2, dx: -1017, widths, gap: 8 })).toBe(0);
    // The last, carried left past the end of the columns.
    expect(draggedTilePlace({ from: 3, dx: -5000, widths, gap: 8 })).toBe(0);
  });

  test("columns of different widths are crossed at their own middles", () => {
    // 300 and 900, 8 apart: centers at 150 and 758.
    expect(
      draggedTilePlace({ from: 0, dx: 0, widths: [300, 900], gap: 8 }),
    ).toBe(0);
    // The narrow one's middle reaches the wide one's after 608 points.
    expect(
      draggedTilePlace({ from: 0, dx: 609, widths: [300, 900], gap: 8 }),
    ).toBe(1);
    // The wide one's middle reaches the narrow one's after 608 points too.
    expect(
      draggedTilePlace({ from: 1, dx: -609, widths: [300, 900], gap: 8 }),
    ).toBe(0);
  });
});

describe("tileDragGeometry", () => {
  // Centers aside, these are what the strip draws: the dragged column under the pointer, the
  // ones it crosses a column's width and a gap out of its way.
  const widths = [400, 600, 500, 300];

  test("carried right over one column: it steps left by the dragged one's width and the gap", () => {
    expect(tileDragGeometry({ from: 0, to: 1, widths, gap: 8 })).toEqual({
      shifts: [0, -408, 0, 0],
      landing: 608,
    });
    expect(tileDragGeometry({ from: 0, to: 3, widths, gap: 8 })).toEqual({
      shifts: [0, -408, -408, -408],
      landing: 608 + 508 + 308,
    });
  });

  test("carried left: the ones it crosses step right by the dragged one's width and the gap", () => {
    expect(tileDragGeometry({ from: 2, to: 1, widths, gap: 8 })).toEqual({
      shifts: [0, 508, 0, 0],
      landing: -608,
    });
    expect(tileDragGeometry({ from: 2, to: 0, widths, gap: 8 })).toEqual({
      shifts: [508, 508, 0, 0],
      landing: -(408 + 608),
    });
    // Let go where it was: nothing moves.
    expect(tileDragGeometry({ from: 2, to: 2, widths, gap: 8 })).toEqual({
      shifts: [0, 0, 0, 0],
      landing: 0,
    });
  });
});

describe("moveTile", () => {
  test("moves the column to its place among the others", () => {
    expect(moveTile(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveTile(["a", "b", "c", "d"], 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(moveTile(["a", "b", "c", "d"], 1, 1)).toEqual(["a", "b", "c", "d"]);
    // A column that is not there (gone meanwhile) moves nothing.
    expect(moveTile(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });
});
