import type {
  AgentMessage,
  MemberView,
  MessageView,
  ViewMessageRow,
} from "@eta/client-contracts";
import type { Locale } from "../../src/config/types";
import type {
  ItemsInput,
  SessionLive,
} from "../../src/ext/conversation/model/items";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { activityOf } from "../../src/ext/conversation/model/activity";
import { transcriptItems } from "../../src/ext/conversation/model/items";
import {
  TOOL_WORDS,
  toolWordMessages,
} from "../../src/ext/conversation/model/tool-words";
import { renderItem } from "../../src/ext/conversation/render";
import { TranscriptColumn } from "../../src/ext/conversation/transcript/column";
import { createStyles } from "../../src/ui/styles";
import { testConfig } from "../ui-support/config";

const ADA = { id: "agent-ada-0001", name: "Ada" };
const BEN = { id: "agent-ben-0002", name: "Ben" };
const members: MemberView[] = [
  { agentId: ADA.id, sessionId: "s-ada", lastSeq: 0, status: "working" },
  { agentId: BEN.id, sessionId: "s-ben", lastSeq: 0, status: "idle" },
];

function row(patch: Partial<MessageView> = {}): MessageView {
  return {
    id: "m2",
    conversationId: "c1",
    seq: 2,
    kind: "message",
    author: "agent",
    agentId: ADA.id,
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
    ...patch,
  };
}

interface Call {
  id: string;
  name: string;
  input?: unknown;
  output?: string;
  status?: "completed" | "failed";
  details?: unknown;
}

const call = (
  id: string,
  name: string,
  input: unknown,
  patch: Partial<Call> = {},
): Call => ({ id, name, input, output: "ok", status: "completed", ...patch });

const ask = (id: string, output = "Selected: yes", patch: Partial<Call> = {}) =>
  call(
    id,
    "ask_user",
    { question: "Fall back to e-mail?" },
    { output, ...patch },
  );

function finished(parts: (Call | string)[], text = ""): MessageView {
  return row({
    text,
    data: {
      process: parts.map((part) =>
        typeof part === "string"
          ? { type: "text", text: part }
          : { type: "tool", id: part.id },
      ),
      activity: parts.filter((part) => typeof part !== "string"),
    },
  });
}

function input(
  rows: MessageView[],
  options: {
    locale?: Locale;
    open?: boolean;
    folding?: boolean;
    sessions?: ReadonlyMap<string, SessionLive>;
  } = {},
): ItemsInput {
  return {
    rows,
    members,
    agents: [ADA, BEN],
    kind: "group",
    sessions: options.sessions ?? new Map(),
    locale: options.locale ?? "en",
    reviewKey: "Alt+R",
    stepsOpen:
      options.folding === false ? undefined : () => options.open === true,
    widths: { framed: 96, bare: 100 },
  };
}

function screen(
  rows: MessageView[],
  options: Parameters<typeof input>[1] & { expandTools?: boolean } = {},
): string {
  const config = testConfig();
  const items = transcriptItems(input(rows, options));
  const column = new TranscriptColumn(
    renderItem,
    createStyles(() => config.theme),
    () => ({
      items,
      previewLines: 5,
      theme: config.theme,
      locale: options.locale ?? "en",
      isExpanded: () => options.expandTools === true,
    }),
    () => ({ anchor: undefined, height: 10_000 }),
  );
  return column
    .render(100)
    .map((line) =>
      stripVTControlCharacters(line)
        .replace(/^│ ?/, "")
        .replace(/\s*│$/, "")
        .trimEnd(),
    )
    .join("\n");
}

const lineCount = (text: string) => text.split("\n").length;
const occurrences = (text: string, part: string) => text.split(part).length - 1;

function liveSession(
  messages: AgentMessage[],
  streaming: AgentMessage | undefined,
  question?: string,
): ReadonlyMap<string, SessionLive> {
  const rows: ViewMessageRow[] = [
    {
      entryId: "e1",
      seq: 1,
      at: 0,
      message: { role: "user", content: "go", timestamp: 1 } as never,
    },
    ...messages.map((message, at) => ({
      entryId: `e${at + 2}`,
      seq: at + 2,
      at: 0,
      message,
    })),
  ];
  return new Map([
    [
      "s-ada",
      {
        rows,
        coreStreaming: undefined,
        streamed: streaming,
        progress: new Map(),
        question,
        questionId: undefined,
        unreadable: false,
      },
    ],
  ]);
}

const said = (at: number, content: unknown[]) =>
  ({ role: "assistant", content, timestamp: at }) as never as AgentMessage;
