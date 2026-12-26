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
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { transcriptItems } from "../../src/ext/conversation/model/items";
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

const asked = row({
  id: "m1",
  seq: 1,
  author: "user",
  agentId: null,
  text: "go",
});

/** What a reply does, in order. */
type Part =
  | { kind: "think"; text: string }
  | { kind: "say"; text: string }
  | {
      kind: "tool";
      name: string;
      args: Record<string, unknown>;
      output: string;
      failed?: boolean;
      approval?: boolean;
      details?: unknown;
    };

const bash = (command: string, output = "ok", failed = false): Part => ({
  kind: "tool",
  name: "bash",
  args: { command },
  output,
  failed,
});
const askUser = (question: string, output: string): Part => ({
  kind: "tool",
  name: "ask_user",
  args: { question, options: [{ title: "yes" }, { title: "no" }] },
  output,
});

interface Frame {
  /** What the frame is, for a failure message. */
  at: string;
  rows: MessageView[];
  sessions: ReadonlyMap<string, SessionLive>;
  /** The long blocks of words written so far, each in full. */
  written: string[];
}

function session(
  messages: ViewMessageRow[],
  streaming: AgentMessage | undefined,
  question?: { text: string; id: string },
): ReadonlyMap<string, SessionLive> {
  return new Map([
    [
      "s-ada",
      {
        rows: messages,
        coreStreaming: undefined,
        streamed: streaming,
        progress: new Map(),
        question: question?.text,
        questionId: question?.id,
        unreadable: false,
      } as SessionLive,
    ],
  ]);
}

function assistant(at: number, content: unknown[]): AgentMessage {
  return { role: "assistant", content, timestamp: at } as never;
}

/** The parts cut into model messages: each ends at its tool call, or at the end. */
function messagesOf(parts: readonly Part[]): Part[][] {
  const out: Part[][] = [[]];
  for (const part of parts) {
    out.at(-1)!.push(part);
    if (part.kind === "tool") out.push([]);
  }
  if (out.at(-1)!.length === 0) out.pop();
  return out;
}

function content(part: Part, id: string, chars?: number): unknown {
  if (part.kind === "think")
    return { type: "thinking", thinking: part.text.slice(0, chars) };
  if (part.kind === "say")
    return { type: "text", text: part.text.slice(0, chars) };
  return { type: "toolCall", id, name: part.name, arguments: part.args };
}

/** The reply as the host saves it once the run ends. */
function finished(parts: readonly Part[]): MessageView {
  let end = parts.length;
  while (end > 0 && parts[end - 1]!.kind === "say") end -= 1;
  const activity = parts.flatMap((part, i) =>
    part.kind === "tool"
      ? [
          {
            id: `call${i}`,
            name: part.name,
            input: part.args,
            output: part.output,
            details: part.details,
            status: part.failed ? "failed" : "completed",
          },
        ]
      : [],
  );
  const process = parts.slice(0, end).map((part, i) =>
    part.kind === "tool"
      ? { type: "tool", id: `call${i}` }
      : {
          type: part.kind === "think" ? "thinking" : "text",
          text: part.text,
        },
  );
  const answer = parts
    .slice(end)
    .map((part) => (part.kind === "say" ? part.text : ""))
    .join("\n\n");
  return row({ status: "done", text: answer, data: { activity, process } });
}

