import type { AgentMessage, ViewMessageRow } from "../src/index";
import { describe, expect, it } from "vitest";
import {
  logBlocks,
  publishedRefs,
  replyRunBlocks,
  runBlocks,
  savedArtifacts,
  savedSteps,
  savedTools,
  splitReply,
  uniqueArtifactRefs,
  withRealmCalls,
} from "../src/index";

let seq = 0;
const row = (message: object): ViewMessageRow => {
  seq += 1;
  return {
    entryId: `e${seq}`,
    seq,
    at: seq,
    message: message as AgentMessage,
  };
};
const user = (text: string) =>
  row({ role: "user", content: text, timestamp: 1 });
const assistant = (timestamp: number, content: object[]) =>
  row({ role: "assistant", content, timestamp });
const streaming = (timestamp: number, content: object[]) =>
  ({ role: "assistant", content, timestamp }) as AgentMessage;

describe("the run in flight", () => {
  it("is what the session said since the last thing the user said", () => {
    const blocks = runBlocks(
      [
        assistant(1, [{ type: "text", text: "earlier run" }]),
        user("go"),
        assistant(2, [
          { type: "thinking", thinking: "hmm" },
          { type: "text", text: "looking" },
        ]),
      ],
      undefined,
    );
    expect(blocks.map((b) => [b.type, "text" in b ? b.text : ""])).toEqual([
      ["thinking", "hmm"],
      ["text", "looking"],
    ]);
  });

  it("follows a tool call from running to its result", () => {
    const call = assistant(2, [
      { type: "toolCall", id: "t1", name: "bash", arguments: { cmd: "ls" } },
    ]);
    const running = runBlocks([user("go"), call], undefined);
    expect(running).toMatchObject([
      { type: "tool", name: "bash", status: "running" },
    ]);

    const done = runBlocks(
      [
        user("go"),
        call,
        row({
          role: "toolResult",
          toolCallId: "t1",
          toolName: "bash",
          content: [{ type: "text", text: "a\nb" }],
          isError: false,
          timestamp: 3,
        }),
      ],
      undefined,
    );
    expect(done).toMatchObject([
      { type: "tool", status: "completed", output: "a\nb" },
    ]);
    const failed = runBlocks(
      [
        user("go"),
        call,
        row({
          role: "toolResult",
          toolCallId: "t1",
          toolName: "bash",
          content: [{ type: "text", text: "boom" }],
          isError: true,
          timestamp: 3,
        }),
      ],
      undefined,
    );
    expect(failed).toMatchObject([{ type: "tool", status: "failed" }]);
  });

  it("keeps what a tool result carries beyond its text", () => {
    const blocks = runBlocks(
      [
        user("go"),
        assistant(2, [
          {
            type: "toolCall",
            id: "p1",
            name: "publish_artifact",
            arguments: {},
          },
        ]),
        row({
          role: "toolResult",
          toolCallId: "p1",
          toolName: "publish_artifact",
          content: [{ type: "text", text: "published" }],
          details: { artifactId: "a1", title: "报告", version: 2, files: 3 },
          isError: false,
          timestamp: 3,
        }),
      ],
      undefined,
    );
    expect(blocks).toMatchObject([
      {
        type: "tool",
        details: { artifactId: "a1", title: "报告", version: 2, files: 3 },
      },
    ]);
  });

  // The reply goes to work before the view has the message that started it, so for a moment the
  // newest user message in the transcript is the last run's.
  it("shows nothing of the last run before this run's message arrives", () => {
    const last = [
      user("first"),
      assistant(2, [{ type: "text", text: "last answer" }]),
    ];
    const runFrom = last.at(-1)!.seq;
    expect(runBlocks(last, undefined, runFrom)).toEqual([]);
    // Without the place from the row, this is the bug: the last answer reads as this run's.
    expect(runBlocks(last, undefined)).toMatchObject([{ text: "last answer" }]);

    // The stream can overtake the transcript, and only it is this run's.
    const growing = streaming(3, [{ type: "text", text: "this one" }]);
    expect(runBlocks(last, growing, runFrom)).toMatchObject([
      { text: "this one" },
    ]);

    const asked = [...last, user("second")];
    expect(runBlocks(asked, undefined, runFrom)).toEqual([]);
    expect(
      runBlocks(
        [...asked, assistant(3, [{ type: "text", text: "this one" }])],
        undefined,
        runFrom,
      ),
    ).toMatchObject([{ text: "this one" }]);
  });

  // A reply is pushed queued, before the host says where its run starts, while the session still
  // ends with the last run: nothing of that run may show in the new reply's window.
  it("never lists the last run's steps in a reply that has not started", () => {
    const last = [
      user("first"),
      assistant(2, [
        { type: "thinking", thinking: "last thought" },
        { type: "toolCall", id: "c1", name: "read", arguments: {} },
      ]),
      row({
        role: "toolResult",
        toolCallId: "c1",
        content: [],
        isError: false,
      }),
      assistant(3, [{ type: "text", text: "last answer" }]),
    ];
    const queued = { status: "queued", data: {} };
    expect(replyRunBlocks(queued, last, undefined)).toEqual([]);

    const runFrom = last.at(-1)!.seq;
    const working = { status: "working", data: { runFrom } };
    expect(replyRunBlocks(working, last, undefined)).toEqual([]);
    const thinking = streaming(4, [
      { type: "thinking", thinking: "new thought" },
    ]);
    expect(replyRunBlocks(working, last, thinking)).toMatchObject([
      { type: "thinking", text: "new thought" },
    ]);
    const asked = [
      ...last,
      user("second"),
      assistant(4, [{ type: "thinking", thinking: "new thought" }]),
    ];
    expect(replyRunBlocks(working, asked, undefined)).toMatchObject([
      { type: "thinking", text: "new thought" },
    ]);

    // A daemon too old to name the place: once working, the run starts after its own message.
    const old = { status: "working", data: {} };
    expect(replyRunBlocks(old, asked, undefined)).toMatchObject([
      { type: "thinking", text: "new thought" },
    ]);
  });

  it("keeps the steps before a steer and marks where it arrived", () => {
    const before = user("first");
    const blocks = runBlocks(
      [
        before,
        user("second"),
        assistant(2, [{ type: "text", text: "going" }]),
        user("no, the other one"),
        assistant(3, [{ type: "text", text: "turning" }]),
      ],
      undefined,
      before.seq,
    );
    expect(blocks).toMatchObject([
      { text: "going" },
      { type: "steer" },
      { text: "turning" },
    ]);
  });

  it("starts over at a steer when the row names no place", () => {
    const blocks = runBlocks(
      [
        user("second"),
        assistant(2, [{ type: "text", text: "going" }]),
        user("no, the other one"),
        assistant(3, [{ type: "text", text: "turning" }]),
      ],
      undefined,
    );
    expect(blocks).toMatchObject([{ text: "turning" }]);
  });

  it("keeps a run longer than the view's window, whose start has scrolled out of it", () => {
    const blocks = runBlocks(
      [
        assistant(5, [{ type: "text", text: "still" }]),
        assistant(6, [{ type: "text", text: "going" }]),
      ],
      undefined,
      0,
    );
    expect(blocks).toMatchObject([{ text: "still" }, { text: "going" }]);
  });

  it("ends with the message being streamed, until the transcript has committed it", () => {
    const rows = [user("go"), assistant(2, [{ type: "text", text: "one" }])];
    const growing = streaming(3, [{ type: "text", text: "two so" }]);
    expect(
      runBlocks(rows, growing).map((b) => ("text" in b ? b.text : "")),
    ).toEqual(["one", "two so"]);
    // The commit and the end of the stream arrive apart: the same words must not show twice.
    const committed = [
      ...rows,
      assistant(3, [{ type: "text", text: "two so far" }]),
    ];
    expect(
      runBlocks(committed, growing).map((b) => ("text" in b ? b.text : "")),
    ).toEqual(["one", "two so far"]);
  });

  // The page draws a block as one element for as long as its id holds: one that changes when the
  // message lands draws its words again from scratch.
  it("keeps a message's block ids from its first streamed frame to its row", () => {
    const rows = [user("go")];
    const ids = (blocks: { id: string }[]) => blocks.map((b) => b.id);
    const growing = streaming(3, [
      { type: "thinking", thinking: "hmm" },
      { type: "text", text: "我先看看" },
    ]);
    const committed = [
      ...rows,
      assistant(3, [
        { type: "thinking", thinking: "hmm" },
        { type: "text", text: "我先看看" },
      ]),
    ];
    expect(ids(runBlocks(committed, growing))).toEqual(
      ids(runBlocks(rows, growing)),
    );
    expect(ids(logBlocks(committed, growing))).toEqual(
      ids(logBlocks(rows, growing)),
    );
    // The next message is drawn fresh, not over the one before it.
    const next = runBlocks(
      committed,
      streaming(5, [
        { type: "thinking", thinking: "then" },
        { type: "text", text: "看完了" },
      ]),
    );
    expect(new Set(ids(next)).size).toBe(4);
  });
});