const words = (text: string) => ({ type: "text", text });
const toolCall = (id: string, name: string, args: unknown) => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});
const result = (id: string, name: string, text: string) =>
  ({
    role: "toolResult",
    toolCallId: id,
    toolName: name,
    content: [{ type: "text", text }],
    isError: false,
    timestamp: 1,
  }) as never as AgentMessage;

const running = (status: MessageView["status"] = "working") =>
  row({ status, data: { runFrom: 1 } });

describe("a question and its answer are part of the reply", () => {
  const rows = () => [
    finished([
      call("a", "bash", { command: "one" }),
      ask("q", "Selected: yes — by mail"),
      call("b", "bash", { command: "two" }),
    ]),
  ];

  it("keeps them out of the tools and the count", () => {
    const folded = screen(rows());
    expect(folded).toContain("Fall back to e-mail?");
    expect(folded).toContain("You answered: yes — by mail");
    expect(occurrences(folded, "▸ Used 1 tool")).toBe(2);
    expect(folded).not.toContain("Used 2");
    expect(folded).not.toContain("Used 3");
  });

  it.each([
    ["unfolded", { open: true, expandTools: true }],
    ["shown without folding", { folding: false, expandTools: true }],
  ])("shows no internal words when %s", (_, options) => {
    const shown = screen(rows(), options);
    expect(shown).toContain("You answered: yes — by mail");
    expect(shown).not.toContain("ask_user");
    expect(shown).not.toContain("Selected:");
    expect(occurrences(shown, "Fall back to e-mail?")).toBe(1);
  });

  it("is not a failed tool when the question failed", () => {
    const shown = screen([
      finished([
        call("a", "bash", { command: "one" }),
        ask("q", "boom", { status: "failed" }),
      ]),
    ]);
    expect(shown).toContain("Not answered");
    expect(shown).not.toContain("failed");
  });

  it("says nothing of a call that names no question", () => {
    const shown = screen(
      [
        finished(
          [call("q", "ask_user", {}, { output: "Selected: x" })],
          "done",
        ),
      ],
      { open: true, expandTools: true },
    );
    expect(shown).toContain("done");
    expect(shown).not.toContain("ask_user");
    expect(shown).not.toContain("Selected:");
  });

  it("still says the reply is under way while the question is being put", () => {
    const sessions = liveSession(
      [],
      said(5, [toolCall("q", "ask_user", { question: "Why?" })]),
    );
    const shown = screen([running()], { sessions });
    expect(shown).toContain("Replying");
    expect(shown).not.toContain("ask_user");
  });

  it.each([true, false])(
    "puts the waiting question under itself and hides the call (folding %s)",
    (folding) => {
      const sessions = liveSession(
        [said(5, [toolCall("q", "ask_user", { question: "Why?" })])],
        undefined,
        "Why?",
      );
      const shown = screen([running("waiting_for_input")], {
        sessions,
        folding,
        expandTools: true,
      });
      expect(shown).toContain("· Why?\n  Waiting for you (Alt+R answer)");
      expect(shown).not.toContain("ask_user");
      expect(occurrences(shown, "Why?")).toBe(1);
    },
  );

  it("names no tool in the activity line while the question is put", () => {
    const sessions = liveSession(
      [],
      said(5, [toolCall("q", "ask_user", { question: "Why?" })]),
    );
    const activity = activityOf(
      {
        rows: [running()],
        members,
        agents: [ADA, BEN] as never,
        sessions,
        watches: [],
      },
      "en",
    );
    expect(activity.running[0]!.doing).toBeUndefined();
  });
});