/** Every frame of a reply as it streams in, a few characters at a time, and once it has ended. */
function framesOf(parts: readonly Part[], step = 7): Frame[] {
  const frames: Frame[] = [];
  const landed: ViewMessageRow[] = [
    {
      entryId: "e1",
      seq: 2,
      at: 0,
      message: { role: "user", content: "go", timestamp: 1 } as never,
    },
  ];
  const written: string[] = [];
  const working = row({ status: "working", data: { runFrom: 1 } });
  const waiting = row({ status: "waiting_for_input", data: { runFrom: 1 } });
  let seq = 2;
  let at = 10;
  let index = 0;
  const push = (
    label: string,
    reply: MessageView,
    streaming: AgentMessage | undefined,
    question?: { text: string; id: string },
  ) =>
    frames.push({
      at: label,
      rows: [asked, reply],
      sessions: session([...landed], streaming, question),
      written: [...written],
    });
  for (const message of messagesOf(parts)) {
    at += 10;
    const first = index;
    const done: unknown[] = [];
    for (const [offset, part] of message.entries()) {
      const id = `call${first + offset}`;
      if (part.kind !== "tool") {
        for (let chars = 0; chars < part.text.length; chars += step)
          push(
            `part ${first + offset} at ${chars}`,
            working,
            assistant(at, [...done, content(part, id, chars)]),
          );
      }
      done.push(content(part, id));
      push(`part ${first + offset} whole`, working, assistant(at, [...done]));
      if (part.kind === "say") written.push(part.text);
    }
    landed.push({
      entryId: `e${(seq += 1)}`,
      seq,
      at: 0,
      message: assistant(at, done),
    });
    index += message.length;
    const last = message.at(-1)!;
    if (last.kind !== "tool") continue;
    const id = `call${index - 1}`;
    const question =
      last.name === "ask_user"
        ? { text: String(last.args.question), id }
        : last.approval
          ? { text: `Approve running ${last.name}?`, id: `approval:${id}` }
          : undefined;
    push(`call ${id} running`, working, undefined);
    if (question !== undefined)
      push(`call ${id} waiting`, waiting, undefined, question);
    landed.push({
      entryId: `e${(seq += 1)}`,
      seq,
      at: 0,
      message: {
        role: "toolResult",
        toolCallId: id,
        toolName: last.name,
        content: [{ type: "text", text: last.output }],
        details: last.details,
        isError: last.failed === true,
        timestamp: 1,
      } as never,
    });
    push(`call ${id} ended`, working, undefined);
  }
  frames.push({
    at: "finished",
    rows: [asked, finished(parts)],
    sessions: new Map(),
    written: [...written],
  });
  return frames;
}

function inputOf(
  frame: Pick<Frame, "rows" | "sessions">,
  width: number,
  locale: "en" | "zh" = "en",
  open: (key: string) => boolean = () => false,
): ItemsInput {
  const framed = width >= 40 ? width - 4 : width;
  return {
    rows: frame.rows,
    members,
    agents: [ADA, BEN],
    kind: "group",
    sessions: frame.sessions,
    locale,
    reviewKey: "Alt+R",
    stepsOpen: open,
    widths: { framed, bare: width },
  } as ItemsInput;
}

function screenOf(
  items: readonly TranscriptItem[],
  width: number,
  locale: "en" | "zh" = "en",
): string[] {
  const config = testConfig();
  const column = new TranscriptColumn(
    renderItem,
    createStyles(() => config.theme),
    () => ({
      items,
      previewLines: 5,
      theme: config.theme,
      locale,
      isExpanded: () => false,
    }),
    () => ({ anchor: undefined, height: 10_000 }),
  );
  return column
    .render(width)
    .map((line) => stripVTControlCharacters(line).trimEnd());
}

const draw = (
  frame: Pick<Frame, "rows" | "sessions">,
  width = 60,
  locale: "en" | "zh" = "en",
) => screenOf(transcriptItems(inputOf(frame, width, locale)), width, locale);

/** A screen line without the reply frame around it. */
const inside = (line: string) =>
  line.replace(/^│ ?/, "").replace(/\s*│$/, "").trimEnd();
const body = (lines: readonly string[]) =>
  lines.filter((line) => !/^[╭╰]/.test(line)).map(inside);

const frameAt = (frames: readonly Frame[], label: string) => {
  const found = frames.find((frame) => frame.at === label);
  if (found === undefined) throw new Error(`no frame ${label}`);
  return found;
};

const LIST =
  "Cases I will test:\n\n1. the button stays grey for 60 seconds\n2. five wrong codes lock it\n3. an expired code can be resent\n4. offline restores the button";
const QUESTION = "Fall back to e-mail when the text cannot be sent?";

describe("words already shown stay", () => {
  const parts: Part[] = [
    { kind: "say", text: LIST },
    askUser(QUESTION, "Selected: yes"),
    { kind: "say", text: "Added one more test." },
  ];

  it("keeps a list written before a question, while waiting, after the answer and once done", () => {
    for (const frame of framesOf(parts).filter((one) =>
      /running|waiting|ended|finished|part 2/.test(one.at),
    )) {
      const screen = draw(frame).join("\n");
      expect(screen, frame.at).toContain("4. offline restores the button");
      expect(screen, frame.at).toContain("Cases I will test:");
    }
  });
});

