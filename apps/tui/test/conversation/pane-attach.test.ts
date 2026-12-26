/** Attaching files in the input: progress, limits, failures, cancelling and the offer on a paste. */
import type { Pane, PaneOptions } from "./pane";
import { Buffer } from "node:buffer";
import {
  appendFile,
  mkdir,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { setKittyProtocolActive } from "@earendil-works/pi-tui";
import { MAX_ATTACHMENT_BYTES } from "@eta/client-contracts";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { WireError } from "../../src/connection/wire";
import { withdrawUnsent } from "../../src/ext/conversation/composer/upload";
import { tempDir, until } from "../support/temp";
import { KEYS, realDelay } from "../ui-support/render";
import { pane, rows } from "./pane";

const CHUNK = 384 * 1024;
const ALT_A = "\u001Ba";
const STARTED = new Date(1_700_000_000_000);
const paste = (text: string) => `\u001B[200~${text}\u001B[201~`;

const OPS = [
  "conversations.send",
  "conversations.attach",
  "conversations.unattach",
];

type Args = Record<string, unknown>;

interface Held {
  args: Args;
  answer: () => void;
  fail: (reason: string) => void;
  drop: (error: Error) => void;
}

function uploads() {
  const held: Held[] = [];
  const attach = (args: Args) =>
    new Promise((resolve, reject) =>
      held.push({
        args,
        answer: () =>
          resolve({
            attachment: args.last
              ? {
                  id: args.uploadId,
                  name: args.name,
                  contentType: args.contentType,
                  size: 1,
                }
              : null,
          }),
        fail: (reason) => reject(new Error(reason)),
        drop: reject,
      }),
    );
  return { held, attach };
}

const answering = {
  "conversations.attach": (args: Args) => ({
    attachment: args.last
      ? {
          id: args.uploadId,
          name: args.name,
          contentType: args.contentType,
          size: 2048,
        }
      : null,
  }),
};

const attaching = (patch: Partial<PaneOptions> = {}): PaneOptions => ({
  messages: rows(1, 1),
  ops: OPS,
  columns: 100,
  answers: answering,
  ...patch,
});

async function typed(p: Pane, text: string) {
  for (const char of text) await p.press(char);
}

async function settled(p: Pane) {
  await realDelay(400);
  await p.settle();
}

const released = () => realDelay(750);

const calls = (p: Pane, op: string) =>
  p.calls.filter((c) => c.op === `conversations.${op}`).map((c) => c.args);

async function attach(p: Pane, path: string) {
  const outcomes = () => calls(p, "attach").length + p.notices.length;
  const before = outcomes();
  await typed(p, `/attach ${path}`);
  await p.press(KEYS.enter);
  await until(() => outcomes() > before, 20_000, `${path} to be taken up`);
  await settled(p);
}

const box = (p: Pane) => {
  const lines = p.lines();
  const rules = lines.flatMap((l, at) => (l.startsWith("───") ? [at] : []));
  return lines.slice(rules.at(-2)! + 1, rules.at(-1)).join("\n");
};

async function file(name: string, bytes: number | string = 2048) {
  const dir = await tempDir("eta-tui-attach-");
  const path = join(dir, name);
  await writeFile(
    path,
    typeof bytes === "string" ? bytes : Buffer.alloc(bytes, 7),
  );
  return path;
}

describe("uploading", () => {
  it("shows the name, size and progress above the box, in chunks", async () => {
    const { held, attach: answer } = uploads();
    const p = await pane(
      attaching({ answers: { "conversations.attach": answer } }),
    );
    await attach(p, await file("big.bin", CHUNK * 2));
    expect(p.text()).toContain("+ big.bin (768 KB, 0%)");
    held[0]!.answer();
    await settled(p);
    expect(p.text()).toContain("big.bin (768 KB, 50%)");
    held[1]!.answer();
    await settled(p);
    expect(p.text()).not.toContain("%");
    const sent = calls(p, "attach");
    expect(sent.map((a) => [a.index, a.last])).toEqual([
      [0, false],
      [1, true],
    ]);
    expect(new Set(sent.map((a) => a.uploadId)).size).toBe(1);
  });

  it("does not send while a file is still going up, and keeps the words", async () => {
    const { held, attach: answer } = uploads();
    const p = await pane(
      attaching({ answers: { "conversations.attach": answer } }),
    );
    await attach(p, await file("a.txt"));
    await typed(p, "here");
    await p.press(KEYS.enter);
    await settled(p);
    expect(calls(p, "send")).toEqual([]);
    expect(box(p)).toContain("here");
    expect(p.notices.at(-1)).toContain("Still uploading a.txt");
    held[0]!.answer();
    await settled(p);
    await p.press(KEYS.enter);
    await settled(p);
    expect(calls(p, "send")).toMatchObject([
      { text: "here", attachments: [held[0]!.args.uploadId] },
    ]);
  });

  it("sends files without words and clears them", async () => {
    const p = await pane(attaching());
    await attach(p, await file("a.txt"));
    await p.press(KEYS.enter);
    await settled(p);
    expect(calls(p, "send")).toMatchObject([{ text: "" }]);
    expect(calls(p, "send")[0]!.attachments).toHaveLength(1);
    expect(p.text()).not.toContain("a.txt");
  });

  it("takes files off one by one, and stops an upload that is taken off", async () => {
    const { held, attach: answer } = uploads();
    const p = await pane(
      attaching({ answers: { "conversations.attach": answer } }),
    );
    await attach(p, await file("first.txt"));
    held[0]!.answer();
    await settled(p);
    await attach(p, await file("second.bin", CHUNK * 3));
    await p.press("\u007F");
    await released();
    held[1]!.answer();
    await settled(p);
    expect(calls(p, "attach")).toHaveLength(2);
    expect(calls(p, "unattach")).toEqual([]);
    expect(p.text()).toContain("first.txt");
    expect(p.text()).not.toContain("second.bin");
    await p.press("\u007F");
    await settled(p);
    expect(calls(p, "unattach")).toMatchObject([
      { attachmentId: held[0]!.args.uploadId },
    ]);
  });

  it("takes back a file whose last answer came after it was taken off", async () => {
    const { held, attach: answer } = uploads();
    const p = await pane(
      attaching({ answers: { "conversations.attach": answer } }),
    );
    await attach(p, await file("late.txt"));
    await p.press("\u007F");
    held[0]!.answer();
    await settled(p);
    expect(calls(p, "unattach")).toMatchObject([
      { attachmentId: held[0]!.args.uploadId },
    ]);
  });

  it("says why one upload failed and leaves the others", async () => {
    const { held, attach: answer } = uploads();
    const p = await pane(
      attaching({ answers: { "conversations.attach": answer } }),
    );
    await attach(p, await file("kept.txt"));
    await attach(p, await file("lost.txt"));
    held[1]!.fail("connection closed");
    await settled(p);
    expect(p.notices.at(-1)).toBe(
      "Could not attach lost.txt: connection closed",
    );
    expect(p.text()).toContain("kept.txt");
    expect(p.text()).not.toContain("lost.txt (");
  });

  it.each([
    [
      "grown with its time kept",
      async (path: string) => {
        await appendFile(path, "more");
        await utimes(path, STARTED, STARTED);
      },
    ],
    ["cut short", (path: string) => truncate(path, CHUNK)],
    [
      "rewritten at the same size",
      async (path: string) => {
        await writeFile(path, Buffer.alloc(CHUNK * 3, 9));
        await utimes(path, new Date(0), new Date(0));
      },
    ],
  ])("stops when the file is %s under it", async (_, change) => {
    const { held, attach: answer } = uploads();
    const p = await pane(
      attaching({ answers: { "conversations.attach": answer } }),
    );
    const path = await file("moving.bin", CHUNK * 3);
    await utimes(path, STARTED, STARTED);
    await attach(p, path);
    await change(path);
    held[0]!.answer();
    await settled(p);
    expect(calls(p, "attach")).toHaveLength(1);
    expect(p.notices.at(-1)).toContain("the file changed");
    expect(p.text()).not.toContain("moving.bin (");
  });
});

describe("holding Backspace down", () => {
  const BACKSPACE = "\u007F";

  async function withFiles() {
    const p = await pane(attaching());
    await attach(p, await file("a.txt"));
    await attach(p, await file("b.txt"));
    return p;
  }

  it("clears the words and leaves the files", async () => {
    const p = await withFiles();
    await typed(p, "oops");
    for (let i = 0; i < 7; i++) await p.press(BACKSPACE);
    await settled(p);
    expect(p.text()).toContain("a.txt (2 KB), b.txt (2 KB)");
    expect(calls(p, "unattach")).toEqual([]);
  });

  it("keeps the files through the pause before a key starts repeating", async () => {
    const p = await withFiles();
    await typed(p, "o");
    let now = performance.now();
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    try {
      await p.press(BACKSPACE);
      now += 550;
      for (let i = 0; i < 3; i++) await p.press(BACKSPACE);
    } finally {
      clock.mockRestore();
    }
    await settled(p);
    expect(calls(p, "unattach")).toEqual([]);
  });

  it("takes a file off once the key was let go", async () => {
    const p = await withFiles();
    await typed(p, "o");
    await p.press(BACKSPACE);
    await released();
    await p.press(BACKSPACE);
    await settled(p);
    expect(calls(p, "unattach")).toHaveLength(1);
    expect(p.text()).toContain("a.txt (2 KB)");
    expect(p.text()).not.toContain("b.txt (");
  });

  it("goes by the release where the terminal reports it", async () => {
    setKittyProtocolActive(true);
    onTestFinished(() => setKittyProtocolActive(false));
    const p = await withFiles();
    await typed(p, "o");
    await p.press("\u001B[127u");
    for (let i = 0; i < 3; i++) await p.press("\u001B[127;1:2u");
    await settled(p);
    expect(calls(p, "unattach")).toEqual([]);
    await p.press("\u001B[127u");
    await p.press("\u001B[127u");
    await settled(p);
    expect(calls(p, "unattach")).toHaveLength(2);
  });
});

describe("an upload the host may have finished", () => {
  async function inFlight() {
    const { held, attach: answer } = uploads();
    const lost = (code: "timeout" | "disconnected" | "server") =>
      held[0]!.drop(new WireError(code, code));
    const p = await pane(
      attaching({ answers: { "conversations.attach": answer } }),
    );
    await attach(p, await file("last.txt"));
    const id = () => held[0]!.args.uploadId;
    return { p, lost, id };
  }

  it("is withdrawn when the answer to it never came", async () => {
    const { p, lost, id } = await inFlight();
    lost("timeout");
    await settled(p);
    expect(calls(p, "unattach")).toEqual([
      { conversationId: expect.any(String), attachmentId: id() },
    ]);
  });

  it("is withdrawn once the connection is back", async () => {
    const { p, lost, id } = await inFlight();
    p.status("reconnecting");
    lost("disconnected");
    await settled(p);
    expect(calls(p, "unattach")).toEqual([]);
    p.status("open");
    p.status("reconnecting");
    p.status("open");
    await settled(p);
    expect(calls(p, "unattach")).toMatchObject([{ attachmentId: id() }]);
  });

  it("is left alone when the host refused it", async () => {
    const { p, lost } = await inFlight();
    lost("server");
    await settled(p);
    expect(calls(p, "unattach")).toEqual([]);
  });

  it("is withdrawn on quitting while its last chunk is on the way", async () => {
    const { p, id } = await inFlight();
    withdrawUnsent(p.ctx.wire);
    await settled(p);
    expect(calls(p, "unattach")).toMatchObject([{ attachmentId: id() }]);
  });
});

describe("what is refused before uploading", () => {
  it("names the limit for a file too large, and for an empty one", async () => {
    const p = await pane(attaching());
    await attach(p, await file("huge.bin", MAX_ATTACHMENT_BYTES + 1));
    expect(p.notices.at(-1)).toContain("a file is at most 20 MB");
    await attach(p, await file("empty.txt", ""));
    expect(p.notices.at(-1)).toContain("the file is empty");
    expect(calls(p, "attach")).toEqual([]);
  });

  it("says a missing path and a directory cannot be attached", async () => {
    const p = await pane(attaching());
    const dir = await tempDir("eta-tui-attach-");
    await mkdir(join(dir, "inner"));
    await attach(p, join(dir, "nope.txt"));
    expect(p.notices.at(-1)).toMatch(/Could not attach nope\.txt: .*ENOENT/);
    await attach(p, join(dir, "inner"));
    expect(p.notices.at(-1)).toContain("it is not a file");
    expect(calls(p, "attach")).toEqual([]);
  });

  it("stops at ten files and keeps the newest in sight at 40 by 10", async () => {
    const p = await pane(attaching({ columns: 40, rows: 10 }));
    const path = await file("n.txt");
    for (let i = 0; i < 11; i++) await attach(p, path);
    expect(calls(p, "attach")).toHaveLength(10);
    expect(p.notices.at(-1)).toContain("at most 10 files");
    expect(p.lines()).toHaveLength(10);
    expect(p.text()).toMatch(/\d more, /);
    expect(box(p)).toContain("Write a message");
  });

  it("is refused on a host without the op", async () => {
    const p = await pane(attaching({ ops: ["conversations.send"] }));
    await attach(p, await file("a.txt"));
    expect(p.notices.at(-1)).toContain("too old for /attach");
    expect(calls(p, "attach")).toEqual([]);
  });

  it("says it in Chinese", async () => {
    const p = await pane(attaching({ locale: "zh" }));
    await attach(p, await file("empty.txt", ""));
    expect(p.notices.at(-1)).toBe("附不上 empty.txt：文件是空的");
  });
});

describe("pasting a path", () => {
  it("offers to attach it, and does only on the key", async () => {
    const p = await pane(attaching());
    const path = await file("shot.png");
    await p.press(paste(path));
    await settled(p);
    expect(p.text()).toContain("Attach shot.png? Alt+A");
    expect(calls(p, "attach")).toEqual([]);
    await p.press(ALT_A);
    await settled(p);
    expect(calls(p, "attach")).toMatchObject([
      { name: "shot.png", contentType: "image/png" },
    ]);
    expect(box(p)).toContain("Write a message");
    expect(p.text()).not.toContain("Attach shot.png?");
  });

  it("drops the offer once the text is changed, and attaches nothing", async () => {
    const p = await pane(attaching());
    await p.press(paste(await file("shot.png")));
    await typed(p, " is broken");
    await settled(p);
    expect(p.text()).not.toContain("Attach shot.png?");
    await p.press(ALT_A);
    await settled(p);
    expect(calls(p, "attach")).toEqual([]);
  });
});

describe("completing a path with Tab after /attach", () => {
  it("completes a path, through a directory, without opening by itself", async () => {
    const dir = await tempDir("eta-tui-tab-");
    await mkdir(join(dir, "reports"));
    await writeFile(join(dir, "reports", "may 2026.txt"), "x");
    const p = await pane(attaching({ columns: 240 }));
    await typed(p, `/attach ${dir}/rep`);
    await p.settle();
    expect(p.text()).not.toContain("❯");
    const completed = async (text: string) => {
      await p.press(KEYS.tab);
      await vi.waitFor(async () => {
        await settled(p);
        expect(box(p)).toContain(text);
      });
    };
    await completed("reports/");
    await completed("reports/may 2026.txt");
    await p.press(KEYS.enter);
    await settled(p);
    expect(calls(p, "attach")).toMatchObject([{ name: "may 2026.txt" }]);
  });
});