describe("the tool calls a finished reply kept", () => {
  it("come back as the blocks the run drew", () => {
    expect(
      savedTools({
        activity: [
          {
            id: "c1",
            name: "publish_artifact",
            input: { title: "t" },
            output: "ok",
            status: "completed",
            details: { artifactId: "a" },
          },
          { id: "c2", name: "bash", status: "failed" },
        ],
      }),
    ).toEqual([
      {
        type: "tool",
        id: "c1",
        name: "publish_artifact",
        input: { title: "t" },
        output: "ok",
        details: { artifactId: "a" },
        status: "completed",
      },
      {
        type: "tool",
        id: "c2",
        name: "bash",
        input: undefined,
        output: undefined,
        details: undefined,
        status: "failed",
      },
    ]);
  });

  it("are none when the row kept none or kept rubbish", () => {
    expect(savedTools({})).toEqual([]);
    expect(savedTools({ activity: "x" })).toEqual([]);
    expect(savedTools({ activity: [null, { id: 1 }] })).toEqual([]);
  });
});

const call = (id: string, name: string, args: object) =>
  assistant(2, [{ type: "toolCall", id, name, arguments: args }]);
const result = (id: string, content: object[], extra: object = {}) =>
  row({
    role: "toolResult",
    toolCallId: id,
    toolName: "x",
    content,
    isError: false,
    timestamp: 3,
    ...extra,
  });