/** A seeded generator, so a failing case is the same case every run. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}

type Make = (name: string, started: boolean) => Part | undefined;

const WEIGHTED: readonly [weight: number, make: Make][] = [
  [5, (name) => ({ kind: "think", text: `weighing ${name}\nand then more` })],
  [5, (name) => ({ kind: "say", text: `Now ${name} next.` })],
  [5, (name) => bash(`run ${name}`, `out ${name}`)],
  [1, (name) => ({ kind: "say", text: `- ${name} first\n- ${name} second` })],
  [
    1,
    (name) => ({
      kind: "say",
      text: `${name} opens a sentence that is long enough to need a second line at this width, surely ${name}tail.`,
    }),
  ],
  [1, (name) => askUser(`Keep ${name}?`, "Selected: yes")],
  [1, (_, started) => (started ? { kind: "say", text: "" } : undefined)],
  [1, (name) => bash(`run ${name}`, `out ${name}`, true)],
  [
    1,
    (name) => ({
      kind: "tool",
      name: "bash",
      args: { command: `clean ${name}` },
      output: "",
      approval: true,
    }),
  ],
];

const TOTAL_WEIGHT = WEIGHTED.reduce((sum, [weight]) => sum + weight, 0);

function reply(seed: number): Part[] {
  const next = random(seed + 1);
  const parts: Part[] = [];
  const count = 1 + next(7);
  for (let i = 0; i < count; i += 1) {
    let pick = next(TOTAL_WEIGHT);
    const [, make] = WEIGHTED.find(([weight]) => (pick -= weight) < 0)!;
    const part = make(`s${seed}n${i}`, parts.length > 0);
    parts.push(part ?? bash(`run s${seed}n${i}`, "out"));
  }
  return parts;
}

/** The words a long block must keep on screen: its last marker word. */
const markers = (text: string) =>
  text.includes("\n") || text.length > 60
    ? (text.match(/s\d+n\d+(?:tail| second)/g) ?? [])
    : [];

describe("a thought between a replaced sentence and the next", () => {
  const parts: Part[] = [
    bash("one"),
    { kind: "say", text: "Now one next." },
    { kind: "think", text: "weighing it\nand then more" },
    { kind: "say", text: "Now two next." },
    bash("two"),
  ];

  it.each([36, 100])(
    "is not brought out when the next sentence replaces the first, at %i columns",
    (width) => {
      let height = 0;
      for (const frame of framesOf(parts, 3)) {
        const screen = draw(frame, width);
        const where = `${frame.at}\n${screen.join("\n")}`;
        expect(screen.length, where).toBeGreaterThanOrEqual(height);
        if (frame.at.startsWith("part 3"))
          expect(screen.join("\n"), where).not.toContain("Thinking");
        height = screen.length;
      }
    },
  );
});

const SEEDS_PER_WIDTH = 750;

describe("a reply in any order of thoughts, words, calls and questions", () => {
  it.each([
    [36, 0],
    [40, 1],
    [60, 2],
    [100, 3],
  ])(
    "never gets shorter and never loses a long block, at %i columns",
    (width, share) => {
      for (let at = 0; at < SEEDS_PER_WIDTH; at += 1) {
        const seed = share * SEEDS_PER_WIDTH + at;
        const parts = reply(seed);
        let height = 0;
        for (const frame of framesOf(parts, 23)) {
          const screen = draw(frame, width);
          const where = `seed ${seed}, ${frame.at}\n${JSON.stringify(parts)}\n${screen.join("\n")}`;
          expect(screen.length, where).toBeGreaterThanOrEqual(height);
          height = screen.length;
          const text = body(screen).join(" ").replace(/\s+/g, " ");
          for (const said of frame.written)
            for (const marker of markers(said))
              expect(text, where).toContain(marker);
        }
      }
    },
  );
});

describe("a reply whose session is read but holds nothing yet", () => {
  it("keeps saying it is replying", () => {
    const working = row({ status: "working", data: { runFrom: 1 } });
    for (const streaming of [
      undefined,
      assistant(20, [{ type: "text", text: "" }]),
    ]) {
      const screen = draw({
        rows: [asked, working],
        sessions: session([], streaming),
      });
      expect(body(screen)).toContain("· Replying…");
    }
  });
});

