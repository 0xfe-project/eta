import type { MessageView } from "@eta/client-contracts";
import type { Delivery } from "../src/shared/outbox";
import { expect, test } from "nsh/test";
import {
  HELD_QUEUE_COLLAPSE_THRESHOLD,
  partitionHeldQueue,
} from "../src/shared/held-queue";

const now = 1_700_000_000_000;

function makeHeld(id: string, text = `Held ${id}`): MessageView {
  return {
    id,
    conversationId: "conv-1",
    seq: 1,
    kind: "message",
    author: "user",
    agentId: null,
    text,
    thinking: "",
    status: "done",
    revision: 0,
    mentions: ["fable"],
    rootMessageId: id,
    replyToId: null,
    data: { held: true, woke: ["fable"] },
    createdAt: now,
    updatedAt: now,
  };
}

function makeDelivery(
  id: string,
  options?: { failure?: string; waitsFor?: string[]; landed?: boolean },
): Delivery {
  return {
    message: {
      id,
      text: `Outbox ${id}`,
      attachments: [],
      at: now,
      waitsFor: options?.waitsFor ?? ["fable"],
      ...(options?.failure !== undefined ? { failure: options.failure } : {}),
    },
    waitsFor: options?.waitsFor ?? ["fable"],
    failure: options?.failure,
    landed: options?.landed ?? false,
  };
}

test("partitionHeldQueue handles empty and single-item queues without collapse", () => {
  expect(HELD_QUEUE_COLLAPSE_THRESHOLD).toBe(2);

  for (const expanded of [false, true]) {
    expect(partitionHeldQueue([], [], expanded)).toEqual({
      failed: [],
      queued: [],
      visibleQueued: [],
      queuedCount: 0,
      collapsible: false,
      collapsed: false,
      hiddenCount: 0,
    });
  }

  const h1 = makeHeld("h-1");
  const singleHeld = partitionHeldQueue([h1], [], false);
  expect(singleHeld.queuedCount).toBe(1);
  expect(singleHeld.collapsible).toBe(false);
  expect(singleHeld.collapsed).toBe(false);
  expect(singleHeld.hiddenCount).toBe(0);
  expect(singleHeld.visibleQueued).toEqual([
    { kind: "held", id: "h-1", message: h1, heldIndex: 0 },
  ]);
  expect(singleHeld.failed).toEqual([]);

  const s1 = makeDelivery("s-1");
  const singleSending = partitionHeldQueue([], [s1], false);
  expect(singleSending.queuedCount).toBe(1);
  expect(singleSending.collapsible).toBe(false);
  expect(singleSending.collapsed).toBe(false);
  expect(singleSending.hiddenCount).toBe(0);
  expect(singleSending.visibleQueued).toEqual([
    { kind: "sending", id: "s-1", delivery: s1 },
  ]);
});

test("partitionHeldQueue auto-collapses at 2+ queued items and preserves order when expanded", () => {
  const h1 = makeHeld("h-1");
  const h2 = makeHeld("h-2");
  const s1 = makeDelivery("s-1");
  const s2 = makeDelivery("s-2");

  // 2 held items
  const twoHeldCollapsed = partitionHeldQueue([h1, h2], [], false);
  expect(twoHeldCollapsed.queuedCount).toBe(2);
  expect(twoHeldCollapsed.collapsible).toBe(true);
  expect(twoHeldCollapsed.collapsed).toBe(true);
  expect(twoHeldCollapsed.hiddenCount).toBe(1);
  expect(twoHeldCollapsed.visibleQueued).toEqual([
    { kind: "held", id: "h-1", message: h1, heldIndex: 0 },
  ]);

  const twoHeldExpanded = partitionHeldQueue([h1, h2], [], true);
  expect(twoHeldExpanded.collapsible).toBe(true);
  expect(twoHeldExpanded.collapsed).toBe(false);
  expect(twoHeldExpanded.hiddenCount).toBe(0);
  expect(twoHeldExpanded.visibleQueued).toEqual([
    { kind: "held", id: "h-1", message: h1, heldIndex: 0 },
    { kind: "held", id: "h-2", message: h2, heldIndex: 1 },
  ]);

  // 1 held + 1 non-failed sending
  const mixedCollapsed = partitionHeldQueue([h1], [s1], false);
  expect(mixedCollapsed.queuedCount).toBe(2);
  expect(mixedCollapsed.collapsible).toBe(true);
  expect(mixedCollapsed.collapsed).toBe(true);
  expect(mixedCollapsed.hiddenCount).toBe(1);
  expect(mixedCollapsed.visibleQueued).toEqual([
    { kind: "held", id: "h-1", message: h1, heldIndex: 0 },
  ]);

  const mixedExpanded = partitionHeldQueue([h1], [s1], true);
  expect(mixedExpanded.collapsed).toBe(false);
  expect(mixedExpanded.hiddenCount).toBe(0);
  expect(mixedExpanded.visibleQueued).toEqual([
    { kind: "held", id: "h-1", message: h1, heldIndex: 0 },
    { kind: "sending", id: "s-1", delivery: s1 },
  ]);

  // 0 held + 2 non-failed sending
  const twoSendingCollapsed = partitionHeldQueue([], [s1, s2], false);
  expect(twoSendingCollapsed.queuedCount).toBe(2);
  expect(twoSendingCollapsed.collapsible).toBe(true);
  expect(twoSendingCollapsed.collapsed).toBe(true);
  expect(twoSendingCollapsed.hiddenCount).toBe(1);
  expect(twoSendingCollapsed.visibleQueued).toEqual([
    { kind: "sending", id: "s-1", delivery: s1 },
  ]);
});

