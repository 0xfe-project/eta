/** The input box of the conversation view: its keys, pastes, history, drafts and menu. */
import { describe, expect, it, onTestFinished } from "vitest";
import { WireError } from "../../src/connection/wire";
import { applyKeybindings } from "../../src/ui/keys";
import { testConfig } from "../ui-support/config";
import { KEYS } from "../ui-support/render";
import { pane, rows } from "./pane";

const SHIFT_ENTER = "\u001B[13;2u";
const UNDO = "\u001F";

async function typed(p: Awaited<ReturnType<typeof pane>>, text: string) {
  for (const char of text) await p.press(char);
}

const sent = (p: Awaited<ReturnType<typeof pane>>) =>
  p.calls.filter((c) => c.op === "conversations.send").map((c) => c.args);

const replying = {
  messages: [
    ...rows(1, 1),
    {
      ...rows(2, 2)[0]!,
      author: "agent" as const,
      agentId: "a1",
      status: "working" as const,
    },
  ],
};

const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => `pasted ${i + 1}`).join("\n");

describe("the input box", () => {
  it("shows two rules and a hint while empty", async () => {
    const p = await pane({ messages: rows(1, 2), rows: 16, columns: 60 });
    const screen = p.lines();
    const hint = screen.findIndex((l) => l.includes("Write a message"));
    expect(screen[hint - 1]).toBe("─".repeat(60));
    expect(screen[hint + 1]).toBe("─".repeat(60));
  });

  it("sends on Enter and empties itself", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "hello 中文");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)).toMatchObject([{ text: "hello 中文", mode: "queue" }]);
    expect(p.text()).toContain("Write a message");
  });

  it("breaks the line on the newline key and after a trailing backslash", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "one");
    await p.press(SHIFT_ENTER);
    await typed(p, "two\\");
    await p.press(KEYS.enter);
    await typed(p, "three");
    expect(sent(p)).toEqual([]);
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)).toMatchObject([{ text: "one\ntwo\nthree" }]);
  });

  it("breaks the line on Ctrl+J as a plain terminal sends it", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "one");
    await p.press("\n");
    await typed(p, "two");
    expect(sent(p)).toEqual([]);
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)).toMatchObject([{ text: "one\ntwo" }]);
  });

  it("steers on Tab and stops on Esc only while a reply runs", async () => {
    const idle = await pane({ messages: rows(1, 2) });
    await typed(idle, "x");
    await idle.press(KEYS.tab);
    await idle.press(KEYS.escape);
    await idle.settle();
    expect(idle.calls.map((c) => c.op)).not.toContain("conversations.stop");
    expect(sent(idle)).toEqual([]);

    const busy = await pane(replying);
    await typed(busy, "now");
    await busy.press(KEYS.tab);
    await busy.press(KEYS.escape);
    await busy.settle();
    expect(sent(busy)).toMatchObject([{ text: "now", mode: "steer" }]);
    expect(busy.calls.map((c) => c.op)).toContain("conversations.stop");
  });

  it("opens the panel with ← on an empty box only", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "a");
    await p.press(KEYS.left);
    expect(p.panels()).toBe(0);
    await p.press(KEYS.right);
    await p.press(KEYS.backspace);
    await p.press(KEYS.left);
    expect(p.panels()).toBe(1);
  });

  it("walks history from an empty box, and moves the cursor once text was typed or changed", async () => {
    const p = await pane({ messages: rows(1, 2) });
    for (const text of ["first", "second"]) {
      await typed(p, text);
      await p.press(KEYS.enter);
    }
    await p.press(KEYS.up);
    await p.press(KEYS.up);
    expect(p.text()).toContain("first");
    await p.press(KEYS.down);
    await p.press(KEYS.down);
    expect(p.text()).toContain("Write a message");

    await typed(p, "draft");
    await p.press("\u0001");
    await p.press(KEYS.up);
    await p.press("Z");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p).at(-1)).toMatchObject({ text: "Zdraft" });
  });

  it("folds a long paste, sends it expanded with where it sits, and brings it back from history", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "  see: ");
    await p.press(KEYS.paste(lines(12)));
    await typed(p, " end  ");
    expect(p.text()).toContain("[paste #1 +12 lines]");
    expect(p.text()).not.toContain("pasted 3");
    await p.press(KEYS.enter);
    await p.settle();
    const text = `see: ${lines(12)} end`;
    expect(sent(p)[0]).toMatchObject({
      text,
      blocks: [[5, 5 + lines(12).length]],
    });
    await p.press(KEYS.up);
    expect(p.text()).toContain("[paste #1 +12 lines]");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)[1]).toMatchObject({
      text,
      blocks: [[5, 5 + lines(12).length]],
    });
  });

  it("removes a placeholder whole and brings it back with undo", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await p.press(KEYS.paste(lines(12)));
    await p.press(KEYS.backspace);
    expect(p.text()).not.toContain("[paste #1");
    await p.press(UNDO);
    expect(p.text()).toContain("[paste #1 +12 lines]");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)[0]).toMatchObject({ text: lines(12) });
  });

  it("keeps a draft and its cursor when the view is disposed and made again on the same wire", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "ab ");
    await p.press(KEYS.paste(lines(12)));
    await p.press(KEYS.left);
    await p.press(KEYS.left);
    p.view.setVisible?.(false);
    p.view.dispose();
    const { default: extension } = await import("../../src/ext/conversation");
    const kind = extension.views![0]!;
    if (!("create" in kind)) throw new Error("not a pi view");
    const again = kind.create(
      { kind: "conversation", id: "c0nversation-one" },
      p.ctx,
    );
    p.show(again);
    await p.settle();
    expect(p.text()).toContain("[paste #1 +12 lines]");
    await p.press("Z");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)[0]).toMatchObject({ text: `abZ ${lines(12)}` });
  });

  it("gives an unsent message back to an empty box, pastes folded", async () => {
    let fail: (error: Error) => void = () => {};
    const p = await pane({
      messages: rows(1, 2),
      answers: {
        "conversations.send": () =>
          new Promise((_, reject) => {
            fail = reject;
          }),
      },
    });
    await p.press(KEYS.paste(lines(12)));
    await p.press(KEYS.enter);
    fail(new WireError("server", "offline"));
    await p.settle();
    expect(p.text()).toContain("[paste #1 +12 lines]");
    expect(p.notices).toContain("Not sent: offline");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)).toHaveLength(2);
    expect(sent(p)[1]).toMatchObject({
      text: lines(12),
      blocks: sent(p)[0]!.blocks,
    });
  });

  it("leaves newer text alone and puts the unsent message in history, saying so", async () => {
    let fail: (error: Error) => void = () => {};
    const p = await pane({
      messages: rows(1, 2),
      answers: {
        "conversations.send": () =>
          new Promise((_, reject) => {
            fail = reject;
          }),
      },
    });
    await typed(p, "lost words");
    await p.press(KEYS.enter);
    const failFirst = fail;
    await typed(p, "second");
    await p.press(KEYS.enter);
    await typed(p, "newer");
    failFirst(new WireError("server", "offline"));
    await p.settle();
    expect(p.text()).toContain("newer");
    expect(p.notices.join("\n")).toMatch(/history/i);
    for (let i = 0; i < 5; i += 1) await p.press(KEYS.backspace);
    await p.press(KEYS.up);
    expect(p.text()).toContain("lost words");
  });

  it("completes commands with ❯ and accepts with Enter before running", async () => {
    const p = await pane({ messages: rows(1, 2), columns: 90 });
    await typed(p, "/st");
    await p.settle();
    const line = p.lines().find((l) => l.includes("❯"));
    expect(line).toMatch(/❯ \/st(eer|op)\s+\S/);
    await p.press(KEYS.enter);
    await p.settle();
    expect(p.calls.map((c) => c.op)).not.toContain("conversations.stop");
    expect(p.text()).not.toContain("❯");
    expect(p.text()).toMatch(/^\/st(eer|op)$/m);
  });

  it("closes the menu with Esc without stopping the reply", async () => {
    const p = await pane(replying);
    await typed(p, "/st");
    await p.settle();
    await p.press(KEYS.escape);
    await p.settle();
    expect(p.text()).not.toContain("❯");
    expect(p.calls.map((c) => c.op)).not.toContain("conversations.stop");
  });

  it("sends the id of the member chosen among two of one name", async () => {
    const p = await pane({
      messages: rows(1, 2),
      members: [
        { agentId: "aaaaaa1", sessionId: null, lastSeq: 0, status: "idle" },
        { agentId: "bbbbbb2", sessionId: null, lastSeq: 0, status: "idle" },
      ],
      agents: [
        { id: "aaaaaa1", name: "Ada" },
        { id: "bbbbbb2", name: "Ada" },
      ] as never,
    });
    await p.press("@");
    await p.settle();
    await p.press(KEYS.down);
    await p.press(KEYS.tab);
    await typed(p, "hi");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)[0]).toMatchObject({
      text: "@Ada·bbbbbb hi",
      mentions: ["bbbbbb2"],
    });
  });

  it("asks for the project's files at the first @ and again only after a failure", async () => {
    let asked = 0;
    const p = await pane({
      messages: rows(1, 2),
      answers: {
        "projects.files": () => {
          asked += 1;
          if (asked === 1) throw new Error("not now");
          return { files: ["src/main.ts"] };
        },
      },
    });
    expect(asked).toBe(0);
    await p.press("@");
    await p.settle();
    await p.press(KEYS.backspace);
    await p.press("@");
    await p.settle();
    expect(p.text()).toContain("@src/main.ts");
    await p.press("s");
    await p.settle();
    expect(asked).toBe(2);
  });
});