describe("tool calls in words", () => {
  const titles = (calls: Call[], locale: Locale = "en") =>
    screen([finished(calls)], { locale, open: true });

  it("says who was mentioned and what was drafted", () => {
    const calls = [
      call("a", "mention", { agents: ["Ada", "Ben"], message: "hi" }),
      call("b", "draft_task", { title: "SMS login", goal: "g" }),
    ];
    expect(titles(calls)).toContain("✓ Mention Ada, Ben");
    expect(titles(calls)).toContain("✓ Draft a task: SMS login");
    const zh = titles(calls, "zh");
    expect(zh).toContain("✓ 叫上 Ada、Ben");
    expect(zh).toContain("✓ 拟任务草稿：SMS login");
    expect(zh).not.toContain("mention");
    expect(zh).not.toContain("draft_task");
  });

  it("uses the words on the folded line, the running line and the activity line", () => {
    const one = screen([
      finished(["Calling.", call("a", "mention", { agents: ["Ada"] })]),
    ]);
    expect(one).toContain("▸ Calling. · Mention Ada");
    const sessions = liveSession(
      [],
      said(5, [toolCall("a", "draft_task", { title: "SMS login" })]),
    );
    expect(screen([running()], { sessions })).toContain(
      "▸ Running: Draft a task: SMS login (1 so far)",
    );
    const activity = activityOf(
      {
        rows: [running()],
        members,
        agents: [ADA, BEN] as never,
        sessions,
        watches: [],
      },
      "zh",
    );
    expect(activity.running[0]!.doing).toBe("拟任务草稿：SMS login");
  });

  it("keeps the raw name and arguments of a tool it has no words for", () => {
    expect(titles([call("a", "brand_new_tool", { query: "abc" })])).toContain(
      "✓ brand_new_tool abc",
    );
    expect(titles([call("a", "constructor", { query: "abc" })])).toContain(
      "✓ constructor abc",
    );
  });

  it("reads a list the host kept as JSON text", () => {
    expect(
      titles([call("a", "mention", { agents: '["Ada","Ben"]' })]),
    ).toContain("✓ Mention Ada, Ben");
  });

  it.each([
    ["no arguments", undefined],
    ["text for arguments", '{"agents":["Ada"'],
    ["a missing list", { message: "hi" }],
    ["a list that is text", { agents: "Ada" }],
    ["an empty list", { agents: [] }],
    ["a list of other things", { agents: [1, null] }],
    ["a blank name", { agents: ["  "] }],
  ])("says only what it does for %s", (_, args) => {
    const shown = titles([call("a", "mention", args)]);
    expect(shown).toMatch(/✓ Mention members$/m);
    expect(shown).not.toContain("undefined");
    expect(shown).not.toContain("{");
    expect(shown).not.toContain("[");
  });

  it("names a member by id and says only what it does for an unknown one", () => {
    const known = titles([
      call("a", "set_group_steward", { conversationId: "c", agentId: BEN.id }),
    ]);
    expect(known).toContain("✓ Make steward: Ben");
    const unknown = titles([
      call("a", "set_group_steward", { conversationId: "c", agentId: "zzz" }),
      call("b", "add_group_members", {
        conversationId: "c",
        agentIds: [BEN.id, "zzz"],
      }),
    ]);
    expect(unknown).toMatch(/✓ Make steward$/m);
    expect(unknown).toMatch(/✓ Add members to the group$/m);
    expect(unknown).not.toContain("zzz");
  });

  it("leaves commands, edits and plans drawn as they were", () => {
    const shown = titles([
      call("a", "bash", { command: "ls" }),
      call("b", "create_step", {}, { details: { task: { content: "x" } } }),
    ]);
    expect(shown).toContain("$ ls");
    expect(shown).toContain("☰ Plan");
  });

  it("has words in both languages for every tool in the table", () => {
    for (const entry of Object.values(TOOL_WORDS)) {
      if (entry === "exchange") continue;
      for (const key of entry.keys)
        for (const locale of ["en", "zh"] as const)
          expect(toolWordMessages[locale][key], key).toBeTruthy();
    }
  });
});

describe("a sentence is not written twice in a row", () => {
  const SENTENCE = "Right, one more test.";
  const mention = call("a", "mention", { agents: ["Ada"] });

  it("drops it from the steps line when the words after say it again", () => {
    const shown = screen([finished([SENTENCE, mention], SENTENCE)]);
    expect(occurrences(shown, SENTENCE)).toBe(1);
    expect(shown).toMatch(/▸ Mention Ada$/m);
  });

  it("keeps the failure on the line", () => {
    const shown = screen([
      finished(
        [SENTENCE, { ...mention, status: "failed", output: "Error: no" }],
        SENTENCE,
      ),
    ]);
    expect(occurrences(shown, SENTENCE)).toBe(1);
    expect(shown).toContain("▸ Mention Ada · 1 failed: Error: no");
  });

  it("counts the tools when there are several", () => {
    const shown = screen([
      finished([SENTENCE, mention, { ...mention, id: "b" }], SENTENCE),
    ]);
    expect(occurrences(shown, SENTENCE)).toBe(1);
    expect(shown).toContain("▸ Used 2 tools");
  });

  it("keeps both when the words differ", () => {
    const shown = screen([finished([SENTENCE, mention], "Right, done.")]);
    expect(shown).toContain(`▸ ${SENTENCE} · Mention Ada`);
  });

  it("waits until the words are whole, then drops it without losing a line", () => {
    const earlier = [
      said(5, [words(SENTENCE), toolCall("a", "mention", { agents: ["Ada"] })]),
      result("a", "mention", "ok"),
    ];
    const writing = screen([running()], {
      sessions: liveSession(earlier, said(9, [words(SENTENCE)])),
    });
    expect(occurrences(writing, SENTENCE)).toBe(2);
    const done = screen([finished([SENTENCE, mention], SENTENCE)]);
    expect(occurrences(done, SENTENCE)).toBe(1);
    expect(lineCount(done)).toBe(lineCount(writing));
  });
});
