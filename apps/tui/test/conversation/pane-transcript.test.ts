/** The transcript of the conversation view: drawing on demand, where it stays, older rows, selecting. */
import { Buffer } from "node:buffer";
import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vitest";
import extension from "../../src/ext/conversation";
import { jumpToMessage } from "../../src/ext/conversation/jump";
import { until } from "../support/temp";
import { KEYS, realDelay } from "../ui-support/render";
import { ID, pane, reply, row, rows } from "./pane";

const drawn: string[] = [];

vi.mock("../../src/ext/conversation/render", async (original) => {
  const real =
    await original<typeof import("../../src/ext/conversation/render")>();
  return {
    ...real,
    renderItem: ((item, options) => {
      drawn.push(item.key);
      return real.renderItem(item, options);
    }) as typeof real.renderItem,
  };
});

afterEach(() => {
  drawn.length = 0;
  vi.restoreAllMocks();
});

const PAGE_UP = "\u001B[5~";
const BOTTOM = "\u001B[1;5F";
const TOP = "\u001B[1;5H";
const SELECT = "\u001Bv";
const SEARCH = "\u0006";

/** The message numbers on screen, top to bottom. */
const shown = (text: string) =>
  [...text.matchAll(/\bline (\d+)\b/g)].map((m) => Number(m[1]));

describe("drawing on demand", () => {
  it("draws only what shows when a long conversation opens, then the rest while idle", async () => {
    const p = await pane({ messages: rows(1, 3000), rows: 20 });
    expect(shown(p.text()).at(-1)).toBe(3000);
    await p.settle(1500);
    expect(new Set(drawn).size).toBe(3000);
    expect(drawn.length).toBe(3000);
  });

  it("draws the first screen before most items are drawn", async () => {
    const opening = pane({ messages: rows(1, 3000), rows: 20 });
    await Promise.resolve();
    expect(drawn.length).toBeLessThan(400);
    await opening;
  });

  it("redraws only the item that changed while a reply streams", async () => {
    const running = (text: string) => [
      ...rows(1, 30),
      reply(31, "a1", { text, revision: text.length }),
    ];
    const p = await pane({ messages: running("first"), rows: 20 });
    await p.settle(200);
    drawn.length = 0;
    p.push(running("first and more"));
    await p.settle();
    expect(p.text()).toContain("first and more");
    expect(drawn.filter((key) => !key.includes("31"))).toEqual([]);
  });

  it("does not draw the screen again while nothing moves", async () => {
    const p = await pane({ messages: rows(1, 200), rows: 20 });
    await p.settle(500);
    const render = vi.spyOn(p.look.tui, "requestRender");
    await realDelay(300);
    expect(render).not.toHaveBeenCalled();
  });
});