const CTRL_A = "\u0001";

describe("text the terminal hands over in awkward ways", () => {
  it("wraps wide characters, emoji and a long word, and sends them unchanged", async () => {
    const p = await pane({ messages: rows(1, 2), columns: 24, rows: 20 });
    const text = `中文输入换行测试中文输入换行测试 👨‍👩‍👧 é ${"w".repeat(60)}`;
    await p.press(KEYS.paste(text));
    for (const line of p.lines())
      expect(Bun.stringWidth(line)).toBeLessThanOrEqual(24);
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)[0]).toMatchObject({ text });
  });

  it("deletes an emoji cluster and a combined letter whole, and moves over them as one", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "a");
    await p.press(KEYS.paste("e\u0301👨‍👩‍👧"));
    await p.press(KEYS.backspace);
    await p.press(KEYS.left);
    await p.press("|");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)[0]).toMatchObject({ text: "a|e\u0301" });
  });

  it("holds a paste of ten thousand lines as one placeholder and sends all of it", async () => {
    const p = await pane({ messages: rows(1, 2) });
    const text = lines(10_000);
    await p.press(KEYS.paste(text));
    expect(p.text()).toContain("[paste #1 +10000 lines]");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)[0]).toMatchObject({ text, blocks: [[0, text.length]] });
  });

  it("takes each of several keys that come together", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "abcdef");
    for (let i = 0; i < 3; i += 1) p.view.handleInput?.(KEYS.backspace);
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)[0]).toMatchObject({ text: "abc" });
  });

  it("sends a paste that arrives in the same read as Enter", async () => {
    const p = await pane({ messages: rows(1, 2) });
    p.view.handleInput?.(KEYS.paste("quick"));
    p.view.handleInput?.(KEYS.enter);
    await p.settle();
    expect(sent(p)[0]).toMatchObject({ text: "quick" });
  });

  it("does nothing on Enter with only spaces", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "   ");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)).toEqual([]);
  });
});

