import type { MessageView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  channelMarkOf,
  filterHeldMessages,
  filterTimelineMessages,
  foldConsecutiveAgentCards,
  isCardOnlyMessage,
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
  const draftDecidedRow = msg({
    id: "sys-draft-decided",
    seq: 4.5,
    author: "system",
    kind: "system",
    text: 'The user decided on the task draft "Fix" by Ada: created as task #888.',
    data: { event: "task_draft_decided", decision: "confirm" },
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
  expect(isHiddenTimelineMessage(draftDecidedRow)).toBe(true);
  expect(isHiddenTimelineMessage(noticeRow)).toBe(false);

  const all = [
    userRow,
    heldRow,
    outcomeRow,
    noticeRow,
    draftDecidedRow,
    agentRow,
  ];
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

test("foldConsecutiveAgentCards folds text + N drafts from the same agent", () => {
  const rows = [
    msg({ id: "u1", seq: 1, author: "user", text: "Draft three tasks" }),
    msg({
      id: "a1",
      seq: 2,
      author: "agent",
      agentId: "neon",
      text: "Here are the three drafts:",
    }),
    msg({
      id: "d1",
      seq: 3,
      author: "agent",
      agentId: "neon",
      kind: "task_draft",
      text: "",
      data: { title: "Draft 1" },
    }),
    msg({
      id: "d2",
      seq: 4,
      author: "agent",
      agentId: "neon",
      kind: "task_draft",
      text: "",
      data: { title: "Draft 2" },
    }),
    msg({
      id: "d3",
      seq: 5,
      author: "agent",
      agentId: "neon",
      kind: "task_draft",
      text: "",
      data: { title: "Draft 3" },
    }),
  ];

  const folded = foldConsecutiveAgentCards(rows);
  expect(folded).toHaveLength(2);
  expect(folded[0]?.primary.id).toBe("u1");
  expect(folded[1]?.primary.id).toBe("a1");
  expect(folded[1]?.cardOnly).toBe(false);
  expect(folded[1]?.cardMessages.map((m) => m.id)).toEqual([
    "a1",
    "d1",
    "d2",
    "d3",
  ]);
});

test("foldConsecutiveAgentCards folds text + mixed artifact/task/draft cards", () => {
  const rows = [
    msg({
      id: "a1",
      seq: 1,
      author: "agent",
      agentId: "neon",
      text: "Built the report and created follow-up tasks:",
      data: {
        artifacts: [
          { id: "ref-1", artifactId: "art-1", title: "Report", version: 1 },
        ],
      },
    }),
    msg({
      id: "art-only",
      seq: 2,
      author: "agent",
      agentId: "neon",
      text: "",
      data: {
        artifacts: [
          { id: "ref-2", artifactId: "art-2", title: "Spec", version: 1 },
        ],
      },
    }),
    msg({
      id: "tc1",
      seq: 3,
      author: "agent",
      agentId: "neon",
      kind: "task_card",
      text: "Confirmed task",
      data: { taskId: "task-10" },
    }),
    msg({
      id: "td1",
      seq: 4,
      author: "agent",
      agentId: "neon",
      kind: "task_draft",
      text: "",
      data: { title: "Pending draft" },
    }),
  ];

  const folded = foldConsecutiveAgentCards(rows);
  expect(folded).toHaveLength(1);
  expect(folded[0]?.primary.id).toBe("a1");
  expect(folded[0]?.cardOnly).toBe(false);
  expect(folded[0]?.cardMessages.map((m) => m.id)).toEqual([
    "a1",
    "art-only",
    "tc1",
    "td1",
  ]);
});

test("foldConsecutiveAgentCards groups standalone N drafts without preceding text", () => {
  const rows = [
    msg({ id: "u1", seq: 1, author: "user", text: "Go" }),
    msg({
      id: "d1",
      seq: 2,
      author: "agent",
      agentId: "gold",
      kind: "task_draft",
      text: "",
      data: { title: "Standalone 1" },
    }),
    msg({
      id: "d2",
      seq: 3,
      author: "agent",
      agentId: "gold",
      kind: "task_draft",
      text: "",
      data: { title: "Standalone 2" },
    }),
    msg({
      id: "d3",
      seq: 4,
      author: "agent",
      agentId: "gold",
      kind: "task_card",
      text: "",
      data: { taskId: "task-20" },
    }),
  ];

  const folded = foldConsecutiveAgentCards(rows);
  expect(folded).toHaveLength(2);
  expect(folded[1]?.primary.id).toBe("d1");
  expect(folded[1]?.cardOnly).toBe(true);
  expect(folded[1]?.cardMessages.map((m) => m.id)).toEqual(["d1", "d2", "d3"]);
});

test("foldConsecutiveAgentCards does not merge cards across different agents or boundaries", () => {
  const rows = [
    msg({
      id: "neon-text",
      seq: 1,
      author: "agent",
      agentId: "neon",
      text: "Neon summary",
    }),
    msg({
      id: "gold-draft-1",
      seq: 2,
      author: "agent",
      agentId: "gold",
      kind: "task_draft",
      text: "",
      data: { title: "Gold draft 1" },
    }),
    msg({
      id: "gold-draft-2",
      seq: 3,
      author: "agent",
      agentId: "gold",
      kind: "task_draft",
      text: "",
      data: { title: "Gold draft 2" },
    }),
    msg({
      id: "sys-notice",
      seq: 4,
      author: "system",
      kind: "system",
      text: "Notice",
      data: { event: "captain_created" },
    }),
    msg({
      id: "gold-draft-3",
      seq: 5,
      author: "agent",
      agentId: "gold",
      kind: "task_draft",
      text: "",
      data: { title: "Gold draft after notice" },
    }),
    msg({
      id: "captain-dispatch",
      seq: 6,
      author: "captain",
      agentId: null,
      kind: "message",
      text: "",
      data: { captainAssignmentId: "assign-1", taskId: "task-99" },
    }),
  ];

  const folded = foldConsecutiveAgentCards(rows);
  expect(folded.map((g) => g.primary.id)).toEqual([
    "neon-text",
    "gold-draft-1",
    "sys-notice",
    "gold-draft-3",
    "captain-dispatch",
  ]);
  expect(folded[1]?.cardMessages.map((m) => m.id)).toEqual([
    "gold-draft-1",
    "gold-draft-2",
  ]);
  expect(folded[3]?.cardMessages.map((m) => m.id)).toEqual(["gold-draft-3"]);
  expect(folded[4]?.cardOnly).toBe(true);
});

test("isCardOnlyMessage distinguishes card-only rows from text/process rows", () => {
  const withProcess = msg({
    author: "agent",
    agentId: "neon",
    text: "",
    data: {
      activity: [{ id: "t1", name: "publish_artifact", status: "completed" }],
      process: [{ type: "tool", id: "t1" }],
      artifacts: [{ id: "r1", artifactId: "a1", title: "Art" }],
    },
  });
  expect(isCardOnlyMessage(withProcess)).toBe(false);

  const userWithArtifacts = msg({
    author: "user",
    text: "",
    data: { artifacts: [{ id: "r1", artifactId: "a1", title: "Art" }] },
  });
  expect(isCardOnlyMessage(userWithArtifacts)).toBe(false);
});
