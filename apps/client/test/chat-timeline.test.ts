import type { MessageView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  channelMarkOf,
  filterHeldMessages,
  filterTimelineMessages,
  isHiddenTimelineMessage,
  isSystemNotice,
  systemNoticeText,
  visibleQueueMessages,
  visibleTimelineRows,
} from "../src/shared/chat-timeline";
import { latestWindow } from "../src/shared/history-window";
import { keptMessages } from "../src/shared/kept-messages";

function msg(overrides: Partial<MessageView> = {}): MessageView {
  return {
    id: "m1",
    conversationId: "conv-1",
    seq: 1,
    kind: "message",
    author: "user",
    agentId: null,
    text: "hello",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

test("filterHeldMessages suppresses held rows and agent replies under them", () => {
  const heldRow = msg({ id: "u-held", seq: 2, author: "user", text: "queued" });
  const rows = [
    msg({ id: "u1", seq: 1, author: "user", text: "visible" }),
    heldRow,
    msg({
      id: "a-held-root",
      seq: 3,
      author: "agent",
      agentId: "ada",
      rootMessageId: "u-held",
      text: "",
    }),
    msg({
      id: "a-held-reply",
      seq: 4,
      author: "agent",
      agentId: "bob",
      replyToId: "u-held",
      text: "",
    }),
    msg({
      id: "a-ok",
      seq: 5,
      author: "agent",
      agentId: "ada",
      rootMessageId: "u1",
      text: "done",
    }),
  ];

  expect(filterHeldMessages(rows, [heldRow]).map((m) => m.id)).toEqual([
    "u1",
    "a-ok",
  ]);
});

test("filterTimelineMessages and visibleTimelineRows hide captain outcomes and held rows", () => {
  const heldRow = msg({ id: "u-held", seq: 2, author: "user" });
  const outcomeRow = msg({
    id: "sys-outcome",
    seq: 3,
    author: "system",
    kind: "message",
    text: "Captain outcome context",
    data: {
      captainOutcome: {
        operationId: "op-1",
        kind: "create_group",
        status: "confirmed",
      },
    },
  });
  const noticeRow = msg({
    id: "sys-steward",
    seq: 4,
    author: "system",
    kind: "system",
    text: "Ada is now the steward.",
    data: { event: "steward", to: "ada" },
  });
  const userRow = msg({ id: "u1", seq: 1, author: "user", text: "hi" });
  const agentRow = msg({
    id: "a1",
    seq: 5,
    author: "agent",
    agentId: "ada",
    text: "hey",
  });

  expect(isHiddenTimelineMessage(outcomeRow)).toBe(true);
  expect(isHiddenTimelineMessage(noticeRow)).toBe(false);

  const all = [userRow, heldRow, outcomeRow, noticeRow, agentRow];
  expect(filterTimelineMessages(all, [heldRow]).map((m) => m.id)).toEqual([
    "u1",
    "sys-steward",
    "a1",
  ]);
  expect(
    visibleTimelineRows(latestWindow, all, [heldRow]).map((m) => m.id),
  ).toEqual(["u1", "sys-steward", "a1"]);
});

test("visibleQueueMessages hides captain messages and agent notices", () => {
  const userQueued = msg({ id: "q1", author: "user", text: "wait" });
  const captainQueued = msg({ id: "q2", author: "captain", text: "assign" });
  const outcomeQueued = msg({
    id: "q3",
    author: "system",
    kind: "message",
    data: {
      captainOutcome: {
        operationId: "op-1",
        kind: "create_group",
        status: "confirmed",
      },
    },
  });
  const reviewQueued = msg({
    id: "q4",
    author: "system",
    kind: "message",
    text: "<captain-review>check</captain-review>",
  });

  expect(
    visibleQueueMessages([
      userQueued,
      captainQueued,
      outcomeQueued,
      reviewQueued,
    ]).map((m) => m.id),
  ).toEqual(["q1"]);
});

test("isSystemNotice distinguishes notices from proposals and regular messages", () => {
  const notice = msg({
    kind: "system",
    author: "system",
    data: { event: "captain_created" },
  });
  const proposal = msg({
    kind: "system",
    author: "system",
    data: {
      event: "captain_proposal",
      kind: "create_group",
      operationId: "op-1",
      proposal: { name: "g" },
    },
  });
  const regular = msg({ kind: "message", author: "agent" });

  expect(isSystemNotice(notice)).toBe(true);
  expect(isSystemNotice(proposal)).toBe(false);
  expect(isSystemNotice(regular)).toBe(false);
});

test("systemNoticeText formats known events with live agent names and fallback", () => {
  const names: Record<string, string> = { ada: "Ada", bob: "Bob" };
  const resolve = (id: string) => names[id];

  expect(
    systemNoticeText(
      msg({ kind: "system", data: { event: "steward", to: "ada" } }),
      resolve,
    ),
  ).toBe("Ada is now the steward.");
  expect(
    systemNoticeText(
      msg({
        kind: "system",
        data: { event: "steward", to: "bob", from: "ada" },
      }),
      resolve,
    ),
  ).toBe("Bob is now the steward, taking over from Ada.");
  expect(
    systemNoticeText(
      msg({ kind: "system", data: { event: "steward", from: "missing" } }),
      resolve,
    ),
  ).toBe("Deleted agent is no longer the steward.");
  expect(
    systemNoticeText(
      msg({ kind: "system", data: { event: "captain_created" } }),
      resolve,
    ),
  ).toBe("Created by Captain");
  expect(
    systemNoticeText(
      msg({ kind: "system", text: "Custom host notice", data: {} }),
      resolve,
    ),
  ).toBe("Custom host notice");
});

test("channelMarkOf extracts valid channel marks only from system author", () => {
  const channelMsg = msg({
    author: "system",
    kind: "message",
    data: {
      channel: {
        channelId: "ch-1",
        platform: "telegram",
        senderId: "42",
        senderName: "Ada",
      },
    },
  });
  const nonSystem = msg({
    author: "user",
    data: channelMsg.data,
  });

  expect(channelMarkOf(channelMsg)?.channelId).toBe("ch-1");
  expect(channelMarkOf(nonSystem)).toBeUndefined();
});

test("keptMessages preserves object identity for unchanged rows", () => {
  const keep = keptMessages();
  const a1 = msg({ id: "a", seq: 1, text: "one" });
  const b1 = msg({ id: "b", seq: 2, text: "two" });
  const first = keep([a1, b1]);

  const a2 = msg({ id: "a", seq: 1, text: "one" });
  const b2 = msg({ id: "b", seq: 2, text: "two edited" });
  const second = keep([a2, b2]);

  expect(second[0]).toBe(first[0]);
  expect(second[1]).not.toBe(first[1]);
});
