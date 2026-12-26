/** Taking a queued message back into the box with ↑. */
import type { MessageView } from "@eta/client-contracts";
import type { Pane, PaneOptions } from "./pane";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WireError } from "../../src/connection/wire";
import { tempDir } from "../support/temp";
import { KEYS, realDelay } from "../ui-support/render";
import { pane, row, rows } from "./pane";

async function typed(p: Pane, text: string) {
  for (const char of text) await p.press(char);
}

const held = (seq: number, patch: Partial<MessageView> = {}) =>
  row(seq, { text: `queued ${seq}`, data: { held: true }, ...patch });

const calls = (p: Pane, op: string) =>
  p.calls.filter((c) => c.op === op).map((c) => c.args);

const recalled = () => ({ recalled: true });

const queued = (patch: Partial<PaneOptions> = {}): PaneOptions => ({
  messages: rows(1, 2),
  held: [held(3), held(4)],
  answers: { "conversations.recall": recalled },
  ...patch,
});

const box = (p: Pane) => {
  const lines = p.lines();
  const rules = lines.flatMap((l, at) => (l.startsWith("───") ? [at] : []));
  return lines.slice(rules.at(-2)! + 1, rules.at(-1)).join("\n");
};

async function up(p: Pane) {
  await p.press(KEYS.up);
  await p.settle();
}