describe("where the transcript stays", () => {
  async function scrolledUp(options: { columns?: number } = {}) {
    const p = await pane({
      messages: rows(101, 160),
      rows: 20,
      columns: options.columns ?? 60,
      hasMore: true,
      answers: {
        "conversations.history": () => ({
          messages: rows(51, 100),
          hasMore: false,
        }),
      },
    });
    await p.press(PAGE_UP);
    await p.press(PAGE_UP);
    await p.settle();
    return p;
  }
  const top = (p: { text: () => string }) => shown(p.text())[0];

  it("follows the newest line at the bottom", async () => {
    const p = await pane({ messages: rows(1, 40), rows: 20 });
    p.push(rows(1, 41));
    await p.settle();
    expect(shown(p.text()).at(-1)).toBe(41);
  });

  it("keeps the line being read while new rows and older rows arrive, and says there is more below", async () => {
    const p = await scrolledUp();
    const reading = top(p);
    p.push(rows(101, 170));
    await p.settle();
    expect(top(p)).toBe(reading);
    expect(p.text()).toContain("Ctrl+End bottom");
    p.push(rows(90, 170));
    await p.settle();
    expect(top(p)).toBe(reading);
    await p.press(BOTTOM);
    await p.settle();
    expect(shown(p.text()).at(-1)).toBe(170);
    expect(p.text()).not.toContain("Ctrl+End bottom");
  });

  it("keeps the line being read across a change of width", async () => {
    const long = Array.from({ length: 60 }, (_, i) =>
      row(i + 1, { text: `line ${i + 1} ${"and more ".repeat(6)}` }),
    );
    const p = await pane({ messages: long, rows: 20, columns: 100 });
    await p.press(PAGE_UP);
    await p.press(PAGE_UP);
    await p.settle();
    const reading = top(p);
    p.resize(30, 20);
    await p.settle();
    expect(top(p)).toBe(reading);
  });

  it("asks for older rows once on reaching the top, and keeps the view", async () => {
    const p = await scrolledUp();
    const asked = () => p.calls.filter((c) => c.op === "conversations.history");
    await p.press(TOP);
    await p.settle();
    expect(top(p)).toBe(101);
    expect(asked()).toHaveLength(1);
    await p.press(TOP);
    await p.settle();
    expect(top(p)).toBe(51);
    expect(asked()).toHaveLength(1);
  });

  it("says older rows are being read, and tries again after a failure", async () => {
    let fail: (error: Error) => void = () => {};
    const p = await pane({
      messages: rows(101, 130),
      rows: 20,
      hasMore: true,
      answers: {
        "conversations.history": () =>
          new Promise((_, reject) => {
            fail = reject;
          }),
      },
    });
    await p.press(TOP);
    await p.settle();
    expect(p.text()).toContain("Loading earlier messages");
    fail(new Error("offline"));
    await p.settle();
    expect(p.notices).toContain("offline");
    await p.press("\u001B[1;2A");
    await p.settle();
    expect(
      p.calls.filter((c) => c.op === "conversations.history"),
    ).toHaveLength(2);
  });

  it("marks read only while in front and at the bottom", async () => {
    const reads = (p: { calls: { op: string; args: object }[] }) =>
      p.calls.filter((c) => c.op === "conversations.read").map((c) => c.args);
    const p = await pane({ messages: rows(1, 40), rows: 20 });
    expect(reads(p)).toMatchObject([{ seq: 40 }]);
    await p.press(PAGE_UP);
    p.push(rows(1, 41));
    await p.settle();
    expect(reads(p)).toHaveLength(1);
    await p.press(BOTTOM);
    await p.settle();
    expect(reads(p).at(-1)).toMatchObject({ seq: 41 });
    p.view.setVisible?.(false);
    p.push(rows(1, 42));
    await p.settle();
    expect(reads(p)).toHaveLength(2);
    p.view.setVisible?.(true);
    await p.settle();
    expect(p.text()).toContain("line 42");
  });
});

describe("the mouse wheel over the conversation", () => {
  const scrollable = () =>
    pane({
      messages: rows(101, 130),
      rows: 20,
      hasMore: true,
      answers: {
        "conversations.history": () => ({
          messages: rows(51, 100),
          hasMore: false,
        }),
      },
    });

  it("moves three rows a step", async () => {
    const p = await scrollable();
    const before = p.lines();
    await p.wheel(-1);
    await p.settle();
    expect(p.lines().slice(3, 10)).toEqual(before.slice(0, 7));
  });

  it("reads older messages on reaching the top", async () => {
    const p = await scrollable();
    await p.wheel(-30);
    await p.settle();
    expect(
      p.calls.filter((c) => c.op === "conversations.history"),
    ).toHaveLength(1);
    await p.wheel(-4);
    await p.settle();
    expect(shown(p.text())[0]).toBeLessThan(101);
  });
});

describe("going to a message of a conversation", () => {
  const history = "conversations.history";
  const older = {
    [history]: () => ({ messages: rows(51, 100), hasMore: false }),
  };

  it("does not call it gone before the conversation has arrived", async () => {
    const p = await pane({ messages: rows(101, 110), rows: 20 });
    p.ctx.wire.store.setState({ targets: {} });
    jumpToMessage(p.ctx.wire, ID, {
      messageId: "m111",
      seq: 111,
      needle: "line 111",
    });
    await p.settle();
    expect(p.notices).toEqual([]);
    p.push(rows(101, 111));
    await p.settle();
    expect(p.text()).toContain("line 111");
    expect(p.notices).toEqual([]);
  });

  it("waits to be in front before reading older pages", async () => {
    const p = await pane({
      messages: rows(101, 160),
      rows: 20,
      hasMore: true,
      answers: older,
    });
    const asked = () => p.calls.filter((c) => c.op === history);
    p.view.setVisible?.(false);
    jumpToMessage(p.ctx.wire, ID, {
      messageId: "m60",
      seq: 60,
      needle: "line 60",
    });
    await p.settle();
    expect(asked()).toEqual([]);
    p.view.setVisible?.(true);
    await p.settle(200);
    expect(asked()).toHaveLength(1);
    expect(p.text()).toContain("line 60");
  });
});

