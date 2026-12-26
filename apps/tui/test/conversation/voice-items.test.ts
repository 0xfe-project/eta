/**
 * The rows that someone other than the user or a member's reply wrote, and what the queue above
 * the input says for a message waiting its turn.
 */
import type { MessageView } from "@eta/client-contracts";
import type { TranscriptItem } from "../../src/ext/conversation/contract";
import type { ItemsInput } from "../../src/ext/conversation/model/items";
import { describe, expect, it } from "vitest";
import { transcriptItems } from "../../src/ext/conversation/model/items";
import { queuedLine } from "../../src/ext/conversation/model/voices";

const ADA = { id: "agent-ada-0001", name: "Ada" };
const BEN = { id: "agent-ben-0002", name: "Ben" };
const CAPTAIN = { id: "agent-cap-0003", name: "Captain" };

let seq = 0;
function row(fields: Partial<MessageView>): MessageView {
  seq += 1;
  return {
    id: `v${seq}`,
    conversationId: "c1",
    seq,
    kind: "message",
    author: "system",
    agentId: null,
    text: "",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: 0,
    updatedAt: 0,
    ...fields,
  };
}

function items(input: Partial<ItemsInput>): TranscriptItem[] {
  return transcriptItems({
    rows: [],
    members: [],
    agents: [ADA, BEN, CAPTAIN],
    kind: "group",
    sessions: new Map(),
    locale: "en",
    ...input,
  });
}

const one = (r: MessageView, input: Partial<ItemsInput> = {}) =>
  items({ rows: [r], ...input });

const mark = (fields: Record<string, unknown> = {}) => ({
  channelId: "ch1",
  platform: "telegram",
  senderId: "42",
  senderName: "Ann Lee",
  ...fields,
});

const channelRow = (
  text: string,
  markFields: Record<string, unknown> = {},
  data: Record<string, unknown> = {},
) => row({ text, data: { channel: mark(markFields), ...data } });

const HEADER = '> telegram · account My bot · from "Ann Lee"';

const file = (id: string, name: string, size = 1024) => ({
  id,
  name,
  contentType: "text/plain",
  size,
});

describe("a channel message", () => {
  it("is from its sender on its platform, without the host's header line", () => {
    const r = channelRow(`${HEADER}\n\nhello\n\n**not** bold`);
    expect(one(r)).toEqual([
      {
        kind: "voice",
        key: r.id,
        name: "Ann Lee",
        source: "Telegram",
        text: "hello\n\n**not** bold",
        markdown: false,
        attachments: [],
      },
    ]);
  });

  it("has no body when only the header is there, and keeps its pictures", () => {
    const r = channelRow(HEADER, {}, { attachments: [file("a", "p.jpg")] });
    expect(one(r)).toMatchObject([
      { kind: "voice", text: "", attachments: [{ name: "p.jpg" }] },
    ]);
  });

  it("keeps a quote the sender wrote below the host's line", () => {
    const r = channelRow(`${HEADER}\n\n> quoted\n\nreply`);
    expect(one(r)).toMatchObject([{ text: "> quoted\n\nreply" }]);
  });

  it.each([
    ["the name is the id", { senderName: "42" }],
    ["the name is empty", { senderName: "" }],
    ["the name is blank", { senderName: "  " }],
  ])("is from the platform alone when %s", (_, fields) => {
    const r = channelRow(`${HEADER}\n\nhi`, fields);
    expect(one(r)).toMatchObject([{ name: "Telegram", source: undefined }]);
  });

  it("names the platform in the reader's language, and one it does not know by its id", () => {
    const r = channelRow(`${HEADER}\n\nhi`, { platform: "weixin" });
    expect(one(r, { locale: "zh" })).toMatchObject([{ source: "微信" }]);
    expect(one(r, { locale: "en" })).toMatchObject([{ source: "WeChat" }]);
    const plugin = channelRow(`${HEADER}\n\nhi`, { platform: "mychat" });
    expect(one(plugin)).toMatchObject([{ source: "mychat" }]);
  });

  it("without a mark the host did not write is a line of its own", () => {
    const r = row({ text: "a host note", data: { channel: { platform: 1 } } });
    expect(one(r)).toEqual([
      { kind: "notice", key: r.id, tone: "muted", text: "a host note" },
    ]);
  });
});

