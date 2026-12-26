/**
 * The transcript's items, from a conversation's rows and the live run of each member's session.
 * Pure: every input is built here as the host sends it.
 */
import type {
  AgentMessage,
  MemberView,
  MessageView,
  ViewMessageRow,
} from "@eta/client-contracts";
import type { TranscriptItem } from "../../src/ext/conversation/contract";
import type {
  ItemsInput,
  SessionLive,
} from "../../src/ext/conversation/model/items";
import { describe, expect, it } from "vitest";
import { transcriptItems } from "../../src/ext/conversation/model/items";

const ADA = { id: "agent-ada-0001", name: "Ada" };
const BEN = { id: "agent-ben-0002", name: "Ben" };

let seq = 0;
function row(fields: Partial<MessageView>): MessageView {
  seq += 1;
  return {
    id: `m${seq}`,
    conversationId: "c1",
    seq,
    kind: "message",
    author: "user",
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

const reply = (fields: Partial<MessageView>) =>
  row({ author: "agent", agentId: ADA.id, ...fields });

const member = (fields: Partial<MemberView> = {}): MemberView => ({
  agentId: ADA.id,
  sessionId: "s-ada",
  lastSeq: 0,
  status: "working",
  ...fields,
});

function live(fields: Partial<SessionLive> = {}): SessionLive {
  return {
    rows: [],
    coreStreaming: undefined,
    streamed: undefined,
    progress: new Map(),
    question: undefined,
    unreadable: false,
    ...fields,
  };
}

const userMsg = (text: string): AgentMessage =>
  ({ role: "user", content: text, timestamp: 1 }) as never;
const assistant = (
  timestamp: number,
  content: unknown[],
  extra: Record<string, unknown> = {},
): AgentMessage =>
  ({ role: "assistant", content, timestamp, ...extra }) as never;
const toolResult = (
  toolCallId: string,
  text: string,
  isError = false,
): AgentMessage =>
  ({
    role: "toolResult",
    toolCallId,
    toolName: "bash",
    content: [{ type: "text", text }],
    isError,
    timestamp: 1,
  }) as never;

function srow(
  entrySeq: number,
  message: AgentMessage,
  entryId = `e${entrySeq}`,
): ViewMessageRow {
  return { entryId, seq: entrySeq, at: 0, message };
}

function items(input: Partial<ItemsInput>): TranscriptItem[] {
  return transcriptItems({
    rows: [],
    members: [],
    agents: [ADA, BEN],
    kind: "group",
    sessions: new Map(),
    locale: "en",
    ...input,
  });
}

describe("what Captain is told about its group proposal", () => {
  it("is not drawn: the card already says how it ended", () => {
    const outcome = row({
      author: "system",
      text: 'Your proposed group "Launch" (operation 6f1c2a3b-0d4e-4f5a-8b6c-7d8e9f0a1b2c) was confirmed by the user and created.',
      data: {
        captainGroupOutcome: {
          operationId: "6f1c2a3b-0d4e-4f5a-8b6c-7d8e9f0a1b2c",
          status: "applied",
        },
      },
    });
    expect(items({ rows: [outcome] })).toEqual([]);
  });
});

describe("a user row", () => {
  it("is a user item keyed by the row, with its valid pastes and its files", () => {
    const user = row({
      text: "look: PASTED and more",
      data: {
        blocks: [[6, 12]],
        attachments: [
          { id: "f1", name: "a.txt", contentType: "text/plain", size: 3 },
          { name: "no id" },
          null,
        ],
      },
    });
    expect(items({ rows: [user] })).toEqual([
      {
        kind: "user",
        key: user.id,
        text: "look: PASTED and more",
        pastes: [[6, 12]],
        attachments: [
          { id: "f1", name: "a.txt", contentType: "text/plain", size: 3 },
        ],
        images: [],
      },
    ]);
  });

  it.each([
    [
      "overlapping",
      [
        [0, 4],
        [3, 6],
      ],
    ],
    ["out of the text", [[0, 99]]],
    ["empty range", [[2, 2]]],
    ["not integers", [[0.5, 3]]],
    ["not pairs", [[1, 2, 3]]],
    [
      "descending",
      [
        [4, 6],
        [0, 2],
      ],
    ],
  ])("reads %s blocks as no pastes", (_name, blocks) => {
    const user = row({ text: "0123456789", data: { blocks } });
    expect(items({ rows: [user] })[0]).toMatchObject({ pastes: [] });
  });

  it("that joined a running reply is followed by a muted line naming whose", () => {
    const user = row({
      text: "shorter",
      data: { joined: [ADA.id, "agent-gone-99"] },
    });
    const zh = items({ rows: [user], locale: "zh" });
    expect(zh).toHaveLength(2);
    expect(zh[1]).toEqual({
      kind: "notice",
      key: `${user.id}:joined`,
      tone: "muted",
      text: "插进了 Ada、agent- 的回复",
    });
    expect(items({ rows: [user] })[1]).toMatchObject({
      text: "Joined Ada, agent-'s reply",
    });
  });

  it("put into another message's turns is drawn under that message, not where it was written", () => {
    const asked = row({ text: "write the report" });
    const answer = reply({ text: "here it is", replyToId: asked.id });
    const at = new Date(2026, 10, 24, 9, 5).getTime();
    const steer = row({
      text: "make it shorter",
      createdAt: at,
      data: { into: asked.id, joined: [ADA.id], woke: [] },
    });
    const drawn = items({ rows: [asked, answer, steer], locale: "zh" });
    expect(drawn.map((item) => item.key)).toEqual([
      asked.id,
      `${steer.id}:inserted`,
      steer.id,
      `${answer.id}:text`,
    ]);
    expect(drawn[1]).toEqual({
      kind: "notice",
      key: `${steer.id}:inserted`,
      tone: "muted",
      text: "插入 · 09:05",
    });
    expect(drawn[2]).toMatchObject({ kind: "user", text: "make it shorter" });
  });

  it("put into a message that is not loaded is drawn where it is", () => {
    const steer = row({
      text: "make it shorter",
      data: { into: "not-loaded", joined: [ADA.id] },
    });
    expect(items({ rows: [steer] }).map((item) => item.kind)).toEqual([
      "user",
      "notice",
    ]);
  });

  it("with an empty joined list has no line under it", () => {
    const user = row({ text: "hi", data: { joined: [] } });
    expect(items({ rows: [user] })).toHaveLength(1);
  });

  it("put into a <captain-review> row renders in that chronological slot before Captain's reply even though the review row is hidden", () => {
    const review = row({
      author: "system",
      text: "<captain-review>\n1. [task_stalled] Task #7 stalled\n</captain-review>",
      data: { captainReview: { reviewIds: ["r1"] } },
    });
    const capReply = reply({
      text: "Checking #7.",
      replyToId: review.id,
      rootMessageId: review.id,
    });
    const at = new Date(2026, 10, 24, 9, 12).getTime();
    const steer = row({
      text: "prioritize tests",
      createdAt: at,
      data: { into: review.id, joined: [ADA.id], woke: [] },
    });

    const drawn = items({ rows: [review, capReply, steer], locale: "en" });
    expect(drawn.map((item) => item.key)).toEqual([
      `${steer.id}:inserted`,
      steer.id,
      `${capReply.id}:text`,
    ]);
    expect(drawn[0]).toMatchObject({
      kind: "notice",
      text: "Inserted · 09:12",
    });
    expect(drawn[1]).toMatchObject({ kind: "user", text: "prioritize tests" });
  });

  it("put into a captain_proposal row renders directly after the proposal notice and before Captain's reply", () => {
    const proposal = row({
      kind: "system",
      author: "system",
      text: 'Captain proposed the group "Launch".',
      data: {
        event: "captain_proposal",
        kind: "create_group",
        operationId: "op-1",
        proposal: { name: "Launch" },
      },
    });
    const capReply = reply({
      text: "Group created.",
      replyToId: proposal.id,
      rootMessageId: proposal.id,
    });
    const at = new Date(2026, 10, 24, 9, 15).getTime();
    const steer = row({
      text: "add Ada too",
      createdAt: at,
      data: { into: proposal.id, joined: [ADA.id], woke: [] },
    });

    const drawn = items({ rows: [proposal, capReply, steer], locale: "en" });
    expect(drawn.map((item) => item.key)).toEqual([
      proposal.id,
      `${steer.id}:inserted`,
      steer.id,
      `${capReply.id}:text`,
    ]);
  });

  it("put into an agent reply row renders directly under that reply row", () => {
    const autonomous = reply({ text: "Background check complete." });
    const at = new Date(2026, 10, 24, 9, 20).getTime();
    const steer = row({
      text: "run it again",
      createdAt: at,
      data: { into: autonomous.id, joined: [ADA.id], woke: [] },
    });

    const drawn = items({ rows: [autonomous, steer], locale: "en" });
    expect(drawn.map((item) => item.key)).toEqual([
      `${autonomous.id}:text`,
      `${steer.id}:inserted`,
      steer.id,
    ]);
  });
});

describe("a finished reply", () => {
  it("is its thinking, its saved tools, then its text; no author in a direct conversation", () => {
    const done = reply({
      text: "the answer",
      thinking: "let me think",
      data: {
        activity: [
          {
            id: "t1",
            name: "bash",
            input: { command: "ls" },
            output: "a\nb",
            status: "completed",
          },
          { id: "t2", name: "read", input: {}, status: "failed" },
        ],
      },
    });
    expect(items({ rows: [done] })).toEqual([
      {
        kind: "thinking",
        key: `${done.id}:thinking`,
        text: "let me think",
        streaming: false,
      },
      {
        kind: "tool",
        key: `${done.id}:t1`,
        tool: {
          type: "tool",
          id: "t1",
          name: "bash",
          input: { command: "ls" },
          output: "a\nb",
          details: undefined,
          status: "completed",
        },
        progress: undefined,
      },
      {
        kind: "tool",
        key: `${done.id}:t2`,
        tool: {
          type: "tool",
          id: "t2",
          name: "read",
          input: {},
          output: undefined,
          details: undefined,
          status: "failed",
        },
        progress: undefined,
      },
      {
        kind: "text",
        key: `${done.id}:text`,
        text: "the answer",
        streaming: false,
      },
    ]);
  });

  it("keeps what it said between its calls once it ended, in the order its run said it", () => {
    const done = reply({
      text: "the answer",
      thinking: "then check",
      data: {
        activity: [
          {
            id: "t1",
            name: "bash",
            input: { command: "ls" },
            status: "completed",
          },
        ],
        process: [
          { type: "thinking", text: "look first" },
          { type: "text", text: "Listing the files." },
          { type: "tool", id: "t1" },
          { type: "thinking", text: "then check" },
          { type: "text", text: "the answer" },
        ],
      },
    });
    expect(
      items({ rows: [done] }).map((item) =>
        item.kind === "tool"
          ? `tool ${item.tool.id}`
          : `${item.kind} ${"text" in item ? item.text : ""}`,
      ),
    ).toEqual([
      "thinking look first",
      "text Listing the files.",
      "tool t1",
      "thinking then check",
      "text the answer",
    ]);
  });

  it("in a group starts with its author's name; an unknown agent is its id's first six characters", () => {
    const a = reply({ text: "one" });
    const b = reply({ text: "two", agentId: "zz9876543210" });
    const out = items({
      rows: [a, b],
      kind: "group",
      members: [member(), member({ agentId: BEN.id })],
    });
    expect(out.map((item) => item.kind)).toEqual([
      "author",
      "text",
      "author",
      "text",
    ]);
    expect(out[0]).toEqual({
      kind: "author",
      key: `${a.id}:author`,
      name: "Ada",
      agentId: ADA.id,
      members: [ADA.id, BEN.id],
    });
    expect(out[2]).toMatchObject({ name: "zz9876", agentId: "zz9876543210" });
  });

  it("in a group carries the agent ids of the conversation's members, the colours of the frames are shared out among", () => {
    const out = items({
      rows: [reply({ text: "one" })],
      kind: "group",
      members: [
        member({ agentId: BEN.id }),
        member({ agentId: ADA.id }),
        member({ agentId: "agent-gone", sessionId: null }),
      ],
    });
    expect(out[0]).toMatchObject({
      kind: "author",
      members: [BEN.id, ADA.id, "agent-gone"],
    });
  });

  it("in a group names the agent its author is, and no agent as an empty id", () => {
    const fromBen = reply({ text: "one", agentId: BEN.id });
    const fromNobody = reply({ text: "two", agentId: null });
    const out = items({
      rows: [fromBen, fromNobody],
      kind: "group",
      members: [member(), member({ agentId: BEN.id })],
    });
    expect(out[0]).toMatchObject({ kind: "author", agentId: BEN.id });
    expect(out[2]).toMatchObject({ kind: "author", agentId: "" });
  });

  it("with no text and no thinking draws nothing of its own", () => {
    expect(items({ rows: [reply({ text: "" })] })).toEqual([]);
  });

  it("that failed says how, with the host's code and words, and not its text as an answer", () => {
    const failed = reply({
      status: "failed",
      text: "provider said no",
      data: { code: "run_failed" },
    });
    expect(items({ rows: [failed] })).toEqual([
      {
        kind: "outcome",
        key: `${failed.id}:outcome`,
        outcome: "failed",
        code: "run_failed",
        text: "provider said no",
        retry: true,
      },
    ]);
  });

  it("that was stopped keeps what it said and then says it stopped", () => {
    const stopped = reply({ status: "stopped", text: "half an ans" });
    expect(items({ rows: [stopped] })).toEqual([
      {
        kind: "text",
        key: `${stopped.id}:text`,
        text: "half an ans",
        streaming: false,
      },
      {
        kind: "outcome",
        key: `${stopped.id}:outcome`,
        outcome: "stopped",
        code: undefined,
        text: "",
        retry: true,
      },
    ]);
  });

  it("is drawn from its row even when its member's session is live", () => {
    const done = reply({ text: "landed" });
    const out = items({
      rows: [done],
      members: [member({ status: "idle" })],
      sessions: new Map([
        [
          "s-ada",
          live({
            rows: [
              srow(1, assistant(5, [{ type: "text", text: "session words" }])),
            ],
          }),
        ],
      ]),
    });
    expect(out).toEqual([
      {
        kind: "text",
        key: `${done.id}:text`,
        text: "landed",
        streaming: false,
      },
    ]);
  });
});

describe("a running reply with its session in hand", () => {
  it("is the run since runFrom and since the last user message, with the stream after it", () => {
    const working = reply({ status: "working", data: { runFrom: 3 } });
    const rows = [
      srow(1, userMsg("old question")),
      srow(2, assistant(10, [{ type: "text", text: "old answer" }])),
      srow(3, userMsg("new question")),
      srow(
        4,
        assistant(20, [
          { type: "thinking", thinking: "hmm" },
          {
            type: "toolCall",
            id: "c1",
            name: "bash",
            arguments: { command: "ls" },
          },
        ]),
      ),
      srow(5, toolResult("c1", "out")),
    ];
    const streamed = assistant(30, [{ type: "text", text: "writing" }]);
    const out = items({
      rows: [working],
      members: [member()],
      sessions: new Map([
        [
          "s-ada",
          live({ rows, streamed, progress: new Map([["c1", "partial"]]) }),
        ],
      ]),
    });
    expect(out).toEqual([
      {
        kind: "thinking",
        key: `${working.id}:at20:0`,
        text: "hmm",
        streaming: false,
      },
      {
        kind: "tool",
        key: `${working.id}:c1`,
        tool: {
          type: "tool",
          id: "c1",
          name: "bash",
          input: { command: "ls" },
          output: "out",
          details: undefined,
          status: "completed",
        },
        progress: "partial",
      },
      {
        kind: "text",
        key: `${working.id}:at30:0`,
        text: "writing",
        streaming: true,
      },
    ]);
  });

  it("keeps a streamed text's key when it lands as a session row", () => {
    const working = reply({ status: "working", data: { runFrom: 1 } });
    const ask = srow(1, userMsg("q"));
    const streaming = assistant(40, [{ type: "text", text: "part" }]);
    const before = items({
      rows: [working],
      members: [member()],
      sessions: new Map([
        ["s-ada", live({ rows: [ask], streamed: streaming })],
      ]),
    });
    const after = items({
      rows: [working],
      members: [member()],
      sessions: new Map([
        [
          "s-ada",
          live({
            rows: [
              ask,
              srow(2, assistant(40, [{ type: "text", text: "part and more" }])),
            ],
          }),
        ],
      ]),
    });
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
    expect(after[0]!.key).toBe(before[0]!.key);
    expect(after[0]).toMatchObject({ text: "part and more", streaming: false });
  });

  it("marks only the last text or thinking block as streaming, and none without a stream", () => {
    const working = reply({ status: "working", data: { runFrom: 1 } });
    const rows = [
      srow(1, userMsg("q")),
      srow(2, assistant(10, [{ type: "text", text: "first" }])),
    ];
    const streamed = assistant(20, [{ type: "thinking", thinking: "then" }]);
    const withStream = items({
      rows: [working],
      members: [member()],
      sessions: new Map([["s-ada", live({ rows, streamed })]]),
    });
    expect(
      withStream.map((item) => (item as { streaming?: boolean }).streaming),
    ).toEqual([false, true]);
    const without = items({
      rows: [working],
      members: [member()],
      sessions: new Map([["s-ada", live({ rows })]]),
    });
    expect(without).toEqual([
      {
        kind: "text",
        key: `${working.id}:at10:0`,
        text: "first",
        streaming: false,
      },
    ]);
  });

  it("does not mark a block streaming when the stream is no newer than what landed", () => {
    const working = reply({ status: "working", data: { runFrom: 1 } });
    const rows = [
      srow(1, userMsg("q")),
      srow(2, assistant(10, [{ type: "text", text: "landed" }])),
    ];
    const out = items({
      rows: [working],
      members: [member()],
      sessions: new Map([
        [
          "s-ada",
          live({
            rows,
            streamed: assistant(10, [{ type: "text", text: "landed" }]),
          }),
        ],
      ]),
    });
    expect(out).toEqual([
      {
        kind: "text",
        key: `${working.id}:at10:0`,
        text: "landed",
        streaming: false,
      },
    ]);
  });

  it("uses the view's own stream once the view has caught up with the run", () => {
    const working = reply({ status: "working", data: { runFrom: 1 } });
    const out = items({
      rows: [working],
      members: [member()],
      sessions: new Map([
        [
          "s-ada",
          live({
            rows: [srow(2, userMsg("q"))],
            coreStreaming: assistant(50, [{ type: "text", text: "core says" }]),
          }),
        ],
      ]),
    });
    expect(out).toEqual([
      {
        kind: "text",
        key: `${working.id}:at50:0`,
        text: "core says",
        streaming: true,
      },
    ]);
  });

  it("ignores the view's own stream while the view has not caught up with the run", () => {
    const working = reply({ status: "working", data: { runFrom: 5 } });
    const coreStreaming = assistant(50, [
      { type: "text", text: "the last run's" },
    ]);
    const rows = [srow(4, userMsg("q"))];
    expect(
      items({
        rows: [working],
        members: [member()],
        sessions: new Map([["s-ada", live({ rows, coreStreaming })]]),
      }),
    ).toEqual([
      {
        kind: "notice",
        key: `${working.id}:replying`,
        tone: "muted",
        text: "Replying…",
      },
    ]);
    // The events are this run's, behind or not.
    const streamed = assistant(60, [{ type: "text", text: "this run's" }]);
    expect(
      items({
        rows: [working],
        members: [member()],
        sessions: new Map([["s-ada", live({ rows, coreStreaming, streamed })]]),
      }),
    ).toEqual([
      {
        kind: "text",
        key: `${working.id}:at60:0`,
        text: "this run's",
        streaming: true,
      },
    ]);
  });

  it("carries the run's errors and summaries", () => {
    const working = reply({ status: "stopping", data: { runFrom: 1 } });
    const rows = [
      srow(1, userMsg("q")),
      srow(
        2,
        assistant(10, [{ type: "text", text: "try" }], {
          stopReason: "error",
          errorMessage: "rate limited",
        }),
      ),
      srow(
        3,
        {
          role: "compactionSummary",
          summary: "folded",
          tokensBefore: 1,
          timestamp: 1,
        } as never,
        "sum1",
      ),
    ];
    expect(
      items({
        rows: [working],
        members: [member({ status: "stopping" })],
        sessions: new Map([["s-ada", live({ rows })]]),
      }),
    ).toEqual([
      {
        kind: "text",
        key: `${working.id}:at10:0`,
        text: "try",
        streaming: false,
      },
      {
        kind: "outcome",
        key: `${working.id}:at10:error`,
        outcome: "run-error",
        code: undefined,
        text: "rate limited",
      },
      {
        kind: "summary",
        key: `${working.id}:sum1`,
        summary: "compaction",
        text: "folded",
      },
    ]);
  });

  it("in a group still starts with the author", () => {
    const working = reply({ status: "working" });
    const out = items({
      rows: [working],
      kind: "group",
      members: [member(), member({ agentId: BEN.id, sessionId: "s-ben" })],
      sessions: new Map([
        [
          "s-ada",
          live({
            rows: [srow(1, userMsg("q"))],
            streamed: assistant(9, [{ type: "text", text: "w" }]),
          }),
        ],
      ]),
    });
    expect(out.map((item) => item.kind)).toEqual(["author", "text"]);
  });

  it("finds the session through the member of the reply's agent, not another member's", () => {
    const working = reply({ status: "working", agentId: BEN.id });
    const out = items({
      rows: [working],
      members: [member(), member({ agentId: BEN.id, sessionId: "s-ben" })],
      sessions: new Map([
        [
          "s-ada",
          live({ streamed: assistant(9, [{ type: "text", text: "ada" }]) }),
        ],
        [
          "s-ben",
          live({ streamed: assistant(9, [{ type: "text", text: "ben" }]) }),
        ],
      ]),
    });
    expect(out).toMatchObject([
      { kind: "author", agentId: BEN.id },
      { kind: "text", text: "ben" },
    ]);
  });
});

describe("a reply that is not drawn from a live session", () => {
  it("says it is replying when its session has not arrived", () => {
    const working = reply({ status: "working" });
    const expected = {
      kind: "notice",
      key: `${working.id}:replying`,
      tone: "muted",
    };
    expect(items({ rows: [working], members: [member()] })).toEqual([
      { ...expected, text: "Replying…" },
    ]);
    expect(
      items({ rows: [working], members: [member()], locale: "zh" }),
    ).toEqual([{ ...expected, text: "正在回复…" }]);
  });

  it("says the reply's session cannot be read, in either language", () => {
    const working = reply({ status: "working" });
    const input = {
      rows: [working],
      members: [member()],
      sessions: new Map([
        ["s-ada", live({ rows: undefined, unreadable: true })],
      ]),
    };
    expect(items(input)).toEqual([
      {
        kind: "notice",
        key: `${working.id}:replying`,
        tone: "muted",
        text: "Replying, but its session cannot be read",
      },
    ]);
    expect(items({ ...input, locale: "zh" })).toMatchObject([
      { text: "正在回复，但读不到它的会话" },
    ]);
  });

  it("says it is queued", () => {
    const queued = reply({ status: "queued" });
    expect(items({ rows: [queued], locale: "zh" })).toEqual([
      {
        kind: "notice",
        key: `${queued.id}:queued`,
        tone: "muted",
        text: "排队中",
      },
    ]);
  });

  it("waiting for the user says what it asks, from its session", () => {
    const waiting = reply({ status: "waiting_for_input" });
    const out = items({
      rows: [waiting],
      members: [member({ status: "waiting_for_input" })],
      sessions: new Map([["s-ada", live({ question: "Which branch?" })]]),
      locale: "zh",
    });
    expect(out.at(-1)).toEqual({
      kind: "notice",
      key: `${waiting.id}:waiting`,
      tone: "warning",
      text: "等你回答：Which branch?",
    });
  });

  it("waiting for the user without a question in hand says only that it waits", () => {
    const waiting = reply({ status: "waiting_for_input" });
    const out = items({
      rows: [waiting],
      members: [member({ status: "waiting_for_input" })],
    });
    expect(out.at(-1)).toEqual({
      kind: "notice",
      key: `${waiting.id}:waiting`,
      tone: "warning",
      text: "Waiting for your answer",
    });
  });
});

describe("a system row", () => {
  const system = (data: Record<string, unknown>, text = "host words") =>
    row({ kind: "system", author: "system", text, data });

  it.each([
    [
      { event: "steward", from: ADA.id, to: BEN.id },
      "Ben 成为主理人，接替 Ada。",
    ],
    [{ event: "steward", from: null, to: BEN.id }, "Ben 成为主理人。"],
    [{ event: "steward", from: ADA.id, to: null }, "Ada 不再是主理人。"],
    [
      { event: "steward", from: ADA.id, to: null, reason: "left" },
      "Ada 退出了群，现在没有主理人。",
    ],
    [
      { event: "wake_budget", budget: 8 },
      "这条消息已经用完 8 次唤醒；之后的 @ 只记入对话，等你再发言才会唤醒。",
    ],
    [{ event: "captain_created" }, "由 Captain 创建"],
    [
      { event: "routine_report", routineName: "Daily digest", title: "3 PRs" },
      "定时任务「Daily digest」发来汇报：3 PRs",
    ],
    [
      { event: "routine_report", routineName: "Daily digest", title: "" },
      "定时任务「Daily digest」发来汇报",
    ],
    [{ event: "routine_report", title: "3 PRs" }, "host words"],
    [{ event: "something_new" }, "host words"],
    [{}, "host words"],
  ])("%j reads as a muted line", (data, text) => {
    const found = system(data);
    expect(items({ rows: [found], locale: "zh" })).toEqual([
      { kind: "notice", key: found.id, tone: "muted", text },
    ]);
  });

  it("names a steward it does not know by the id's first six characters", () => {
    const found = system({ event: "steward", from: null, to: "abcdef123" });
    expect(items({ rows: [found] })[0]).toMatchObject({
      text: "abcdef is now the steward.",
    });
  });

  it("says in English that the steward left and the group has none now", () => {
    const found = system({
      event: "steward",
      from: ADA.id,
      to: null,
      reason: "left",
    });
    expect(items({ rows: [found] })[0]).toMatchObject({
      text: "Ada left the group; it has no steward now.",
    });
  });
});

describe("a task row", () => {
  it("draft and card are muted lines where they stand", () => {
    const draft = row({
      kind: "task_draft",
      author: "agent",
      agentId: ADA.id,
      data: { title: "Fix login", turnMessageId: "x" },
    });
    const card = row({
      kind: "task_card",
      author: "agent",
      agentId: ADA.id,
      data: { number: 12, title: "Ship it", taskId: "t" },
    });
    expect(items({ rows: [draft, card], locale: "zh" })).toEqual([
      {
        kind: "notice",
        key: draft.id,
        tone: "muted",
        text: "任务草稿：Fix login · 等确认",
      },
      {
        kind: "notice",
        key: card.id,
        tone: "muted",
        text: "任务 #12：Ship it",
      },
    ]);
    expect(items({ rows: [card] })[0]).toMatchObject({
      text: "Task #12: Ship it",
    });
  });

  it("renders Captain task_card and legacy dispatch rows cleanly and draws what else Captain says", () => {
    const captainCard = row({
      kind: "task_card",
      author: "captain",
      agentId: "captain-1",
      text: 'Dispatched task "Ship it" to Ada.',
      data: {
        taskId: "t1",
        number: 12,
        title: "Ship it",
        captainAssignmentId: "a1",
        captainRound: 1,
        taskNumber: 12,
      },
    });
    const legacyDefault = row({
      kind: "message",
      author: "captain",
      agentId: "captain-1",
      text: 'Dispatched task "Ship it" to Ada.',
      data: {
        taskId: "t2",
        taskNumber: 12,
        captainAssignmentId: "a2",
        captainRound: 1,
      },
    });
    const legacyCustom = row({
      kind: "message",
      author: "captain",
      agentId: "captain-1",
      text: "Bola takes Step B.",
      data: {
        taskId: "t3",
        taskNumber: 13,
        captainAssignmentId: "a3",
      },
    });
    const legacyBare = row({
      kind: "message",
      author: "captain",
      agentId: "captain-1",
      text: "",
      data: {
        taskId: "t4",
        taskNumber: 14,
        captainAssignmentId: "a4",
      },
    });
    const nonDispatch = row({
      kind: "message",
      author: "captain",
      agentId: "captain-1",
      text: "Please discuss the release.",
      data: { captainAssignmentId: "a5" },
    });

    expect(
      items({
        rows: [
          captainCard,
          legacyDefault,
          legacyCustom,
          legacyBare,
          nonDispatch,
        ],
        locale: "en",
      }),
    ).toEqual([
      {
        kind: "notice",
        key: captainCard.id,
        tone: "muted",
        text: "Task #12: Ship it",
      },
      {
        kind: "notice",
        key: legacyDefault.id,
        tone: "muted",
        text: "Task #12: Ship it",
      },
      {
        kind: "notice",
        key: legacyCustom.id,
        tone: "muted",
        text: "Task #13: Bola takes Step B.",
      },
      {
        kind: "notice",
        key: legacyBare.id,
        tone: "muted",
        text: "Task #14",
      },
      {
        kind: "voice",
        key: nonDispatch.id,
        name: "Captain",
        source: undefined,
        text: "Please discuss the release.",
        markdown: true,
        attachments: [],
      },
    ]);
    expect(
      items({
        rows: [captainCard, legacyDefault, legacyBare],
        locale: "zh",
      }),
    ).toMatchObject([
      { text: "任务 #12：Ship it" },
      { text: "任务 #12：Ship it" },
      { text: "任务 #14" },
    ]);
  });
});

describe("a backlog task draft", () => {
  it("says it waits in the backlog once confirmed; one that does not say reads as before", () => {
    const later = row({
      kind: "task_draft",
      author: "agent",
      agentId: ADA.id,
      data: { title: "Plan it", status: "backlog" },
    });
    const now = row({
      kind: "task_draft",
      author: "agent",
      agentId: ADA.id,
      data: { title: "Do it", status: "todo" },
    });
    expect(items({ rows: [later, now], locale: "zh" })).toMatchObject([
      { text: "任务草稿：Plan it（确认后放入积压，不会立即执行） · 等确认" },
      { text: "任务草稿：Do it · 等确认" },
    ]);
    expect(items({ rows: [later] })[0]).toMatchObject({
      text: "Task draft: Plan it (goes to the backlog when confirmed; does not run yet) · waiting for your confirmation",
    });
  });
});

describe("a discarded task draft", () => {
  it("says it was discarded, whatever it would have done once confirmed", () => {
    const gone = row({
      kind: "task_draft",
      author: "agent",
      agentId: ADA.id,
      data: { title: "Plan it", status: "backlog", discarded: true },
    });
    expect(items({ rows: [gone] })[0]).toMatchObject({
      text: "Task draft: Plan it (discarded)",
    });
    expect(items({ rows: [gone], locale: "zh" })[0]).toMatchObject({
      text: "任务草稿：Plan it（已丢弃）",
    });
  });
});

describe("keys", () => {
  it("are unique across a mixed timeline and the same when worked out again", () => {
    const user = row({ text: "go", data: { joined: [ADA.id] } });
    const done = reply({
      text: "ok",
      thinking: "t",
      data: { activity: [{ id: "x1", name: "bash", status: "completed" }] },
      status: "failed",
    });
    const working = reply({ status: "working", data: { runFrom: 1 } });
    const queued = reply({ status: "queued", agentId: BEN.id });
    const system = row({ kind: "system", author: "system", text: "s" });
    const input: Partial<ItemsInput> = {
      rows: [user, done, working, queued, system],
      kind: "group",
      members: [
        member(),
        member({ agentId: BEN.id, sessionId: null, status: "queued" }),
      ],
      sessions: new Map([
        [
          "s-ada",
          live({
            rows: [
              srow(1, userMsg("q")),
              srow(
                2,
                assistant(10, [
                  { type: "text", text: "a" },
                  { type: "text", text: "b" },
                ]),
              ),
            ],
            streamed: assistant(11, [{ type: "text", text: "c" }]),
          }),
        ],
      ]),
    };
    const first = items(input);
    const keys = first.map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(items(input).map((item) => item.key)).toEqual(keys);
  });

  it("of two agents' live blocks with the same stamp differ", () => {
    const a = reply({ status: "working" });
    const b = reply({ status: "working", agentId: BEN.id });
    const same = assistant(77, [{ type: "text", text: "x" }]);
    const out = items({
      rows: [a, b],
      members: [member(), member({ agentId: BEN.id, sessionId: "s-ben" })],
      sessions: new Map([
        ["s-ada", live({ streamed: same })],
        ["s-ben", live({ streamed: same })],
      ]),
    });
    const blocks = out.filter((item) => item.kind === "text");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.key).not.toBe(blocks[1]!.key);
  });
});

const file = (id: string, name: string, size = 1024) => ({
  id,
  name,
  contentType: "text/plain",
  size,
});

const sent = (text: string, attachments: unknown[]) =>
  reply({ text, data: { attachments } });

describe("files an agent sends", () => {
  it("follow the words, in order", () => {
    const r = sent("the chart", [file("a", "chart.png"), file("b", "n.txt")]);
    expect(items({ rows: [r] })).toEqual([
      {
        kind: "text",
        key: `${r.id}:text`,
        text: "the chart",
        streaming: false,
      },
      {
        kind: "files",
        key: `${r.id}:files`,
        attachments: [file("a", "chart.png"), file("b", "n.txt")],
      },
    ]);
  });

  it("are listed when there is no caption", () => {
    const r = sent("", [file("a", "chart.png")]);
    expect(items({ rows: [r] })).toMatchObject([{ kind: "files" }]);
  });

  it("skip entries without an id or a name, and draw nothing for only such ones", () => {
    const r = sent("x", [
      { name: "no-id" },
      null,
      { id: "z" },
      file("a", "ok"),
    ]);
    expect(items({ rows: [r] })[1]).toMatchObject({
      attachments: [{ name: "ok" }],
    });
    expect(items({ rows: [sent("", [{ name: "no-id" }])] })).toEqual([]);
  });

  it("are not listed while the reply is still running", () => {
    const r = reply({
      status: "working",
      data: { attachments: [file("a", "chart.png")] },
    });
    expect(items({ rows: [r] }).map((item) => item.kind)).toEqual(["notice"]);
  });

  it("sit in the author's frame in a group", () => {
    const r = sent("", [file("a", "chart.png")]);
    expect(
      items({
        rows: [r],
        members: [
          { agentId: ADA.id, sessionId: null, lastSeq: 0, status: "idle" },
          { agentId: BEN.id, sessionId: null, lastSeq: 0, status: "idle" },
        ],
      }).map((item) => item.key),
    ).toEqual([`${r.id}:author`, `${r.id}:files`]);
  });
});

const routine = (kind: "routine_draft" | "routine_card", data: object) =>
  reply({ kind, data: data as Record<string, unknown> });

describe("automation and task rows", () => {
  const cases = [
    [
      "routine_draft",
      { name: "Daily" },
      "Automation draft: Daily · waiting for your confirmation",
      "定时任务草稿：Daily · 等确认",
    ],
    [
      "routine_draft",
      { name: "Daily", scheduleText: "9am" },
      "Automation draft: Daily (9am) · waiting for your confirmation",
      "定时任务草稿：Daily（9am） · 等确认",
    ],
    [
      "routine_draft",
      { name: "Daily", scheduleText: "9am", discarded: true },
      "Automation draft: Daily (9am) (discarded)",
      "定时任务草稿：Daily（9am）（已丢弃）",
    ],
    ["routine_card", { name: "Daily" }, "Automation: Daily", "定时任务：Daily"],
    [
      "routine_card",
      { name: "Daily", deleted: true, enabled: false },
      "Automation: Daily (deleted)",
      "定时任务：Daily（已删除）",
    ],
    [
      "routine_card",
      { name: "Daily", enabled: false },
      "Automation: Daily (paused)",
      "定时任务：Daily（已暂停）",
    ],
  ] as const;
  it.each(cases)("%s %j", (kind, data, en, zh) => {
    expect(items({ rows: [routine(kind, data)] })).toMatchObject([
      { text: en },
    ]);
    expect(items({ rows: [routine(kind, data)], locale: "zh" })).toMatchObject([
      { text: zh },
    ]);
  });

  it("says a deleted task's card is deleted", () => {
    const card = reply({
      kind: "task_card",
      data: { number: 3, title: "Ship", deleted: true },
    });
    expect(items({ rows: [card] })).toMatchObject([
      { text: "Task #3: Ship (deleted)" },
    ]);
    expect(items({ rows: [card], locale: "zh" })).toMatchObject([
      { text: "任务 #3：Ship（已删除）" },
    ]);
  });
});

describe("what a decision's row says of where it stands", () => {
  const draft = (data: Record<string, unknown> = {}) =>
    reply({ kind: "task_draft", data: { title: "Fix login", ...data } });
  const text = (rows: MessageView[], extra: Partial<ItemsInput> = {}) =>
    items({ rows, ...extra }).map((item) => ("text" in item ? item.text : ""));
  const decided = (
    event: string,
    draftId: string,
    decidedBy: string,
    outcome = "created",
  ) =>
    row({
      kind: "system",
      author: "system",
      data: { event, draftId, decidedBy, outcome },
    });

  it("is waiting, with the key that opens review when there is one", () => {
    expect(text([draft()])).toEqual([
      "Task draft: Fix login · waiting for your confirmation",
    ]);
    expect(text([draft()], { reviewKey: "alt+r" })).toEqual([
      "Task draft: Fix login · waiting for your confirmation (alt+r)",
    ]);
    expect(text([draft()], { locale: "zh", reviewKey: "alt+r" })).toEqual([
      "任务草稿：Fix login · 等确认（alt+r）",
    ]);
  });

  it("says when the host discarded it for waiting too long", () => {
    expect(text([draft({ discarded: true, autoHandled: "timeout" })])).toEqual([
      "Task draft: Fix login · discarded after waiting too long",
    ]);
  });

  it.each([
    ["user", "confirmed"],
    ["timeout", "confirmed after waiting too long"],
  ])("marks the card a draft became, decided by %s", (decidedBy, state) => {
    const card = reply({
      kind: "task_card",
      data: { number: 3, title: "Fix login" },
    });
    const [line] = text([
      card,
      decided("task_draft_decided", card.id, decidedBy),
    ]);
    expect(line).toBe(`Task #3: Fix login · ${state}`);
  });

  it("leaves a card that was never a draft alone", () => {
    const card = reply({
      kind: "task_card",
      data: { number: 3, title: "Fix login" },
    });
    expect(text([card])).toEqual(["Task #3: Fix login"]);
  });

  const proposal = (kind: string) =>
    row({
      kind: "system",
      author: "system",
      text: "Captain proposed the group.",
      data: {
        event: "captain_proposal",
        kind,
        operationId: "op-1",
        proposal: { name: "Launch" },
      },
    });
  const outcome = (status: string) =>
    row({
      author: "system",
      data: {
        captainOutcome: { operationId: "op-1", kind: "create_group", status },
      },
    });

  it.each([
    ["create_group", "New group proposed: Launch", "提议新建群：Launch"],
    ["create_agent", "New agent proposed: Launch", "提议新建智能体：Launch"],
    [
      "create_routine",
      "New automation proposed: Launch",
      "提议新建自动化：Launch",
    ],
  ])("names a %s proposal in both languages", (kind, en, zh) => {
    expect(text([proposal(kind)])).toEqual([
      `${en} · waiting for your confirmation`,
    ]);
    expect(text([proposal(kind)], { locale: "zh" })).toEqual([
      `${zh} · 等确认`,
    ]);
  });

  it.each([
    ["applied", "confirmed"],
    ["rejected", "discarded"],
    ["failed", "confirmed, but the host could not carry it out"],
  ])("says how a proposal ended (%s)", (status, state) => {
    expect(text([proposal("create_group"), outcome(status)])).toEqual([
      `New group proposed: Launch · ${state}`,
    ]);
  });
});