describe("the conversation with Captain", () => {
  it("is followed once however often it changes", async () => {
    const p = await pane({
      messages: rows(1, 2),
      info: { kind: "captain" },
    });
    for (const last of [3, 4, 5]) p.push(rows(1, last));
    await p.settle();
    expect(p.followed.filter((target) => target === "captain")).toHaveLength(1);
  });
});

describe("selecting with the keyboard", () => {
  it("moves by message and code block and copies the markdown", async () => {
    const written: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
      written.push(String(chunk));
      return true;
    }) as never);
    const markdown = "Run this:\n\n```sh\necho hi\n```\n\nthen rest";
    const p = await pane({
      messages: [
        row(1, { text: "question" }),
        reply(2, "a1", { text: markdown }),
      ],
      rows: 24,
      info: { kind: "captain" },
    });
    const copied = () =>
      written
        .flatMap((w) => [...w.matchAll(/\]52;c;([A-Za-z0-9+/=]*)/g)])
        .map((m) => Buffer.from(m[1]!, "base64").toString("utf8"));
    await p.press(SELECT);
    await p.press(KEYS.enter);
    expect(copied()).toEqual(["echo hi"]);
    await p.press(KEYS.escape);
    await p.press(SELECT);
    await p.press(KEYS.up);
    await p.press(KEYS.enter);
    expect(copied().at(-1)).toBe(markdown);
    await p.press(KEYS.up);
    await p.press(KEYS.enter);
    expect(copied().at(-1)).toBe("question");
    await p.press(KEYS.escape);
    await p.press("z");
    expect(p.text()).toContain("z");
  });

  it.each([
    ["k and j", "k", "j"],
    ["Ctrl+K and Ctrl+J", "\u000B", "\n"],
  ])("moves with %s as with the arrows", async (_name, up, down) => {
    const written: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
      written.push(String(chunk));
      return true;
    }) as never);
    const p = await pane({
      messages: [row(1, { text: "first" }), row(2, { text: "second" })],
      info: { kind: "captain" },
    });
    const copied = () =>
      written
        .flatMap((w) => [...w.matchAll(/\]52;c;([A-Za-z0-9+/=]*)/g)])
        .map((m) => Buffer.from(m[1]!, "base64").toString("utf8"));
    await p.press(SELECT);
    await p.press(up);
    expect(copied()).toEqual([]);
    await p.press(KEYS.enter);
    expect(copied().at(-1)).toBe("first");
    await p.press(down);
    await p.press(KEYS.enter);
    expect(copied().at(-1)).toBe("second");
  });

  it("colours the selected message and brings it on screen", async () => {
    const p = await pane({ messages: rows(1, 30), rows: 14 });
    const [colour] = p.look.styles.selection("|").split("|");
    const marked = () =>
      p
        .raw()
        .filter((line) => line.includes(colour!))
        .flatMap((line) => shown(line));
    expect(marked()).toEqual([]);
    await p.press(SELECT);
    expect(marked()).toEqual([30]);
    for (let i = 0; i < 20; i += 1) await p.press(KEYS.up);
    await p.settle();
    expect(marked()).toEqual([10]);
  });
});