const inbound = (fields: Record<string, unknown> = {}) =>
  row({
    text: "Cross-group request from Ada… prompt for the agent",
    data: {
      groupCoordinationInbound: {
        requestId: "r1",
        mode: "steward",
        fromConversationId: "g2",
        fromConversationName: "Release",
        fromAgentId: ADA.id,
        fromAgentName: "Ada (then)",
        hopDepth: 1,
        requestText: "Please check the build",
        targetHint: "Ben",
        contextText: "It fails on Windows",
        ...fields,
      },
    },
  });

describe("another group's request", () => {
  it("is from the asking agent and names the group, with the request, target and context", () => {
    const r = inbound();
    expect(one(r)).toEqual([
      {
        kind: "voice",
        key: r.id,
        name: "Ada",
        source: "from Release",
        text: "Please check the build\n\nTarget: Ben\n\nIt fails on Windows",
        markdown: true,
        attachments: [],
      },
    ]);
  });

  it("uses the name the row carries for an agent that is gone, and speaks Chinese", () => {
    const r = inbound({ targetHint: null, contextText: undefined });
    expect(one(r, { agents: [], locale: "zh" })).toMatchObject([
      {
        name: "Ada (then)",
        source: "来自 Release",
        text: "Please check the build",
      },
    ]);
  });

  it("is drawn in Captain's conversation the same way", () => {
    const r = inbound({ mode: "captain" });
    expect(one(r, { kind: "captain" as never })).toMatchObject([
      { kind: "voice", name: "Ada", source: "from Release" },
    ]);
  });
});

const stewardResolution = (status: string) =>
  row({
    text: "The build passes now.",
    data: {
      groupCoordinationResolution: {
        requestId: "r1",
        mode: "steward",
        status,
        fromConversationId: "g2",
        fromConversationName: "Ops",
        fromAgentId: BEN.id,
        fromAgentName: "Ben (then)",
        toAgentId: ADA.id,
      },
    },
  });

describe("a steward's answer to a request", () => {
  it.each([
    ["resolved", "en", "reply from Ops"],
    ["declined", "en", "declined from Ops"],
    ["resolved", "zh", "来自 Ops 的答复"],
    ["declined", "zh", "来自 Ops 的婉拒"],
  ] as const)("%s in %s says %s", (status, locale, source) => {
    const r = stewardResolution(status);
    expect(one(r, { locale })).toEqual([
      {
        kind: "voice",
        key: r.id,
        name: "Ben",
        source,
        text: "The build passes now.",
        markdown: true,
        attachments: [],
      },
    ]);
  });

  it("names the one who answered from the row when the agent is gone", () => {
    expect(one(stewardResolution("resolved"), { agents: [] })).toMatchObject([
      { name: "Ben (then)" },
    ]);
  });
});

const captain = (fields: Partial<MessageView>) =>
  row({ author: "captain", agentId: CAPTAIN.id, ...fields });

const captainResolution = (status: string) =>
  captain({
    text: "Ops will take it.",
    data: {
      captainRequestResolution: {
        requestId: "r1",
        status,
        toAgentId: ADA.id,
        toAgentName: "Ada (then)",
      },
    },
  });

