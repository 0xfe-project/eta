import type { Bounds } from "nsh";
import type {
  RightTabId,
  SidebarUtilityNavId,
} from "../src/shared/next-layout-order";
import { describe, expect, test } from "nsh/test";
import {
  DEFAULT_RIGHT_TAB_ORDER,
  DEFAULT_SIDEBAR_NAV_LAYOUT,
  isDefaultRightTabOrder,
  isDefaultSidebarNavLayout,
  moveRightTab,
  moveSidebarNavItem,
  normalizeRightTabOrder,
  normalizeSidebarNavLayout,
  resolveHorizontalTabDrop,
  resolveSidebarNavDrop,
} from "../src/shared/next-layout-order";

const box = (x: number, y: number, width: number, height: number): Bounds => ({
  origin: { x, y },
  size: { width, height },
});

describe("normalizeSidebarNavLayout", () => {
  test("returns default layout for null, undefined, non-object, and malformed JSON", () => {
    expect(normalizeSidebarNavLayout(null)).toEqual(DEFAULT_SIDEBAR_NAV_LAYOUT);
    expect(normalizeSidebarNavLayout(undefined)).toEqual(
      DEFAULT_SIDEBAR_NAV_LAYOUT,
    );
    expect(normalizeSidebarNavLayout(42)).toEqual(DEFAULT_SIDEBAR_NAV_LAYOUT);
    expect(normalizeSidebarNavLayout(["pending"])).toEqual(
      DEFAULT_SIDEBAR_NAV_LAYOUT,
    );
    expect(normalizeSidebarNavLayout("")).toEqual(DEFAULT_SIDEBAR_NAV_LAYOUT);
    expect(normalizeSidebarNavLayout("{broken json")).toEqual(
      DEFAULT_SIDEBAR_NAV_LAYOUT,
    );
  });

  test("parses valid JSON strings and fills missing keys with defaults", () => {
    expect(
      normalizeSidebarNavLayout(
        JSON.stringify({
          pinned: ["tasks", "plugins"],
          more: ["usage", "routines", "pending"],
        }),
      ),
    ).toEqual({
      pinned: ["tasks", "plugins"],
      more: ["usage", "routines", "pending", "market"],
    });

    expect(normalizeSidebarNavLayout({ pinned: ["usage"] })).toEqual({
      pinned: ["usage", "pending", "tasks"],
      more: ["routines", "plugins", "market"],
    });

    expect(normalizeSidebarNavLayout({ more: ["pending"] })).toEqual({
      pinned: ["tasks"],
      more: ["pending", "routines", "plugins", "market", "usage"],
    });
  });

  test("drops unknown IDs and deduplicates across buckets with pinned winning", () => {
    expect(
      normalizeSidebarNavLayout({
        pinned: ["tasks", "bogus", "tasks", "plugins"],
        more: ["plugins", "unknown", "usage", "usage"],
      }),
    ).toEqual({
      pinned: ["tasks", "plugins", "pending"],
      more: ["usage", "routines", "market"],
    });
  });

  test("preserves valid empty pinned or empty more buckets, but restores both-empty", () => {
    expect(
      normalizeSidebarNavLayout({
        pinned: [],
        more: ["pending", "tasks", "routines", "plugins", "market", "usage"],
      }),
    ).toEqual({
      pinned: [],
      more: ["pending", "tasks", "routines", "plugins", "market", "usage"],
    });

    expect(
      normalizeSidebarNavLayout({
        pinned: ["pending", "tasks", "routines", "plugins", "market", "usage"],
        more: [],
      }),
    ).toEqual({
      pinned: ["pending", "tasks", "routines", "plugins", "market", "usage"],
      more: [],
    });

    expect(normalizeSidebarNavLayout({ pinned: [], more: [] })).toEqual(
      DEFAULT_SIDEBAR_NAV_LAYOUT,
    );
  });
});