describe("jumping to a message", () => {
  it("shows where it landed while selecting", async () => {
    const p = await pane({ messages: rows(1, 30), rows: 14 });
    const [colour] = p.look.styles.selection("|").split("|");
    const marked = () =>
      p
        .raw()
        .filter((line) => line.includes(colour!))
        .flatMap((line) => shown(line));
    await p.press(SELECT);
    jumpToMessage(p.ctx.wire, ID, { messageId: "m5", seq: 5, needle: "" });
    await p.settle();
    expect(marked()).toEqual([5]);
  });

  it("asks once and says once when the older page cannot be loaded", async () => {
    const p = await pane({
      messages: rows(101, 160),
      hasMore: true,
      answers: {
        "conversations.history": () => {
          throw new Error("the host broke");
        },
      },
      rows: 14,
    });
    jumpToMessage(p.ctx.wire, ID, { messageId: "m1", seq: 1, needle: "" });
    await p.settle(200);
    expect(
      p.calls.filter((call) => call.op === "conversations.history"),
    ).toHaveLength(1);
    expect(p.notices).toHaveLength(1);
    expect(p.notices[0]).toContain("the host broke");
  });
});

describe("search", () => {
  it("finds a line far above and says what it searches", async () => {
    const p = await pane({ messages: rows(1, 300), rows: 20, columns: 100 });
    await p.settle(500);
    const found = () => p.lines().filter((line) => line === "› line 7");
    expect(found()).toEqual([]);
    await p.press(SEARCH);
    for (const char of "line 7") await p.press(char);
    await p.settle(200);
    expect(found()).toHaveLength(1);
    expect(p.text()).toContain("Search covers what is shown");
  });
});

describe("selecting with the mouse", () => {
  it("copies on release without the frame, says so in the reader's language, and unfolds on a click", async () => {
    const written: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
      written.push(String(chunk));
      return true;
    }) as never);
    const p = await pane({
      messages: [reply(1, "a1", { text: "framed words" })],
      members: ["a1", "a2"].map((agentId) => ({
        agentId,
        sessionId: null,
        lastSeq: 0,
        status: "idle" as const,
      })),
      locale: "zh",
      rows: 16,
    });
    const row = p.lines().findIndex((l) => l.includes("framed words"));
    const at = (code: number, column: number, end = "M") =>
      `\u001B[<${code};${column};${row + 1}${end}`;
    await p.press(at(0, 1));
    await p.press(at(32, 40));
    await p.press(at(0, 40, "m"));
    await p.settle();
    const copied = written
      .flatMap((w) => [...w.matchAll(/\]52;c;([A-Za-z0-9+/=]*)/g)])
      .map((m) => Buffer.from(m[1]!, "base64").toString("utf8"));
    expect(p.lines()[row]).toMatch(/^│ framed words +│$/);
    expect(copied.at(-1)).toBe("framed words");
    expect(p.notices).toContain("已复制");
    await p.press(at(0, 5));
    await p.press(at(32, 20));
    await p.press(at(0, 20, "m"));
    await p.settle();
    const partial = written
      .flatMap((w) => [...w.matchAll(/\]52;c;([A-Za-z0-9+/=]*)/g)])
      .map((m) => Buffer.from(m[1]!, "base64").toString("utf8"));
    expect(partial.at(-1)).toBe("amed words");
  });
});

describe("clicking", () => {
  it("unfolds the collapsed line clicked, and keeps it open when the reply changes", async () => {
    const message = (revision: number) =>
      reply(1, "a1", { text: "answer", thinking: "secret plan", revision });
    const p = await pane({ messages: [message(1)], rows: 16 });
    expect(p.text()).not.toContain("secret plan");
    const row = p.lines().findIndex((l) => l.includes("Thinking"));
    await p.press(`\u001B[<0;5;${row + 1}M`);
    await p.press(`\u001B[<0;5;${row + 1}m`);
    await p.settle();
    expect(p.text()).toContain("secret plan");
    p.push([message(2)]);
    await p.settle();
    expect(p.text()).toContain("secret plan");
  });
});