describe("history and the menu", () => {
  it("steps through a recalled entry of several rows instead of between its rows", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "older");
    await p.press(KEYS.enter);
    await typed(p, "two");
    await p.press(SHIFT_ENTER);
    await typed(p, "rows");
    await p.press(KEYS.enter);
    await p.press(KEYS.up);
    await p.press(KEYS.up);
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p).at(-1)).toMatchObject({ text: "older" });
  });

  it("keeps the cursor where it is on ↑ at the head of typed text", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "sent before");
    await p.press(KEYS.enter);
    await typed(p, "mine");
    await p.press(CTRL_A);
    await p.press(KEYS.up);
    expect(p.text()).not.toContain("sent before");
    expect(p.text()).toContain("mine");
  });

  it("runs a command typed out in full on Enter, and a / line that is no command says so", async () => {
    const p = await pane(replying);
    await typed(p, "/stop");
    await p.settle();
    await p.press(KEYS.enter);
    await p.settle();
    expect(p.calls.map((c) => c.op)).toContain("conversations.stop");
    await typed(p, "/nothing");
    await p.press(KEYS.enter);
    await p.settle();
    expect(p.notices.join("\n")).toContain("nothing");
    expect(sent(p)).toEqual([]);
  });

  it("lists commands with summaries in the reader's language", async () => {
    const p = await pane({
      messages: rows(1, 2),
      locale: "zh",
      columns: 90,
    });
    expect(p.text()).toContain("写消息");
    await typed(p, "/st");
    await p.settle();
    expect(p.lines().find((l) => l.includes("❯"))).toMatch(/\p{Script=Han}/u);
  });
});

describe("a failed send after the view is gone", () => {
  it("keeps the message for the next view of the conversation", async () => {
    let fail: (error: Error) => void = () => {};
    const p = await pane({
      messages: rows(1, 2),
      answers: {
        "conversations.send": () =>
          new Promise((_, reject) => {
            fail = reject;
          }),
      },
    });
    await typed(p, "survives");
    await p.press(KEYS.enter);
    p.view.setVisible?.(false);
    p.view.dispose();
    fail(new WireError("server", "offline"));
    const { default: extension } = await import("../../src/ext/conversation");
    const kind = extension.views![0]!;
    if (!("create" in kind)) throw new Error("not a pi view");
    const again = kind.create(
      { kind: "conversation", id: "c0nversation-one" },
      p.ctx,
    );
    p.show(again);
    await p.settle();
    expect(p.text()).toContain("survives");
  });
});

