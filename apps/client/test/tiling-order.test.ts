import type { ConversationSummary } from "@eta/client-contracts";
import { describe, expect, test } from "nsh/test";
import {
  bumpUserActivity,
  orderOpenTilingIds,
  reconcileTilingActivity,
  sortTilingGroups,
} from "../src/shared/tiling-order";

function makeGroup(
  id: string,
  opts: {
    lastMessageAt?: number;
    updatedAt?: number;
    status?: "idle" | "working";
  } = {},
): ConversationSummary {
  return {
    id,
    name: id,
    kind: "group",
    archived: false,
    updatedAt: opts.updatedAt ?? 100,
    lastMessageAt: opts.lastMessageAt ?? 100,
    participants: [
      {
        agentId: "a1",
        status: opts.status ?? "idle",
      } as ConversationSummary["participants"][number],
    ],
  } as ConversationSummary;
}

describe("tiling-order", () => {
  test("bumps a group to the front when its agent finishes replying (working -> idle)", () => {
    const g1 = makeGroup("g1", {
      lastMessageAt: 200,
      updatedAt: 200,
      status: "idle",
    });
    const g2 = makeGroup("g2", {
      lastMessageAt: 150,
      updatedAt: 150,
      status: "working",
    });

    const snap1 = reconcileTilingActivity({}, [g1, g2], 1000);
    expect(sortTilingGroups([g1, g2], snap1).map((g) => g.id)).toEqual([
      "g1",
      "g2",
    ]);

    // g2's agent finishes replying at t=2000
    const g2Done = makeGroup("g2", {
      lastMessageAt: 2000,
      updatedAt: 2000,
      status: "idle",
    });
    const snap2 = reconcileTilingActivity(snap1, [g1, g2Done], 2000);
    expect(sortTilingGroups([g1, g2Done], snap2).map((g) => g.id)).toEqual([
      "g2",
      "g1",
    ]);
  });

  test("bumps a group when the user sends a message", () => {
    const g1 = makeGroup("g1", { lastMessageAt: 200, updatedAt: 200 });
    const g2 = makeGroup("g2", { lastMessageAt: 100, updatedAt: 100 });
    const snap1 = reconcileTilingActivity({}, [g1, g2], 1000);
    const snap2 = bumpUserActivity(snap1, "g2", 3000);
    expect(sortTilingGroups([g1, g2], snap2).map((g) => g.id)).toEqual([
      "g2",
      "g1",
    ]);
  });

  test("keeps focused tile anchored at index 0 while bubbling newly finished replies right beside it", () => {
    const g1 = makeGroup("g1", { lastMessageAt: 500, updatedAt: 500 });
    const g2 = makeGroup("g2", { lastMessageAt: 400, updatedAt: 400 });
    const g3 = makeGroup("g3", {
      lastMessageAt: 300,
      updatedAt: 300,
      status: "working",
    });

    const snap1 = reconcileTilingActivity({}, [g1, g2, g3], 1000);
    const g3Done = makeGroup("g3", {
      lastMessageAt: 5000,
      updatedAt: 5000,
      status: "idle",
    });
    const snap2 = reconcileTilingActivity(snap1, [g1, g2, g3Done], 5000);

    const ordered = orderOpenTilingIds({
      openIds: ["g1", "g2", "g3"],
      groups: [g1, g2, g3Done],
      activity: snap2,
      focusedId: "g2",
    });
    expect(ordered).toEqual(["g2", "g3", "g1"]);
  });
});