describe("a finished reply's process", () => {
  const activity = [
    { id: "t1", name: "bash", input: { command: "ls" }, status: "completed" },
  ];

  it("is its thoughts, words and calls in order; the text at the end is the answer, not a step", () => {
    const steps = savedSteps({
      thinking: "then answer",
      data: {
        activity,
        process: [
          { type: "thinking", text: "look first" },
          { type: "text", text: "Listing the files." },
          { type: "tool", id: "t1" },
          { type: "thinking", text: "then answer" },
          { type: "text", text: "the answer" },
          { type: "text", text: "and a second paragraph" },
        ],
      },
    });
    expect(
      steps.map((block) =>
        block.type === "tool"
          ? `tool ${block.id}`
          : `${block.type} ${"text" in block ? block.text : ""}`,
      ),
    ).toEqual([
      "thinking look first",
      "text Listing the files.",
      "tool t1",
      "thinking then answer",
    ]);
  });

  it("says where the run took words the user put into it", () => {
    const steps = savedSteps({
      thinking: "",
      data: {
        activity,
        process: [
          { type: "tool", id: "t1" },
          { type: "steer" },
          { type: "thinking", text: "they want more" },
          { type: "text", text: "the answer" },
        ],
      },
    });
    expect(steps.map((block) => block.type)).toEqual([
      "tool",
      "steer",
      "thinking",
    ]);
  });

  it("reads a 0.3.0 reply's row, which kept calls as `activity` and nothing else", () => {
    // The shape a v0.3.0 board holds (checked against a real one: 311 such rows, none of them
    // blank): `data` is `{activity}` alone, an entry is `{id, name, input, status, output}` and
    // some carry `details`. The order of the steps was not kept, so the calls stand in their own
    // order and the words the agent thought are the one thought the row did keep.
    const activity = [
      {
        id: "old-1",
        name: "Bash",
        input: { command: "ls" },
        status: "completed",
        output: "a.txt",
      },
      {
        id: "old-2",
        name: "update_task",
        input: { taskId: "t1" },
        status: "failed",
        details: { code: "denied" },
      },
    ];
    const withoutThought = savedSteps({ thinking: "", data: { activity } });
    expect(
      withoutThought.map((block) =>
        block.type === "tool"
          ? `tool ${block.id} ${block.status}`
          : `${block.type} ${"text" in block ? block.text : ""}`,
      ),
    ).toEqual(["tool old-1 completed", "tool old-2 failed"]);
    const withThought = savedSteps({
      thinking: "the last thought",
      data: { activity },
    });
    expect(withThought[0]).toEqual({
      type: "thinking",
      id: "thinking",
      text: "the last thought",
    });
    expect(withThought).toHaveLength(3);
    expect(savedSteps({ thinking: "", data: {} })).toEqual([]);
  });
});