describe("moveSidebarNavItem", () => {
  test("reorders items within pinned and within more purely", () => {
    const start = {
      pinned: ["pending", "tasks"] as SidebarUtilityNavId[],
      more: ["routines", "plugins", "market", "usage"] as SidebarUtilityNavId[],
    };
    const snapshot = {
      pinned: [...start.pinned],
      more: [...start.more],
    };

    const reorderedPinned = moveSidebarNavItem(start, "tasks", "pinned", 0);
    expect(reorderedPinned).toEqual({
      pinned: ["tasks", "pending"],
      more: ["routines", "plugins", "market", "usage"],
    });
    expect(start).toEqual(snapshot);

    const reorderedMore = moveSidebarNavItem(
      reorderedPinned,
      "usage",
      "more",
      1,
    );
    expect(reorderedMore).toEqual({
      pinned: ["tasks", "pending"],
      more: ["routines", "usage", "plugins", "market"],
    });
  });

  test("moves items between pinned and more, supporting empty buckets and clamped indexes", () => {
    const start = {
      pinned: ["pending", "tasks"] as SidebarUtilityNavId[],
      more: ["routines", "plugins", "market", "usage"] as SidebarUtilityNavId[],
    };

    const pinnedToMore = moveSidebarNavItem(start, "tasks", "more", 1);
    expect(pinnedToMore).toEqual({
      pinned: ["pending"],
      more: ["routines", "tasks", "plugins", "market", "usage"],
    });

    const emptyPinned = moveSidebarNavItem(pinnedToMore, "pending", "more", 0);
    expect(emptyPinned).toEqual({
      pinned: [],
      more: ["pending", "routines", "tasks", "plugins", "market", "usage"],
    });

    const restoredPinned = moveSidebarNavItem(
      emptyPinned,
      "plugins",
      "pinned",
      -3,
    );
    expect(restoredPinned).toEqual({
      pinned: ["plugins"],
      more: ["pending", "routines", "tasks", "market", "usage"],
    });

    // Empty the more bucket completely and then move an item back into more
    let allPinned = restoredPinned;
    for (const id of [...allPinned.more]) {
      allPinned = moveSidebarNavItem(allPinned, id, "pinned", 99);
    }
    expect(allPinned.more).toEqual([]);
    expect(allPinned.pinned).toHaveLength(6);

    const backToMore = moveSidebarNavItem(allPinned, "usage", "more", 0);
    expect(backToMore.more).toEqual(["usage"]);
    expect(backToMore.pinned).toHaveLength(5);
  });
});

describe("normalizeRightTabOrder & moveRightTab", () => {
  test("handles malformed JSON, non-array, empty array, unknown IDs, duplicates, and missing IDs", () => {
    expect(normalizeRightTabOrder(null)).toEqual(DEFAULT_RIGHT_TAB_ORDER);
    expect(normalizeRightTabOrder("{bad")).toEqual(DEFAULT_RIGHT_TAB_ORDER);
    expect(normalizeRightTabOrder({ a: 1 })).toEqual(DEFAULT_RIGHT_TAB_ORDER);
    expect(normalizeRightTabOrder([])).toEqual(DEFAULT_RIGHT_TAB_ORDER);
    expect(
      normalizeRightTabOrder(
        JSON.stringify(["terminal", "invalid", "terminal", "files"]),
      ),
    ).toEqual([
      "terminal",
      "files",
      "members",
      "pending",
      "tasks",
      "artifacts",
    ]);
  });

  test("moves first->last, last->first, middle swaps, and no-op moves without mutating input", () => {
    const start: RightTabId[] = [
      "members",
      "pending",
      "tasks",
      "artifacts",
      "files",
      "terminal",
    ];
    const snapshot = [...start];

    const firstToLast = moveRightTab(start, "members", 4);
    expect(firstToLast).toEqual([
      "pending",
      "tasks",
      "artifacts",
      "files",
      "members",
      "terminal",
    ]);
    expect(start).toEqual(snapshot);

    const lastToFirst = moveRightTab(firstToLast, "members", 0);
    expect(lastToFirst).toEqual(DEFAULT_RIGHT_TAB_ORDER);
    expect(isDefaultRightTabOrder(lastToFirst)).toBe(true);

    const middleSwap = moveRightTab(start, "files", 1);
    expect(middleSwap).toEqual([
      "members",
      "files",
      "pending",
      "tasks",
      "artifacts",
      "terminal",
    ]);
    expect(isDefaultRightTabOrder(middleSwap)).toBe(false);

    const noOp = moveRightTab(start, "artifacts", 3);
    expect(noOp).toEqual(start);
  });

  test("checks isDefaultSidebarNavLayout accurately", () => {
    expect(
      isDefaultSidebarNavLayout({
        pinned: ["pending", "tasks"],
        more: ["routines", "plugins", "market", "usage"],
      }),
    ).toBe(true);
    expect(
      isDefaultSidebarNavLayout({
        pinned: ["tasks", "pending"],
        more: ["routines", "plugins", "market", "usage"],
      }),
    ).toBe(false);
  });
});