describe("the hint and the edges", () => {
  it("names the key back in Chinese, counts the lines when none is bound", async () => {
    const zh = await pane({ messages: rows(1, 40), rows: 20, locale: "zh" });
    await zh.press(PAGE_UP);
    await zh.settle();
    expect(zh.text()).toContain("回到最下面");
    const keys = (await import("../ui-support/config")).testConfig()
      .keybindings;
    const unbound = await pane({
      messages: rows(1, 40),
      rows: 20,
      config: { keybindings: { ...keys, "transcript.bottom": [] } },
    });
    await unbound.press(PAGE_UP);
    await unbound.settle();
    expect(unbound.text()).toMatch(/↓ \d+ lines below/);
  });

  it("draws nothing for an empty conversation and moves nowhere", async () => {
    const p = await pane({ messages: [], rows: 12 });
    await p.press(PAGE_UP);
    await p.press(TOP);
    await p.press(SELECT);
    await p.settle();
    expect(p.text()).toContain("Write a message");
    expect(p.text()).not.toContain("Ctrl+End bottom");
  });

  it("opens a long conversation at its newest line and jumps to its oldest", async () => {
    const p = await pane({ messages: rows(1, 2000), rows: 20 });
    await p.press(TOP);
    await p.settle(100);
    expect(shown(p.text())[0]).toBe(1);
    await p.settle(1000);
    expect(shown(p.text())[0]).toBe(1);
    await p.press(BOTTOM);
    await p.settle();
    expect(shown(p.text()).at(-1)).toBe(2000);
  });

  it("stays on the line when an item above, on screen or below is unfolded and folded", async () => {
    const long = Array.from({ length: 8 }, (_, i) => `thought ${i}`).join("\n");
    const messages = [
      ...rows(1, 30),
      reply(31, "a1", { thinking: long, text: "middle" }),
      ...rows(32, 60),
    ];
    const p = await pane({ messages, rows: 20, columns: 60 });
    await p.press(PAGE_UP);
    await p.press(PAGE_UP);
    await p.settle(200);
    const before = shown(p.text())[0];
    await p.press("\u000F");
    await p.settle();
    expect(shown(p.text())[0]).toBe(before);
    await p.press("\u000F");
    await p.settle();
    expect(shown(p.text())[0]).toBe(before);
  });
});

describe("a selection while the transcript changes", () => {
  const clipboard = () => {
    const written: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
      written.push(String(chunk));
      return true;
    }) as never);
    return () =>
      written
        .flatMap((w) => [...w.matchAll(/\]52;c;([A-Za-z0-9+/=]*)/g)])
        .map((m) => Buffer.from(m[1]!, "base64").toString("utf8"));
  };

  it("stays on its message when older rows arrive above it", async () => {
    const copied = clipboard();
    const p = await pane({
      messages: rows(101, 130),
      hasMore: true,
      rows: 12,
      answers: {
        "conversations.history": () => ({
          messages: rows(51, 100),
          hasMore: false,
        }),
      },
    });
    await p.press(SELECT);
    for (let i = 0; i < 29; i += 1) await p.press(KEYS.up);
    await p.settle(100);
    await p.press(KEYS.enter);
    expect(copied().at(-1)).toBe("line 101");
    await p.press(KEYS.up);
    await p.settle(100);
    await p.press(KEYS.enter);
    expect(copied().at(-1)).toBe("line 100");
    await p.press(KEYS.down);
    await p.press(KEYS.enter);
    expect(copied().at(-1)).toBe("line 101");
  });

  it("copies the selected message as it reads now", async () => {
    const copied = clipboard();
    const said = (text: string, revision: number) => [
      row(1),
      reply(2, "a1", { text, revision }),
    ];
    const p = await pane({ messages: said("first words", 1), rows: 16 });
    await p.press(SELECT);
    p.push(said("first words and more", 2));
    await p.settle();
    await p.press(KEYS.enter);
    expect(copied().at(-1)).toBe("first words and more");
  });
});

describe("a width change while reading a long message", () => {
  it("keeps the words at the top, there and back again", async () => {
    const words = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
    const p = await pane({
      messages: [...rows(1, 4), reply(5, "a1", { text: words }), ...rows(6, 9)],
      rows: 16,
      columns: 100,
    });
    await p.press(PAGE_UP);
    await p.settle();
    const top = () =>
      [...p.lines()[0]!.matchAll(/w(\d+)/g)].map((m) => Number(m[1]));
    const read = top()[0]!;
    expect(read).toBeGreaterThan(20);
    for (let round = 0; round < 3; round += 1) {
      for (const columns of [50, 73]) {
        p.resize(columns, 16);
        await p.settle();
        expect(top()[0]).toBeLessThanOrEqual(read);
        expect(top().at(-1)).toBeGreaterThanOrEqual(read);
      }
      p.resize(100, 16);
      await p.settle();
      expect(top()[0]).toBe(read);
    }
  });
});