describe("the steps of a reply", () => {
  const sentence: Part = { kind: "say", text: "Reading the code first." };

  it("keeps the first sentence on its line and appends the running tool", () => {
    const frames = framesOf([sentence, bash("cat parse.ts")]);
    expect(body(draw(frameAt(frames, "part 0 whole")))).toEqual([
      "› go",
      "",
      "Reading the code first.",
    ]);
    expect(body(draw(frameAt(frames, "call call1 running")))).toEqual([
      "› go",
      "",
      "▸ Reading the code first. · $ cat parse.ts",
    ]);
  });

  it("cuts the tool's title, not the sentence, when the line is full", () => {
    const frames = framesOf([sentence, bash(`cat ${"deep/".repeat(20)}x`)]);
    const line = body(draw(frameAt(frames, "call call1 running"), 44)).at(-1)!;
    expect(line).toContain("▸ Reading the code first. · $ cat");
    expect(line.endsWith("...") || line.endsWith("…")).toBe(true);
  });

  it("puts a later sentence where it was written, with the latest tool after it", () => {
    const frames = framesOf([
      sentence,
      bash("cat parse.ts"),
      { kind: "say", text: "Now the view." },
      bash("cat view.ts"),
    ]);
    const before = body(draw(frameAt(frames, "part 2 whole")));
    const after = body(draw(frameAt(frames, "call call3 running")));
    expect(before.indexOf("Now the view.")).toBe(before.length - 1);
    expect(after.slice(-2)).toEqual([
      "▸ Working (2 tools so far)",
      "Now the view. · $ cat view.ts",
    ]);
    expect(after.length).toBe(before.length);
    expect(body(draw(frameAt(frames, "finished"))).slice(-2)).toEqual([
      "▸ Used 2 tools",
      "Now the view. · $ cat view.ts",
    ]);
  });

  it("gives the second line to the words that follow, with no blank line between", () => {
    const frames = framesOf([
      sentence,
      bash("a"),
      { kind: "say", text: "Then this." },
      bash("b"),
      { kind: "say", text: LIST },
    ]);
    const lines = body(draw(frameAt(frames, "finished")));
    const head = lines.indexOf("▸ Used 2 tools");
    expect(head).toBeGreaterThan(0);
    expect(lines[head + 1]).toBe("Cases I will test:");
  });

  it("has no blank line between words and the steps line under them", () => {
    const frames = framesOf([{ kind: "say", text: LIST }, bash("a")]);
    const lines = body(draw(frameAt(frames, "finished")));
    const head = lines.findIndex((line) => line.startsWith("▸"));
    expect(lines[head - 1]).toBe("4. offline restores the button");
  });

  it("folds each stretch between long blocks under its own line, where it was", () => {
    const frames = framesOf([
      bash("one"),
      { kind: "say", text: LIST },
      bash("two"),
      bash("three"),
    ]);
    const lines = body(draw(frameAt(frames, "finished")));
    const heads = lines.filter((line) => line.startsWith("▸"));
    expect(heads).toEqual(["▸ Used 1 tool", "▸ Used 2 tools"]);
    expect(lines.indexOf("▸ Used 1 tool")).toBeLessThan(
      lines.indexOf("Cases I will test:"),
    );
  });

  it("says why the last failed call failed", () => {
    const frames = framesOf([
      bash("a", "first went wrong", true),
      bash(
        "b",
        "running\n\nError: port 80 is in use\n    at listen (net.js:1)\n    at main (a.js:2)\n",
        true,
      ),
    ]);
    const screen = draw(frameAt(frames, "finished"), 80).join("\n");
    expect(screen).toContain("2 failed: Error: port 80 is in use");
    expect(screen).not.toContain("net.js");
  });

  it("reads the words out of a result that is an object", () => {
    const frames = framesOf([
      bash("a", '{"isError":true,"content":"unknown tool: nope"}', true),
    ]);
    const screen = draw(frameAt(frames, "finished"), 80).join("\n");
    expect(screen).toContain("1 failed: unknown tool: nope");
  });

  it("keeps the failure on one line", () => {
    const frames = framesOf([bash("a", `bad ${"x".repeat(200)}`, true)]);
    const lines = draw(frameAt(frames, "finished"), 50);
    expect(lines.filter((line) => line.includes("bad"))).toHaveLength(1);
  });
});