describe("taking a queued message back", () => {
  it("says ↑ takes back the newest queued one, only while the box is empty", async () => {
    const p = await pane(queued());
    const hinted = p.lines().filter((l) => l.includes("↑ take back"));
    expect(hinted).toHaveLength(1);
    expect(hinted[0]).toContain("queued 4");
    await typed(p, "x");
    await p.settle();
    expect(p.text()).not.toContain("↑ take back");
  });

  it("keeps the hint in sight on a narrow screen", async () => {
    const p = await pane(
      queued({ columns: 36, held: [held(3, { text: "long ".repeat(30) })] }),
    );
    expect(p.text()).toContain("↑ take back");
  });

  it("puts the newest of the user's queued messages in the box", async () => {
    const p = await pane(
      queued({
        held: [
          held(3),
          held(4),
          held(5, { author: "system", text: "from a channel" }),
        ],
      }),
    );
    await up(p);
    expect(calls(p, "conversations.recall")).toEqual([
      { conversationId: "c0nversation-one", messageId: "m4" },
    ]);
    expect(box(p)).toContain("queued 4");
  });

  it("then walks the history, not the queue", async () => {
    const p = await pane(queued({ held: [] }));
    await typed(p, "sent before");
    await p.press(KEYS.enter);
    p.push(rows(1, 2), [held(4)]);
    await p.settle();
    await up(p);
    expect(box(p)).toContain("queued 4");
    await up(p);
    expect(box(p)).toContain("sent before");
    await up(p);
    expect(box(p)).toContain("line 2");
    expect(calls(p, "conversations.recall")).toHaveLength(1);
  });

  it("asks once however fast ↑ is pressed, and skips the one just taken", async () => {
    let answer: (value: unknown) => void = () => {};
    const p = await pane(
      queued({
        held: [held(3)],
        answers: {
          "conversations.recall": () =>
            new Promise((resolve) => (answer = resolve)),
        },
      }),
    );
    await p.press(KEYS.up);
    await p.press(KEYS.up);
    answer({ recalled: true });
    await p.settle();
    expect(calls(p, "conversations.recall")).toHaveLength(1);
    await p.press("\u0015");
    await up(p);
    expect(calls(p, "conversations.recall")).toHaveLength(1);
  });

  it("keeps both what came back and what was typed meanwhile", async () => {
    let answer: (value: unknown) => void = () => {};
    const p = await pane(
      queued({
        answers: {
          "conversations.recall": () =>
            new Promise((resolve) => (answer = resolve)),
        },
      }),
    );
    await p.press(KEYS.up);
    await typed(p, "typed");
    answer({ recalled: true });
    await p.settle();
    expect(box(p)).toContain("queued 4");
    expect(box(p)).toContain("typed");
    await p.press(KEYS.enter);
    await p.settle();
    expect(calls(p, "conversations.send")).toMatchObject([
      { text: "queued 4\ntyped" },
    ]);
  });

  it("says why taking it back failed, in the reader's language", async () => {
    const p = await pane(
      queued({
        locale: "zh",
        answers: {
          "conversations.recall": () => {
            throw new WireError("disconnected", "not connected");
          },
        },
      }),
    );
    await up(p);
    expect(p.notices).toEqual(["没能收回这条消息：没有连上 host"]);
  });

  it("says it is no longer waiting, and leaves the box empty", async () => {
    const p = await pane(
      queued({
        answers: { "conversations.recall": () => ({ recalled: false }) },
      }),
    );
    await up(p);
    expect(p.notices.join()).toContain("no longer waiting");
    expect(box(p)).not.toContain("queued 4");
  });

  it("says why when the host does not answer, and can be asked again", async () => {
    const p = await pane(
      queued({
        answers: {
          "conversations.recall": () => Promise.reject(new Error("link down")),
        },
      }),
    );
    await up(p);
    expect(p.notices.join()).toContain("link down");
    expect(box(p)).not.toContain("queued 4");
    await up(p);
    expect(calls(p, "conversations.recall")).toHaveLength(2);
  });

  it("is the history key on a host without recall", async () => {
    const p = await pane(queued({ ops: ["conversations.send"] }));
    expect(p.text()).not.toContain("↑ take back");
    await up(p);
    expect(calls(p, "conversations.recall")).toEqual([]);
  });

  it("folds its pastes again, and sends them as pastes", async () => {
    const paste = Array.from({ length: 14 }, (_, i) => `row ${i}`).join("\n");
    const text = `look:\n${paste}\nplease`;
    const blocks = [[6, 6 + paste.length]];
    const p = await pane(
      queued({ held: [held(3, { text, data: { held: true, blocks } })] }),
    );
    await up(p);
    expect(box(p)).toContain("[paste #1 +14 lines]");
    expect(box(p)).not.toContain("row 7");
    await p.press(KEYS.enter);
    await p.settle();
    expect(calls(p, "conversations.send")).toMatchObject([{ text, blocks }]);
  });

  const files = [
    { id: "f1", name: "log.txt", size: 3, contentType: "text/plain" },
    { id: "f2", name: "shot.png", size: 4, contentType: "image/png" },
  ];
  const withFiles = (text: string) =>
    queued({
      held: [held(3, { text, data: { held: true, attachments: files } })],
    });

  it("brings its files along and sends them again", async () => {
    const p = await pane(withFiles("see these"));
    await up(p);
    expect(p.text()).toContain("log.txt (0 KB), shot.png (0 KB)");
    await p.press(KEYS.enter);
    await p.settle();
    expect(calls(p, "conversations.send")).toMatchObject([
      { text: "see these", attachments: ["f1", "f2"] },
    ]);
    expect(p.text()).not.toContain("log.txt");
  });

  it("sends files that came without words", async () => {
    const p = await pane(withFiles(""));
    await up(p);
    await p.press(KEYS.enter);
    await p.settle();
    expect(calls(p, "conversations.send")).toMatchObject([
      { text: "", attachments: ["f1", "f2"] },
    ]);
  });

  it("drops the last file with Backspace on an empty box, at the host too", async () => {
    const p = await pane(withFiles(""));
    await up(p);
    await p.press("\u007F");
    await p.settle();
    expect(calls(p, "conversations.unattach")).toEqual([
      { conversationId: "c0nversation-one", attachmentId: "f2" },
    ]);
    const attached = p.lines().filter((l) => l.startsWith("+ "));
    expect(attached).toHaveLength(1);
    expect(attached[0]).toContain("log.txt");
    expect(attached[0]).not.toContain("shot.png");
  });

  it("puts the file back and says why when the host does not drop it", async () => {
    const options = withFiles("");
    const p = await pane({
      ...options,
      answers: {
        ...options.answers,
        "conversations.unattach": () => Promise.reject(new Error("link down")),
      },
    });
    await up(p);
    await p.press("\u007F");
    await p.settle();
    expect(p.text()).toContain("log.txt (0 KB), shot.png (0 KB)");
    expect(p.notices.join()).toContain("link down");
  });

  it("keeps the paste and the file added meanwhile, each paste with its own words", async () => {
    let answer: (value: unknown) => void = () => {};
    const folded = (tag: string) =>
      Array.from({ length: 14 }, (_, i) => `${tag} ${i}`).join("\n");
    const returned = folded("queued");
    const pasted = folded("typed");
    const p = await pane(
      queued({
        ops: [
          "conversations.send",
          "conversations.recall",
          "conversations.attach",
        ],
        held: [
          held(3, {
            text: returned,
            data: {
              held: true,
              blocks: [[0, returned.length]],
              attachments: files,
            },
          }),
        ],
        answers: {
          "conversations.recall": () =>
            new Promise((resolve) => (answer = resolve)),
          "conversations.attach": (args) => ({
            attachment: args.last
              ? {
                  id: "f3",
                  name: "notes.txt",
                  size: 5,
                  contentType: "text/plain",
                }
              : null,
          }),
        },
      }),
    );
    const notes = join(await tempDir("eta-tui-recall-"), "notes.txt");
    await writeFile(notes, "notes");
    await p.press(KEYS.up);
    await typed(p, `/attach ${notes}`);
    await p.press(KEYS.enter);
    await realDelay(30);
    await p.settle();
    await p.press(KEYS.paste(pasted));
    answer({ recalled: true });
    await p.settle();
    await p.press(KEYS.enter);
    await p.settle();
    const text = `${returned}\n${pasted}`;
    expect(calls(p, "conversations.send")).toMatchObject([
      {
        text,
        blocks: [
          [0, returned.length],
          [returned.length + 1, text.length],
        ],
        attachments: ["f1", "f2", "f3"],
      },
    ]);
  });

  it("keeps the files when sending fails", async () => {
    const options = withFiles("see these");
    const p = await pane({
      ...options,
      answers: {
        ...options.answers,
        "conversations.send": () => Promise.reject(new Error("no")),
      },
    });
    await up(p);
    await p.press(KEYS.enter);
    await realDelay(30);
    await p.settle();
    expect(box(p)).toContain("see these");
    expect(p.text()).toContain("log.txt");
  });
});