describe("a click in the box", () => {
  async function click(
    p: Awaited<ReturnType<typeof pane>>,
    text: string,
    column: number,
  ) {
    const y = p.lines().findIndex((l) => l.includes(text)) + 1;
    await p.press(`\u001B[<0;${column};${y}M`);
    await p.press(`\u001B[<0;${column};${y}m`);
    await p.settle();
  }

  const thought = {
    messages: [
      ...rows(1, 1),
      {
        ...rows(2, 2)[0]!,
        author: "agent" as const,
        agentId: "a1",
        thinking: "secret plan",
      },
    ],
  };

  it("leaves expanding and selecting to work", async () => {
    const p = await pane(thought);
    await click(p, "Write a message", 6);
    expect(p.text()).not.toContain("secret plan");
    await p.press("\u000F");
    await p.settle();
    expect(p.text()).toContain("secret plan");
    await p.press("\u001Bv");
    await p.settle();
    expect(p.text()).toContain("Esc done");
  });

  it("still puts the cursor where clicked", async () => {
    const p = await pane(thought);
    await typed(p, "hello");
    await click(p, "hello", 1);
    await typed(p, "X");
    await p.settle();
    expect(p.text()).toContain("Xhello");
  });
});

describe("pastes recalled from the history", () => {
  const block = (name: string) =>
    Array.from({ length: 12 }, (_, i) => `${name}${i}`).join("\n");
  const paste = (name: string) => `\u001B[200~${block(name)}\u001B[201~`;
  const UP = "\u001B[A";
  const END = "\u001B[F";
  const BACKSPACE = "\u007F";

  async function send(p: Awaited<ReturnType<typeof pane>>, ups = 0) {
    for (let i = 0; i < ups; i += 1) await p.press(UP);
    await p.press(KEYS.enter);
    await p.settle();
  }

  it("keeps its paste after a later edit removed the marker", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "aa ");
    await p.press(paste("AAA"));
    await send(p);
    await p.press(UP);
    await p.press(END);
    await p.press(BACKSPACE);
    await typed(p, "z");
    await send(p);
    await send(p, 2);
    expect(sent(p).map((args) => args.text)).toEqual([
      `aa ${block("AAA")}`,
      "aa z",
      `aa ${block("AAA")}`,
    ]);
  });

  it("never sends another message's paste after markers were renumbered", async () => {
    const p = await pane({ messages: rows(1, 2) });
    for (const name of ["FIRST", "SECOND"]) {
      await typed(p, `${name} `);
      await p.press(paste(name));
      await send(p);
    }
    await p.press(UP);
    await p.press(UP);
    await p.press(END);
    await p.press(BACKSPACE);
    await typed(p, "x");
    await send(p);
    await send(p, 2);
    await send(p, 4);
    expect(sent(p).map((args) => args.text)).toEqual([
      `FIRST ${block("FIRST")}`,
      `SECOND ${block("SECOND")}`,
      "FIRST x",
      `SECOND ${block("SECOND")}`,
      `FIRST ${block("FIRST")}`,
    ]);
  });
});

const TARGET = "conversations.c0nversation-one";

describe("a conversation whose project is not known yet", () => {
  it("asks for the files again once it is", async () => {
    const p = await pane({
      messages: rows(1, 2),
      info: { projectId: undefined as never },
      answers: { "projects.files": () => ({ files: ["src/main.ts"] }) },
    });
    await typed(p, "@");
    await p.settle(100);
    await p.press("\u007F");
    p.ctx.wire.store.setState((state) => {
      const held = state.targets[TARGET]!;
      return {
        targets: {
          ...state.targets,
          [TARGET]: {
            ...held,
            sections: {
              ...held.sections,
              info: {
                ...(held.sections.info as object),
                projectId: "p1",
              },
            },
          },
        },
      };
    });
    await p.settle();
    await typed(p, "@src");
    await p.settle(100);
    expect(p.text()).toContain("@src/main.ts");
  });
});

describe("a conversation that is not on screen yet", () => {
  it("types and sends nothing into the hidden box", async () => {
    const p = await pane({ messages: rows(1, 2) });
    p.ctx.wire.store.setState({ missing: { [TARGET]: true } });
    await p.settle();
    await typed(p, "hi");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p)).toEqual([]);
    p.ctx.wire.store.setState({ missing: {} });
    await p.settle();
    expect(p.text()).toContain("Write a message");
  });
});