describe("waiting for an answer", () => {
  const frames = framesOf([
    { kind: "say", text: "One thing to decide first." },
    askUser(QUESTION, "Selected: yes — by mail"),
  ]);

  it("says the question in one place only, the waiting line", () => {
    const screen = draw(frameAt(frames, "call call1 waiting"), 100).join("\n");
    expect(screen.split(QUESTION)).toHaveLength(2);
    expect(screen).toContain("Waiting for you (Alt+R answer)");
    expect(screen).not.toContain("ask_user");
  });

  it("keeps the question where it stands when the answer replaces the waiting words", () => {
    const at = (label: string) => body(draw(frameAt(frames, label), 100));
    const waiting = at("call call1 waiting");
    const after = at("call call1 ended");
    const line = waiting.indexOf(`· ${QUESTION}`);
    expect(line).toBeGreaterThan(0);
    expect(after[line]).toBe(`· ${QUESTION}`);
    expect(waiting[line + 1]).toBe("  Waiting for you (Alt+R answer)");
    expect(after[line + 1]).toBe("  You answered: yes — by mail");
  });

  it("leaves a record of the question and the answer in the waiting line's place", () => {
    const after = body(draw(frameAt(frames, "call call1 ended"), 100));
    expect(after).toContain(`· ${QUESTION}`);
    expect(after).toContain("  You answered: yes — by mail");
    expect(after.join("\n")).not.toContain("ask_user");
    const done = body(draw(frameAt(frames, "finished"), 100));
    expect(done).toContain("  You answered: yes — by mail");
  });

  it("says so in Chinese", () => {
    const done = draw(frameAt(frames, "finished"), 100, "zh").join("\n");
    expect(done).toContain("你答：yes — by mail");
  });

  it("says nobody answered when the question was given up", () => {
    const given = framesOf([askUser(QUESTION, "No answer from the user.")]);
    const done = draw(frameAt(given, "finished"), 100).join("\n");
    expect(done).toContain("Not answered");
    expect(done).not.toContain("You answered");
  });

  it("reads the answer from what the call returned as data", () => {
    const given = framesOf([
      {
        kind: "tool",
        name: "ask_user",
        args: { question: QUESTION },
        output: "whatever",
        details: { kind: "selection", selections: ["a", "b"] },
      },
    ]);
    expect(draw(frameAt(given, "finished"), 100).join("\n")).toContain(
      "You answered: a, b",
    );
  });

  it("asks for an approval on the steps line, so that nothing shrinks after it", () => {
    const given = framesOf([
      { kind: "say", text: "Cleaning up." },
      {
        kind: "tool",
        name: "bash",
        args: { command: "rm -r out" },
        output: "",
        approval: true,
      },
    ]);
    const waiting = draw(frameAt(given, "call call1 waiting"), 100);
    const after = draw(frameAt(given, "call call1 ended"), 100);
    expect(waiting.join("\n")).toContain("Approve running bash?");
    expect(waiting.join("\n")).toContain("Alt+R");
    expect(waiting.join("\n")).toContain("$ rm -r out");
    expect(after.length).toBeGreaterThanOrEqual(waiting.length);
  });
});

describe("what a finished row is remembered by", () => {
  const done = finished([
    { kind: "say", text: "Looking." },
    bash("one"),
    { kind: "say", text: LIST },
    bash("two"),
  ]);
  const rows = [asked, done];
  const calls = (items: readonly TranscriptItem[]) =>
    items.flatMap((item) => (item.kind === "tool" ? [item.tool.input] : []));

  it("unfolds a later stretch on its own after it was drawn folded", () => {
    const frame = { rows, sessions: new Map<string, SessionLive>() };
    const lines = (items: readonly TranscriptItem[]) =>
      items.flatMap((item) => (item.kind === "steps" ? [item.key] : []));
    const folded = transcriptItems(inputOf(frame, 60));
    const [, second] = lines(folded);
    expect(calls(folded)).toEqual([]);
    const opened = transcriptItems(
      inputOf(frame, 60, "en", (key) => key === second),
    );
    expect(calls(opened)).toEqual([{ command: "two" }]);
  });

  it("sorts the words again when the width changes", () => {
    const short = finished([
      { kind: "say", text: "A sentence of about thirty columns." },
      bash("one"),
    ]);
    const frame = {
      rows: [asked, short],
      sessions: new Map<string, SessionLive>(),
    };
    expect(body(draw(frame, 80)).join("\n")).toContain(
      "▸ A sentence of about thirty columns. · $ one",
    );
    expect(body(draw(frame, 36))).toContain("▸ Used 1 tool");
    expect(body(draw(frame, 80)).join("\n")).toContain(
      "▸ A sentence of about thirty columns. · $ one",
    );
  });
});