describe("where a finished reply's answer starts", () => {
  const tool = {
    type: "tool" as const,
    id: "t1",
    name: "bash",
    input: {},
    status: "completed" as const,
  };
  const thought = { type: "thinking" as const, id: "h", text: "hmm" };
  const text = (id: string) => ({ type: "text" as const, id, text: id });

  it("has no answer when the reply ends on a call or a thought: everything is process", () => {
    expect(splitReply([text("a"), tool])).toEqual({
      steps: [text("a"), tool],
      answer: [],
    });
    expect(splitReply([tool, thought])).toEqual({
      steps: [tool, thought],
      answer: [],
    });
    expect(splitReply([])).toEqual({ steps: [], answer: [] });
  });

  it("takes every paragraph after the last call or thought as the answer, and none before it", () => {
    expect(
      splitReply([text("a"), thought, text("b"), tool, text("c"), text("d")]),
    ).toEqual({
      steps: [text("a"), thought, text("b"), tool],
      answer: [text("c"), text("d")],
    });
    expect(splitReply([text("a")])).toEqual({ steps: [], answer: [text("a")] });
  });

  it("of a finished reply that only called tools is its calls, in its process's order", () => {
    const steps = savedSteps({
      thinking: "",
      data: {
        activity: [
          { id: "t1", name: "bash", input: {}, status: "completed" },
          { id: "t2", name: "read", input: {}, status: "failed" },
        ],
        process: [
          { type: "tool", id: "t2" },
          { type: "tool", id: "t1" },
        ],
      },
    });
    expect(steps.map((block) => block.id)).toEqual(["t2", "t1"]);
  });

  it("leaves out a step naming a call its activity does not hold, and keeps the rest in order", () => {
    const steps = savedSteps({
      thinking: "",
      data: {
        activity: [{ id: "t1", name: "bash", input: {}, status: "completed" }],
        process: [
          { type: "text", text: "first" },
          { type: "tool", id: "gone" },
          { type: "tool", id: "t1" },
          { type: "text", text: "the answer" },
        ],
      },
    });
    expect(
      steps.map((block) =>
        block.type === "tool" ? block.id : "text" in block ? block.text : "",
      ),
    ).toEqual(["first", "t1"]);
  });

  it("of a finished reply that only wrote text has no process", () => {
    expect(
      savedSteps({
        thinking: "",
        data: {
          process: [
            { type: "text", text: "one" },
            { type: "text", text: "two" },
          ],
        },
      }),
    ).toEqual([]);
  });
});

describe("a run's log", () => {
  it("keeps the pictures a tool result carried, with where to fetch them", () => {
    const shot = result("r1", [
      { type: "text", text: "read it" },
      { type: "image", mimeType: "image/png", data: "iVBOR" },
      { type: "image", mimeType: "image/jpeg", data: "", bytes: 2048 },
    ]);
    const [block] = logBlocks(
      [user("brief"), call("r1", "Read", { file_path: "a.png" }), shot],
      undefined,
    );
    expect(block).toMatchObject({
      type: "tool",
      output: "read it",
      images: [
        {
          mimeType: "image/png",
          data: "iVBOR",
          entryId: shot.entryId,
          index: 1,
        },
        {
          mimeType: "image/jpeg",
          data: "",
          bytes: 2048,
          entryId: shot.entryId,
          index: 2,
        },
      ],
    });
  });

  it("shows a steer with its pictures, but not the briefing", () => {
    const steer = row({
      role: "user",
      content: [{ type: "image", mimeType: "image/png", data: "x" }],
      timestamp: 4,
    });
    const blocks = logBlocks([user("brief"), steer], undefined);
    expect(blocks).toMatchObject([
      {
        type: "user",
        text: "",
        images: [{ index: 0, entryId: steer.entryId }],
      },
    ]);
  });

  it("says where a turn failed or was stopped, and where history was summarized", () => {
    const blocks = logBlocks(
      [
        user("brief"),
        row({
          role: "assistant",
          content: [],
          stopReason: "error",
          errorMessage: "429 rate limited",
          timestamp: 2,
        }),
        row({
          role: "compactionSummary",
          summary: "did a and b",
          tokensBefore: 9,
          timestamp: 3,
        }),
        row({
          role: "assistant",
          content: [],
          stopReason: "aborted",
          timestamp: 4,
        }),
      ],
      undefined,
    );
    expect(blocks).toMatchObject([
      { type: "error", aborted: false, text: "429 rate limited" },
      { type: "summary", kind: "compaction", text: "did a and b" },
      { type: "error", aborted: true, text: "" },
    ]);
  });

  it("leaves failures and summaries out of a reply in a conversation", () => {
    const blocks = runBlocks(
      [
        user("go"),
        row({
          role: "assistant",
          content: [],
          stopReason: "error",
          timestamp: 2,
        }),
      ],
      undefined,
    );
    expect(blocks).toEqual([]);
  });
});