describe("a mouse drag to the top", () => {
  it("copies what was dragged over, and reads older rows afterwards", async () => {
    const written: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
      written.push(String(chunk));
      return true;
    }) as never);
    const p = await pane({
      messages: rows(101, 130),
      hasMore: true,
      rows: 14,
      answers: {
        "conversations.history": () => ({
          messages: rows(51, 100),
          hasMore: false,
        }),
      },
    });
    const asked = () =>
      p.calls.filter((c) => c.op === "conversations.history").length;
    await p.press("\u001B[1;5F");
    await p.press(PAGE_UP);
    await p.press(PAGE_UP);
    await p.settle();
    const start = p.lines().findIndex((l) => /line \d+/.test(l));
    const picked = shown(p.lines()[start]!)[0]!;
    await p.press(`\u001B[<0;40;${start + 1}M`);
    await p.press("\u001B[<32;1;1M");
    await until(
      async () => {
        await p.settle(20);
        return shown(p.text())[0] === 101;
      },
      20_000,
      "the drag to reach the top",
    );
    await p.settle(1000);
    expect(shown(p.text())[0]).toBe(101);
    expect(asked()).toBe(0);
    await p.press("\u001B[<0;1;1m");
    await p.settle(100);
    const copied = written
      .flatMap((w) => [...w.matchAll(/\]52;c;([A-Za-z0-9+/=]*)/g)])
      .map((m) => Buffer.from(m[1]!, "base64").toString("utf8"));
    expect(shown(copied.at(-1)!)).toContain(101);
    expect(Math.min(...shown(copied.at(-1)!))).toBe(101);
    expect(Math.max(...shown(copied.at(-1)!))).toBeLessThanOrEqual(picked);
    expect(asked()).toBe(1);
  });
});

describe("a place saved by a closed tab", () => {
  it("is forgotten when everything fits on reopening", async () => {
    const p = await pane({ messages: rows(1, 12), rows: 14 });
    await p.press(PAGE_UP);
    await p.settle();
    p.view.dispose();
    p.resize(80, 40);
    const kind = extension.views![0]!;
    if (!("create" in kind)) throw new Error("not a pi view");
    const again = kind.create({ kind: kind.kind, id: ID }, p.ctx);
    p.show(again);
    await p.settle();
    p.push(rows(1, 40));
    await p.settle(100);
    expect(shown(p.text()).at(-1)).toBe(40);
    again.dispose();
  });
});

describe("a reply that finishes while it is being read", () => {
  const paragraphs = Array.from({ length: 60 }, (_, i) => `para ${i}`).join(
    "\n\n",
  );
  const members = (count: number) =>
    ["a1", "a2"].slice(0, count).map((agentId) => ({
      agentId,
      sessionId: `s-${agentId}`,
      lastSeq: 0,
      status: "working" as const,
    }));

  async function writing(
    options: { group?: boolean; after?: number; content?: unknown[] } = {},
  ) {
    const messages = (status: "working" | "done", text: string) => [
      ...rows(1, 5),
      reply(6, "a1", { status, text, revision: status === "done" ? 2 : 1 }),
      ...(options.after ? rows(7, 6 + options.after) : []),
    ];
    const p = await pane({
      messages: messages("working", ""),
      members: members(options.group ? 2 : 1),
      info: options.group ? {} : { kind: "captain" },
      rows: 16,
    });
    p.ctx.wire.store.setState((state) => ({
      targets: {
        ...state.targets,
        "sessions.s-a1": {
          version: 1,
          sections: {
            transcript: { messages: [] },
            core: {
              streaming: {
                role: "assistant",
                timestamp: 5,
                content: options.content ?? [
                  { type: "text", text: paragraphs },
                ],
              },
            },
          },
          revisions: {},
        },
      } as never,
    }));
    await p.settle(100);
    return {
      p,
      finish: async () => {
        p.push(messages("done", paragraphs));
        await p.settle(100);
      },
    };
  }

  const top = (p: { lines: () => string[] }) =>
    p.lines().find((line) => /para \d+/.test(line));

  const scrolledInto = async (p: Awaited<ReturnType<typeof writing>>["p"]) => {
    const reading = () => {
      const found = /para (\d+)/.exec(p.lines()[1]! + p.lines()[0]!);
      return found !== null && Number(found[1]) < 45;
    };
    for (let i = 0; i < 80 && !reading(); i += 1) {
      await p.press(PAGE_UP);
      await p.settle(20);
    }
    await p.settle();
    expect(reading()).toBe(true);
    return top(p)!;
  };

  it.each([
    ["alone at the end", {}],
    ["in a frame", { group: true }],
    ["far above the newest message", { after: 200 }],
  ])("stays on the words read, %s", async (_name, options) => {
    const { p, finish } = await writing(options);
    await p.settle(400);
    const before = await scrolledInto(p);
    const screen = p.lines().slice(0, 6);
    await finish();
    expect(top(p)).toBe(before);
    expect(p.lines().slice(0, 6)).toEqual(screen);
  });

  it("keeps a selection on the reply and copies it as it ended", async () => {
    const written: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string) => {
      written.push(String(chunk));
      return true;
    }) as never);
    const { p, finish } = await writing({
      content: [{ type: "text", text: "full" }],
    });
    await p.press(SELECT);
    await finish();
    await p.press(KEYS.enter);
    const copied = written
      .flatMap((w) => [...w.matchAll(/\]52;c;([A-Za-z0-9+/=]*)/g)])
      .map((m) => Buffer.from(m[1]!, "base64").toString("utf8"));
    expect(copied.at(-1)).toBe(paragraphs);
  });
});