describe("a completion menu closed with Esc", () => {
  it("stays closed when the files arrive, until more is typed", async () => {
    let arrive: (value: unknown) => void = () => {};
    const p = await pane({
      messages: rows(1, 2),
      members: [{ agentId: "a1", sessionId: null, lastSeq: 0, status: "idle" }],
      agents: [{ id: "a1", name: "Ann" } as never],
      answers: {
        "projects.files": () => new Promise((resolve) => (arrive = resolve)),
      },
    });
    await typed(p, "@");
    await p.settle(100);
    expect(p.text()).toContain("@Ann");
    await p.press(KEYS.escape);
    arrive({ files: ["a.ts"] });
    await p.settle(100);
    expect(p.text()).not.toContain("a.ts");
    expect(p.text()).not.toContain("@Ann");
    await typed(p, "a");
    await p.settle(100);
    expect(p.text()).toContain("@a.ts");
  });
});

describe("the terminal cursor", () => {
  it("sits where the next character goes, for the input method to follow", async () => {
    const p = await pane({ messages: rows(1, 2), rows: 16, columns: 24 });
    const rowOf = (text: string) =>
      p.lines().findIndex((line) => line.includes(text));
    expect(p.cursor()).toEqual({ row: rowOf("Write a"), col: 0 });
    await typed(p, "ab中");
    expect(p.cursor()).toEqual({ row: rowOf("ab中"), col: 4 });
    await typed(p, " then quite a few more words tail");
    expect(p.cursor()).toEqual({
      row: rowOf("tail"),
      col: p.lines()[rowOf("tail")]!.length,
    });
  });

  it("stays in the box while the completion menu is open", async () => {
    const p = await pane({ messages: rows(1, 2), rows: 20 });
    await typed(p, "/");
    await p.settle(100);
    expect(p.text()).toContain("❯");
    expect(p.cursor()).toEqual({
      row: p.lines().findIndex((line) => line.trimEnd() === "/"),
      col: 1,
    });
  });
});

describe("the keys of the input box", () => {
  const HOME = "\u001B[H";
  const END = "\u001B[F";

  it("moves to the ends of the line and deletes to them and by word", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await typed(p, "one two three");
    await p.press(HOME);
    await typed(p, ">");
    await p.press(END);
    await p.press("\u0017");
    await typed(p, "four");
    await p.press(HOME);
    await p.press(KEYS.right);
    await p.press("\u000B");
    await typed(p, "kept");
    await p.press(KEYS.enter);
    await typed(p, "gone");
    await p.press("\u0015");
    await typed(p, "left");
    await p.press(KEYS.enter);
    await p.settle();
    expect(sent(p).map((args) => args.text)).toEqual([">kept", "left"]);
  });

  it("follows rebound keys for a new line and for steering", async () => {
    const keys = testConfig().keybindings;
    const binding = (name: string) => [
      { key: name, ctrl: true, shift: false, meta: false },
    ];
    const rebound = {
      ...keys,
      "message.newline": binding("n") as never,
      "message.steer": binding("g") as never,
    };
    applyKeybindings(rebound);
    onTestFinished(() => applyKeybindings(keys));
    const p = await pane({ ...replying, config: { keybindings: rebound } });
    await typed(p, "one");
    await p.press("\u000E");
    await typed(p, "two");
    await p.press("\u0007");
    await p.settle();
    expect(sent(p)).toMatchObject([{ text: "one\ntwo", mode: "steer" }]);
  });

  it("does not steer a command into a running reply", async () => {
    const p = await pane(replying);
    await typed(p, "/clear it all");
    await p.press(KEYS.tab);
    await p.settle();
    expect(sent(p)).toEqual([]);
    expect(p.notices).toEqual([]);
    expect(p.text()).toContain("/clear it all");
  });

  it("steers a line that starts with a path", async () => {
    const p = await pane(replying);
    await typed(p, "/etc/hosts is wrong");
    await p.press(KEYS.tab);
    await p.settle();
    expect(sent(p)).toMatchObject([
      { text: "/etc/hosts is wrong", mode: "steer" },
    ]);
  });

  it("shows which letters of a completion matched", async () => {
    const p = await pane({ messages: rows(1, 2), rows: 20 });
    await typed(p, "/st");
    await p.settle(100);
    const at = p.lines().findIndex((line) => line.includes("❯"));
    expect(p.lines()[at]).toMatch(/\/st(eer|op)/);
    expect(p.raw()[at]).toContain("\u001B[1m");
  });
});