test("partitionHeldQueue keeps failed deliveries always visible and excluded from collapse threshold", () => {
  const h1 = makeHeld("h-1");
  const h2 = makeHeld("h-2");
  const h3 = makeHeld("h-3");
  const s1 = makeDelivery("s-1");
  const f1 = makeDelivery("f-1", { failure: "Network error" });
  const f2 = makeDelivery("f-2", { failure: "Timed out" });

  // 1 held + 1 failed -> NOT collapsible, both held and failed visible
  const oneHeldOneFailed = partitionHeldQueue([h1], [f1], false);
  expect(oneHeldOneFailed.failed).toEqual([f1]);
  expect(oneHeldOneFailed.queuedCount).toBe(1);
  expect(oneHeldOneFailed.collapsible).toBe(false);
  expect(oneHeldOneFailed.collapsed).toBe(false);
  expect(oneHeldOneFailed.hiddenCount).toBe(0);

  // 0 held + 2 failed -> NOT collapsible, both failed visible
  const onlyFailed = partitionHeldQueue([], [f1, f2], false);
  expect(onlyFailed.failed).toEqual([f1, f2]);
  expect(onlyFailed.queuedCount).toBe(0);
  expect(onlyFailed.collapsible).toBe(false);
  expect(onlyFailed.collapsed).toBe(false);
  expect(onlyFailed.hiddenCount).toBe(0);
  expect(onlyFailed.visibleQueued).toEqual([]);

  // 3 held + 1 non-failed sending + 2 failed sending
  const mixedCollapsed = partitionHeldQueue([h1, h2, h3], [f1, s1, f2], false);
  expect(mixedCollapsed.failed).toEqual([f1, f2]);
  expect(mixedCollapsed.queuedCount).toBe(4);
  expect(mixedCollapsed.collapsible).toBe(true);
  expect(mixedCollapsed.collapsed).toBe(true);
  expect(mixedCollapsed.hiddenCount).toBe(3);
  expect(mixedCollapsed.visibleQueued).toEqual([
    { kind: "held", id: "h-1", message: h1, heldIndex: 0 },
  ]);

  const mixedExpanded = partitionHeldQueue([h1, h2, h3], [f1, s1, f2], true);
  expect(mixedExpanded.failed).toEqual([f1, f2]);
  expect(mixedExpanded.queuedCount).toBe(4);
  expect(mixedExpanded.collapsible).toBe(true);
  expect(mixedExpanded.collapsed).toBe(false);
  expect(mixedExpanded.hiddenCount).toBe(0);
  expect(mixedExpanded.visibleQueued).toEqual([
    { kind: "held", id: "h-1", message: h1, heldIndex: 0 },
    { kind: "held", id: "h-2", message: h2, heldIndex: 1 },
    { kind: "held", id: "h-3", message: h3, heldIndex: 2 },
    { kind: "sending", id: "s-1", delivery: s1 },
  ]);
});