describe("what Captain says in a group", () => {
  it("is from Captain, as markdown", () => {
    const r = captain({ text: "**Release** freezes today.", data: {} });
    expect(one(r)).toEqual([
      {
        kind: "voice",
        key: r.id,
        name: "Captain",
        source: undefined,
        text: "**Release** freezes today.",
        markdown: true,
        attachments: [],
      },
    ]);
  });

  it("is so for an assignment too, which is not a task card", () => {
    const r = captain({
      text: "Please discuss the release.",
      data: { captainAssignmentId: "a5", captainRound: 1 },
    });
    expect(one(r)).toMatchObject([
      { kind: "voice", text: "Please discuss the release." },
    ]);
  });

  it("uses Captain's own name and says it is Captain", () => {
    const r = captain({ text: "hi" });
    expect(one(r, { agents: [{ id: CAPTAIN.id, name: "Kit" }] })).toMatchObject(
      [{ name: "Kit", source: "Captain" }],
    );
  });

  it("is Captain when the agents list does not have it", () => {
    expect(one(captain({ text: "hi" }), { agents: [] })).toMatchObject([
      { name: "Captain", source: undefined },
    ]);
  });

  it.each([
    ["resolved", "en", "reply to Ada"],
    ["declined", "en", "declined Ada"],
    ["resolved", "zh", "答复 Ada"],
    ["declined", "zh", "婉拒 Ada"],
  ] as const)(
    "answering a request, %s in %s, says %s",
    (status, locale, source) => {
      expect(one(captainResolution(status), { locale })).toMatchObject([
        { name: "Captain", source, text: "Ops will take it." },
      ]);
    },
  );

  it("says who from when Captain has its own name, and the row's name for a gone asker", () => {
    expect(
      one(captainResolution("resolved"), {
        agents: [{ id: CAPTAIN.id, name: "Kit" }],
      }),
    ).toMatchObject([{ name: "Kit", source: "Captain · reply to Ada (then)" }]);
  });

  it("that carries a running reply's steps is drawn as a reply", () => {
    const r = captain({
      status: "done",
      text: "done it",
      data: {
        activity: [
          {
            id: "t1",
            type: "tool",
            name: "bash",
            args: { command: "ls" },
            status: "done",
            output: "a",
          },
        ],
      },
    });
    expect(one(r).map((item) => item.kind)).toEqual(["tool", "text"]);
  });

  it("that is still running is drawn as a reply, with the author frame in a group", () => {
    const r = captain({ status: "working" });
    expect(
      one(r, {
        members: [
          { agentId: ADA.id, sessionId: null, lastSeq: 0, status: "idle" },
          { agentId: BEN.id, sessionId: null, lastSeq: 0, status: "idle" },
        ],
      }).map((item) => item.kind),
    ).toEqual(["author", "notice"]);
  });

  it("with files lists them with the words", () => {
    const r = captain({
      text: "the plan",
      data: { attachments: [file("p", "plan.md")] },
    });
    expect(one(r)).toMatchObject([
      { kind: "voice", text: "the plan", attachments: [{ name: "plan.md" }] },
    ]);
  });
});

describe("rows that stay out of the transcript", () => {
  const hidden: [string, MessageView][] = [
    [
      "a proposal's outcome",
      row({
        text: "outcome",
        data: { captainOutcome: { operationId: "o", kind: "k" } },
      }),
    ],
    ["a watch wake", row({ text: "woke", data: { event: "watch_wake" } })],
    [
      "a review prompt",
      row({ text: "review", data: { captainReview: { reviewIds: ["1"] } } }),
    ],
    [
      "a task draft decision",
      row({
        kind: "system",
        text: "The user decided on the task draft",
        data: { event: "task_draft_decided" },
      }),
    ],
    [
      "a routine draft decision",
      row({
        kind: "system",
        text: "The user decided on the routine draft",
        data: { event: "routine_draft_decided" },
      }),
    ],
  ];
  it.each(hidden)("%s is not drawn", (_, r) => {
    expect(one(r)).toEqual([]);
  });
});

describe("the queue line of a held message", () => {
  const line = (r: MessageView, locale: "en" | "zh" = "en") =>
    queuedLine(r, [ADA], locale);

  it("names the channel sender and shows their first line, not the host's header", () => {
    const r = channelRow(`${HEADER}\n\nfirst\nsecond`, {}, { held: true });
    expect(line(r)).toBe("‹ Ann Lee · Telegram: first");
  });

  it("names the platform alone when the sender has no name", () => {
    const r = channelRow(`${HEADER}\n\nhi`, { senderName: "42" });
    expect(line(r)).toBe("‹ Telegram: hi");
  });

  it("shows the files of a message with no words", () => {
    const r = channelRow(
      HEADER,
      {},
      {
        attachments: [file("a", "p.jpg"), file("b", "q.jpg")],
      },
    );
    expect(line(r)).toBe("‹ Ann Lee · Telegram: [file] p.jpg, q.jpg");
    const mine = row({
      author: "user",
      data: { attachments: [file("a", "p.jpg")] },
    });
    expect(line(mine, "zh")).toBe("[文件] p.jpg");
  });

  it("is the user's first line for the user's own message", () => {
    expect(line(row({ author: "user", text: "do it\nthen" }))).toBe("do it");
  });
});