describe("more than a page arriving while disconnected", () => {
  it("tells a reader of older messages that they load again above", async () => {
    const p = await pane({ messages: rows(1, 50), hasMore: true, rows: 14 });
    await p.press(PAGE_UP);
    await p.settle();
    p.push(rows(201, 250));
    await p.settle(100);
    expect(p.notices).toEqual([
      "Many messages arrived; earlier ones load again as you scroll up",
    ]);
  });

  it("says nothing to someone following the newest message", async () => {
    const p = await pane({ messages: rows(1, 50), hasMore: true, rows: 14 });
    p.push(rows(201, 250));
    await p.settle(100);
    expect(shown(p.text()).at(-1)).toBe(250);
    expect(p.notices).toEqual([]);
  });
});

describe("scrolling back down as far as up", () => {
  const PAGE_DOWN = "\u001B[6~";
  const LINE_UP = "\u001B[1;2A";
  const LINE_DOWN = "\u001B[1;2B";
  const HINT = "Ctrl+End bottom";

  const ways: [
    string,
    (p: Awaited<ReturnType<typeof pane>>) => Promise<void>,
  ][] = [
    [
      "with the wheel",
      async (p) => {
        await p.wheel(-2);
        await p.settle();
        expect(p.text()).toContain(HINT);
        await p.wheel(2);
      },
    ],
    [
      "by lines",
      async (p) => {
        for (let i = 0; i < 4; i += 1) await p.press(LINE_UP);
        expect(p.text()).toContain(HINT);
        for (let i = 0; i < 4; i += 1) await p.press(LINE_DOWN);
      },
    ],
    [
      "by pages",
      async (p) => {
        await p.press(PAGE_UP);
        await p.press(PAGE_UP);
        expect(p.text()).toContain(HINT);
        await p.press(PAGE_DOWN);
        await p.press(PAGE_DOWN);
      },
    ],
  ];

  it.each(ways)("follows the newest line again, %s", async (_name, scroll) => {
    const p = await pane({ messages: rows(1, 80), rows: 20 });
    await p.settle(200);
    await scroll(p);
    await p.settle();
    expect(p.text()).not.toContain(HINT);
    p.push(rows(1, 81));
    await p.settle();
    expect(shown(p.text()).at(-1)).toBe(81);
  });

  it("stays put two lines above the end", async () => {
    const p = await pane({ messages: rows(1, 80), rows: 20 });
    for (let i = 0; i < 3; i += 1) await p.press(LINE_UP);
    await p.press(LINE_DOWN);
    await p.settle();
    expect(p.text()).toContain(HINT);
    expect(shown(p.text()).at(-1)).toBe(79);
  });
});