describe("synchronous drop target math helpers", () => {
  test("resolveSidebarNavDrop handles pinned reorder, More header target, expanded More slots, and promotion out of More", () => {
    const layout = {
      pinned: ["pending", "tasks"] as SidebarUtilityNavId[],
      more: ["routines", "plugins", "market", "usage"] as SidebarUtilityNavId[],
    };
    const pinnedFrames = new Map<SidebarUtilityNavId, Bounds>([
      ["pending", box(0, 0, 216, 26)],
      ["tasks", box(0, 27, 216, 26)],
    ]);
    const moreHeaderFrame = box(0, 54, 216, 26);
    const moreListFrame = box(0, 81, 216, 108);
    const moreFrames = new Map<SidebarUtilityNavId, Bounds>([
      ["routines", box(8, 0, 208, 26)],
      ["plugins", box(8, 27, 208, 26)],
      ["market", box(8, 54, 208, 26)],
      ["usage", box(8, 81, 208, 26)],
    ]);

    // Drag pending past tasks midpoint (27 + 13 = 40) -> reorder to index 1
    const swapPinned = resolveSidebarNavDrop({
      layout,
      draggedId: "pending",
      sourceBucket: "pinned",
      pointerY: 45,
      moreOpen: false,
      pinnedFrames,
      moreHeaderFrame,
      moreListFrame: null,
      moreFrames,
    });
    expect(swapPinned).toMatchObject({
      bucket: "pinned",
      targetIndex: 1,
      overMoreHeader: false,
      isNoOp: false,
    });

    // Drag tasks onto More header (54..80) -> overMoreHeader: true, target bucket "more"
    const ontoMore = resolveSidebarNavDrop({
      layout,
      draggedId: "tasks",
      sourceBucket: "pinned",
      pointerY: 66,
      moreOpen: false,
      pinnedFrames,
      moreHeaderFrame,
      moreListFrame: null,
      moreFrames,
    });
    expect(ontoMore).toMatchObject({
      bucket: "more",
      targetIndex: 0,
      overMoreHeader: true,
      isNoOp: false,
    });

    // Drag tasks past More header into expanded More between plugins & usage
    const intoExpandedMore = resolveSidebarNavDrop({
      layout,
      draggedId: "tasks",
      sourceBucket: "pinned",
      pointerY: 81 + 54 + 5, // inside top half of usage -> slotIndex 2
      moreOpen: true,
      pinnedFrames,
      moreHeaderFrame,
      moreListFrame,
      moreFrames,
    });
    expect(intoExpandedMore).toMatchObject({
      bucket: "more",
      targetIndex: 2,
      overMoreHeader: false,
      indented: true,
      isNoOp: false,
    });

    // Drag plugins upward above More midpoint -> promote into pinned
    const promoteOut = resolveSidebarNavDrop({
      layout,
      draggedId: "plugins",
      sourceBucket: "more",
      pointerY: 10,
      moreOpen: true,
      pinnedFrames,
      moreHeaderFrame,
      moreListFrame,
      moreFrames,
    });
    expect(promoteOut).toMatchObject({
      bucket: "pinned",
      targetIndex: 0,
      isNoOp: false,
    });

    // Empty pinned promotion works when dragging out of More
    const promoteEmptyPinned = resolveSidebarNavDrop({
      layout: {
        pinned: [],
        more: ["pending", "tasks", "routines", "plugins", "market", "usage"],
      },
      draggedId: "plugins",
      sourceBucket: "more",
      pointerY: 5,
      moreOpen: true,
      pinnedFrames: new Map(),
      moreHeaderFrame: box(0, 0, 216, 26),
      moreListFrame: box(0, 27, 216, 134),
      moreFrames,
    });
    expect(promoteEmptyPinned).toMatchObject({
      bucket: "pinned",
      targetIndex: 0,
      isNoOp: false,
    });
  });

  test("resolveHorizontalTabDrop detects no-ops and computes insertion slots", () => {
    const order: RightTabId[] = [
      "members",
      "tasks",
      "artifacts",
      "files",
      "terminal",
    ];
    const frames = new Map<RightTabId, Bounds>([
      ["members", box(12, 10, 40, 24)],
      ["tasks", box(66, 10, 40, 24)],
      ["artifacts", box(120, 10, 46, 24)],
      ["files", box(180, 10, 36, 24)],
      ["terminal", box(230, 10, 52, 24)],
    ]);

    const moveToFirst = resolveHorizontalTabDrop({
      order,
      draggedId: "terminal",
      pointerX: 18,
      frames,
    });
    expect(moveToFirst).toMatchObject({
      slotIndex: 0,
      targetIndex: 0,
      isNoOp: false,
    });

    const moveRight = resolveHorizontalTabDrop({
      order,
      draggedId: "members",
      pointerX: 195,
      frames,
    });
    expect(moveRight).toMatchObject({
      slotIndex: 3,
      targetIndex: 2,
      isNoOp: false,
    });

    const noOp = resolveHorizontalTabDrop({
      order,
      draggedId: "tasks",
      pointerX: 86,
      frames,
    });
    expect(noOp?.isNoOp).toBe(true);
  });
});