describe("realm calls and saved artifacts", () => {
  it("extracts published artifacts and widgets from saved esmrun and esmrunandkeep steps via withRealmCalls", () => {
    const steps = savedSteps({
      thinking: "",
      data: {
        activity: [
          {
            id: "c1",
            name: "esmrun",
            input: { script: "..." },
            status: "completed",
            details: {
              calls: [
                {
                  tool: "publish_artifact",
                  isError: false,
                  details: { artifactId: "a1", title: "Report", version: 1 },
                },
                {
                  tool: "publish_artifact",
                  isError: true,
                  details: { artifactId: "a-bad", title: "Broken", version: 1 },
                },
                {
                  tool: "show_widget",
                  isError: false,
                  details: { title: "Chart", widget_code: "<svg></svg>" },
                },
              ],
            },
          },
          {
            id: "c2",
            name: "esmrunandkeep",
            input: { name: "make", script: "..." },
            status: "completed",
            details: {
              calls: [
                {
                  tool: "publish_artifact",
                  isError: false,
                  details: { artifactId: "a2", title: "Kept", version: 2 },
                },
              ],
            },
          },
          {
            id: "c3",
            name: "esmrun",
            input: { script: "throw new Error('boom')" },
            status: "failed",
            details: {
              calls: [
                {
                  tool: "publish_artifact",
                  isError: false,
                  details: {
                    artifactId: "a3",
                    title: "Before Error",
                    version: 1,
                  },
                },
              ],
            },
          },
        ],
        process: [
          { type: "tool", id: "c1" },
          { type: "tool", id: "c2" },
          { type: "tool", id: "c3" },
          { type: "text", text: "Done." },
        ],
      },
    });

    // Without withRealmCalls, nested realm calls are invisible to publishedRefs.
    expect(publishedRefs(steps)).toEqual([]);

    const expanded = withRealmCalls(steps);
    expect(publishedRefs(expanded)).toEqual([
      { id: "c1.0", artifactId: "a1", title: "Report", version: 1 },
      { id: "c2.0", artifactId: "a2", title: "Kept", version: 2 },
      { id: "c3.0", artifactId: "a3", title: "Before Error", version: 1 },
    ]);
    expect(
      expanded.find((b) => b.type === "tool" && b.name === "show_widget"),
    ).toEqual({
      type: "tool",
      id: "c1.2",
      name: "show_widget",
      input: undefined,
      details: { title: "Chart", widget_code: "<svg></svg>" },
      status: "completed",
    });
  });

  it("reads validated savedArtifacts from message data and ignores malformed entries", () => {
    expect(savedArtifacts({})).toEqual([]);
    expect(savedArtifacts({ artifacts: "bad" })).toEqual([]);
    expect(
      savedArtifacts({
        artifacts: [
          null,
          "bad",
          { id: "", artifactId: "a1", title: "T", version: 1 },
          { id: "1", artifactId: "", title: "T", version: 1 },
          { id: "1", artifactId: "a1", title: 123, version: 1 },
          { id: "1", artifactId: "a1", title: "T", version: 0 },
          { id: "1", artifactId: "a1", title: "T", version: -1 },
          { id: "1", artifactId: "a1", title: "T", version: 1.5 },
          { id: "1", artifactId: "a1", title: "T", version: Number.NaN },
          { id: "1", artifactId: "a1", title: "T", version: "1" },
          {
            id: "act-1",
            artifactId: "a1",
            title: "Valid",
            version: 2,
            extra: "dropped",
          },
        ],
      }),
    ).toEqual([{ id: "act-1", artifactId: "a1", title: "Valid", version: 2 }]);
  });

  it("deduplicates artifact refs by artifactId and version while preserving order and distinct versions", () => {
    expect(
      uniqueArtifactRefs([
        { id: "c1.0", artifactId: "a1", title: "Report", version: 1 },
        { id: "c1.1", artifactId: "a1", title: "Report", version: 2 },
        { id: "saved-1", artifactId: "a1", title: "Report", version: 1 },
        { id: "saved-2", artifactId: "a2", title: "Spec", version: 1 },
        { id: "dup-2", artifactId: "a2", title: "Spec", version: 1 },
      ]),
    ).toEqual([
      { id: "c1.0", artifactId: "a1", title: "Report", version: 1 },
      { id: "c1.1", artifactId: "a1", title: "Report", version: 2 },
      { id: "saved-2", artifactId: "a2", title: "Spec", version: 1 },
    ]);
  });

  it("extracts direct publish_artifact refs and falls back cleanly for historical Antigravity call_mcp_tool rows", () => {
    const steps = savedSteps({
      thinking: "",
      data: {
        activity: [
          {
            id: "direct-1",
            name: "publish_artifact",
            input: { path: "dist", title: "Direct" },
            status: "completed",
            details: { artifactId: "a-direct", title: "Direct", version: 3 },
          },
          {
            id: "hist-1",
            name: "call_mcp_tool",
            input: {
              ServerName: "eta",
              ToolName: "publish_artifact",
              Arguments: { path: "dist", title: 'Q4 "Perf" 报告' },
            },
            output:
              'Published "Q4 "Perf" 报告" as artifact art-hist-1, version 12 (1 files). The user can preview, share and download it. To revise it, publish again with artifactId "art-hist-1".',
            status: "completed",
          },
          {
            id: "hist-failed",
            name: "call_mcp_tool",
            input: { ServerName: "eta", ToolName: "publish_artifact" },
            output:
              'Published "Should Ignore" as artifact art-bad, version 1 (1 files).',
            status: "failed",
          },
          {
            id: "hist-other-server",
            name: "call_mcp_tool",
            input: { ServerName: "docs", ToolName: "publish_artifact" },
            output:
              'Published "Other Server" as artifact art-other, version 1 (2 files).',
            status: "completed",
          },
          {
            id: "hist-other-tool",
            name: "call_mcp_tool",
            input: { ServerName: "eta", ToolName: "search_artifacts" },
            output:
              'Published "Wrong Tool" as artifact art-wrong, version 1 (2 files).',
            status: "completed",
          },
          {
            id: "hist-bad-output",
            name: "call_mcp_tool",
            input: { ServerName: "eta", ToolName: "publish_artifact" },
            output: "the root of the site has no index.html",
            status: "completed",
          },
          {
            id: "hist-with-details",
            name: "call_mcp_tool",
            input: { ServerName: "eta", ToolName: "publish_artifact" },
            output:
              'Published "Has Details" as artifact art-det, version 1 (2 files).',
            details: { some: "other" },
            status: "completed",
          },
        ],
        process: [
          { type: "tool", id: "direct-1" },
          { type: "tool", id: "hist-1" },
          { type: "tool", id: "hist-failed" },
          { type: "tool", id: "hist-other-server" },
          { type: "tool", id: "hist-other-tool" },
          { type: "tool", id: "hist-bad-output" },
          { type: "tool", id: "hist-with-details" },
          { type: "text", text: "Done." },
        ],
      },
    });

    const refs = publishedRefs([
      ...steps,
      {
        type: "tool",
        id: "hist-running",
        name: "call_mcp_tool",
        input: { ServerName: "eta", ToolName: "publish_artifact" },
        output: 'Published "Running" as artifact art-run, version 1 (1 files).',
        status: "running",
      },
    ]);
    expect(refs).toEqual([
      { id: "direct-1", artifactId: "a-direct", title: "Direct", version: 3 },
      {
        id: "hist-1",
        artifactId: "art-hist-1",
        title: 'Q4 "Perf" 报告',
        version: 12,
      },
    ]);

    // Deduplicates cleanly against savedArtifacts(data).
    expect(
      uniqueArtifactRefs([
        ...savedArtifacts({
          artifacts: [
            {
              id: "saved-hist",
              artifactId: "art-hist-1",
              title: 'Q4 "Perf" 报告',
              version: 12,
            },
          ],
        }),
        ...refs,
      ]),
    ).toEqual([
      {
        id: "saved-hist",
        artifactId: "art-hist-1",
        title: 'Q4 "Perf" 报告',
        version: 12,
      },
      { id: "direct-1", artifactId: "a-direct", title: "Direct", version: 3 },
    ]);
  });
});
