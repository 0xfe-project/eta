/** What becomes of a message the host did not answer for, and of the files that were on it. */
import type { Pane, PaneOptions } from "./pane";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { WireError } from "../../src/connection/wire";
import { withdrawUnsent } from "../../src/ext/conversation/composer/upload";
import { tempDir, until } from "../support/temp";
import { KEYS, realDelay } from "../ui-support/render";
import { pane, row, rows } from "./pane";

type Args = Record<string, unknown>;

const BACKSPACE = "\u007F";
const paste = (text: string) => `\u001B[200~${text}\u001B[201~`;
const lost = () => new WireError("timeout", "no reply in time");

function failing(first: () => Error = lost) {
  const fail: (() => void)[] = [];
  const send = () =>
    new Promise((_, reject) => fail.push(() => reject(first())));
  return {
    fail: async () => {
      await until(() => fail.length > 0, 20_000, "the send to be asked");
      fail.shift()!();
    },
    send,
  };
}

function sending(
  send: (args: Args) => unknown,
  patch: Partial<PaneOptions> = {},
): PaneOptions {
  return {
    messages: rows(1, 1),
    ops: [
      "conversations.send",
      "conversations.attach",
      "conversations.unattach",
    ],
    columns: 100,
    answers: {
      "conversations.send": send,
      "conversations.attach": (args) => ({
        attachment: args.last
          ? {
              id: args.uploadId,
              name: args.name,
              contentType: args.contentType,
              size: 2048,
            }
          : null,
      }),
    },
    ...patch,
  };
}

async function typed(p: Pane, text: string) {
  for (const char of text) await p.press(char);
}

async function settled(p: Pane) {
  await realDelay(30);
  await p.settle();
}

async function attach(p: Pane, name: string) {
  const path = join(await tempDir("eta-tui-resend-"), name);
  await writeFile(path, "x".repeat(2048));
  await typed(p, `/attach ${path}`);
  await p.press(KEYS.enter);
  await until(
    async () => {
      await p.settle(0);
      return p.text().includes(`${name} (2 KB)`);
    },
    20_000,
    `${name} to be uploaded`,
  );
  await settled(p);
}

async function enter(p: Pane) {
  await p.press(KEYS.enter);
  await settled(p);
}

async function clearBox(p: Pane, characters: number) {
  for (let i = 0; i < characters; i++) await p.press(BACKSPACE);
}

const sent = (p: Pane) =>
  p.calls
    .filter((call) => call.op === "conversations.send")
    .map((call) => call.args);

describe("sending again what got no answer", () => {
  it.each(["timeout", "disconnected"] as const)(
    "is the same message to the host after a %s",
    async (code) => {
      const host = failing(() => new WireError(code, code));
      const p = await pane(sending(host.send));
      await attach(p, "a.txt");
      await typed(p, "review this");
      await enter(p);
      await host.fail();
      await settled(p);
      await enter(p);
      const [first, again] = sent(p);
      expect(again!.attachments).toEqual(first!.attachments);
      expect(again!.clientId).toBe(first!.clientId);
    },
  );

  it("is the same message with a folded paste in it", async () => {
    const host = failing();
    const p = await pane(sending(host.send));
    await p.press(paste("line\n".repeat(30)));
    await enter(p);
    await host.fail();
    await settled(p);
    await enter(p);
    const [first, again] = sent(p);
    expect(again!.blocks).toEqual(first!.blocks);
    expect(again!.clientId).toBe(first!.clientId);
  });

  it("is a new message once the words changed", async () => {
    const host = failing();
    const p = await pane(sending(host.send));
    await typed(p, "review this");
    await enter(p);
    await host.fail();
    await settled(p);
    await typed(p, "!");
    await enter(p);
    const [first, again] = sent(p);
    expect(again!.clientId).not.toBe(first!.clientId);
  });

  it("is a new message once a file was taken off", async () => {
    const host = failing();
    const p = await pane(sending(host.send));
    await attach(p, "a.txt");
    await attach(p, "b.txt");
    await enter(p);
    await host.fail();
    await settled(p);
    await clearBox(p, 1);
    await enter(p);
    const [first, again] = sent(p);
    expect(again!.clientId).not.toBe(first!.clientId);
  });

  it("is a new message when the host refused the first", async () => {
    const host = failing(() => new WireError("server", "no"));
    const p = await pane(sending(host.send));
    await typed(p, "review this");
    await enter(p);
    await host.fail();
    await settled(p);
    await enter(p);
    const [first, again] = sent(p);
    expect(again!.clientId).not.toBe(first!.clientId);
  });

  it("stops being the same message once it went through", async () => {
    let calls = 0;
    const p = await pane(
      sending(() => {
        if (calls++ === 0) throw lost();
        return {};
      }),
    );
    await typed(p, "yes");
    await enter(p);
    await enter(p);
    await typed(p, "yes");
    await enter(p);
    const [first, again, later] = sent(p);
    expect(again!.clientId).toBe(first!.clientId);
    expect(later!.clientId).not.toBe(first!.clientId);
  });
});

describe("what counts as the same message", () => {
  async function unansweredYes(patch: Partial<PaneOptions> = {}) {
    let calls = 0;
    const p = await pane(
      sending(() => {
        if (calls++ === 0) throw lost();
        return {};
      }, patch),
    );
    await typed(p, "yes");
    await enter(p);
    return p;
  }

  const ids = (p: Pane) => sent(p).map((args) => args.clientId);

  it("is not the same words typed again after clearing the box", async () => {
    const p = await unansweredYes();
    await clearBox(p, 3);
    await typed(p, "yes");
    await enter(p);
    const [first, again] = ids(p);
    expect(again).not.toBe(first);
  });

  it("is not the message once it was changed and changed back", async () => {
    const p = await unansweredYes();
    await typed(p, "!");
    await clearBox(p, 1);
    await enter(p);
    const [first, again] = ids(p);
    expect(sent(p)[1]).toMatchObject({ text: "yes" });
    expect(again).not.toBe(first);
  });

  it("is the message taken from the history and left as it was", async () => {
    const p = await unansweredYes();
    await clearBox(p, 3);
    await p.press(KEYS.up);
    await enter(p);
    const [first, again] = ids(p);
    expect(again).toBe(first);
  });

  it("is not the history entry once new words like it were sent", async () => {
    const p = await unansweredYes();
    await clearBox(p, 3);
    await typed(p, "yes");
    await enter(p);
    await p.press(KEYS.up);
    await enter(p);
    const [first, , third] = ids(p);
    expect(third).not.toBe(first);
  });

  it("is never a message sent by a command", async () => {
    const p = await pane(
      sending(() => {
        throw lost();
      }),
    );
    for (let i = 0; i < 2; i++) {
      await typed(p, "/queue yes");
      await enter(p);
    }
    const [first, again] = ids(p);
    expect(again).not.toBe(first);
  });
});

const box = (p: Pane) => {
  const lines = p.lines();
  const rules = lines.flatMap((l, at) => (l.startsWith("───") ? [at] : []));
  return lines.slice(rules.at(-2)! + 1, rules.at(-1)).join("\n");
};

const ARRIVED = [
  ["in the transcript", (id: string) => [[row(2, { id })], []]],
  ["waiting in the queue", (id: string) => [[], [row(2, { id })]]],
  [
    "merged into another message",
    (id: string) => [[row(2, { data: { mergedIds: [id] } })], []],
  ],
] as const;

async function unanswered(options: { file?: boolean; then?: string } = {}) {
  const host = failing();
  const p = await pane(sending(host.send, { hasMore: true }));
  if (options.file) await attach(p, "a.txt");
  await typed(p, "go on");
  await enter(p);
  if (options.then !== undefined) await typed(p, options.then);
  const fail = async () => {
    await host.fail();
    await settled(p);
  };
  const arrive = async (where: (typeof ARRIVED)[number][1] = ARRIVED[0][1]) => {
    const [messages, held] = where(sent(p)[0]!.clientId as string);
    p.push([row(1), ...messages], [...held]);
    await settled(p);
  };
  return { p, fail, arrive };
}

const unattached = (p: Pane) =>
  p.calls.filter((call) => call.op === "conversations.unattach");

describe("a returned draft whose message shows up after all", () => {
  it.each(ARRIVED)("leaves the box once it is %s", async (_, where) => {
    const { p, fail, arrive } = await unanswered({ file: true });
    await fail();
    expect(box(p)).toContain("go on");
    await arrive(where);
    expect(box(p)).not.toContain("go on");
    expect(p.text()).not.toContain("a.txt (2 KB)");
    expect(p.notices.at(-1)).toContain("Already delivered");
    expect(unattached(p)).toEqual([]);
    await enter(p);
    expect(sent(p)).toHaveLength(1);
  });

  it("is never put there when the message showed up before the failure", async () => {
    const { p, fail, arrive } = await unanswered({ file: true });
    await arrive();
    await fail();
    expect(box(p)).not.toContain("go on");
    expect(p.text()).not.toContain("a.txt (2 KB)");
    expect(p.notices).toEqual([expect.stringContaining("Already delivered")]);
  });

  it("stays when one character was changed", async () => {
    const { p, fail, arrive } = await unanswered();
    await fail();
    await typed(p, "!");
    await arrive();
    expect(box(p)).toContain("go on!");
  });

  it("does not leave its files to the history once it is there", async () => {
    const { p, fail, arrive } = await unanswered({ file: true, then: "other" });
    await fail();
    await arrive();
    expect(box(p)).toContain("other");
    expect(p.notices.at(-1)).toContain("Already delivered");
    await clearBox(p, "other".length);
    await p.press(KEYS.up);
    await settled(p);
    expect(box(p)).toContain("line 2");
    await p.press(KEYS.up);
    await settled(p);
    expect(box(p)).toContain("go on");
    expect(p.text()).not.toContain("a.txt (2 KB)");
  });
});

describe("how long a message stays the same one", () => {
  const MINUTE = 60_000;

  function clock() {
    let now = Date.now();
    const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
    onTestFinished(() => spy.mockRestore());
    return (minutes: number) => {
      now += minutes * MINUTE;
    };
  }

  async function fromHistory(p: Pane) {
    await p.press(KEYS.up);
    await enter(p);
  }

  it("ends for good once it was seen, even after scrolling out of what is loaded", async () => {
    const { p, fail, arrive } = await unanswered();
    await fail();
    await clearBox(p, "go on".length);
    await arrive();
    p.push(rows(100, 150));
    await settled(p);
    expect(p.text()).not.toContain("line 1\n");
    await fromHistory(p);
    const [first, again] = sent(p);
    expect(again!.clientId).not.toBe(first!.clientId);
  });

  it.each([
    [1, [expect.stringContaining("Already delivered")]],
    [151, []],
  ])(
    "says so when the host answers a resend with the message at %i",
    async (seq, said) => {
      let calls = 0;
      const p = await pane(
        sending(
          (args) => {
            if (calls++ === 0) throw lost();
            return { message: row(seq, { id: args.clientId as string }) };
          },
          { messages: rows(100, 150) },
        ),
      );
      await typed(p, "go on");
      await enter(p);
      p.notices.length = 0;
      await enter(p);
      expect(p.notices).toEqual(said);
    },
  );

  it.each([
    ["the draft left in the box", enter],
    [
      "the entry taken from the history",
      async (p: Pane) => {
        await clearBox(p, "go on".length);
        await fromHistory(p);
      },
    ],
  ])("ends after a few minutes for %s", async (_, again) => {
    const later = clock();
    const { p, fail } = await unanswered();
    await fail();
    later(6);
    await again(p);
    const [first, second] = sent(p);
    expect(second!.clientId).not.toBe(first!.clientId);
  });

  it("is counted from the first failure, not from the latest try", async () => {
    const later = clock();
    const { p, fail } = await unanswered();
    await fail();
    later(3);
    await enter(p);
    await fail();
    later(3);
    await enter(p);
    const [first, second, third] = sent(p);
    expect(second!.clientId).toBe(first!.clientId);
    expect(third!.clientId).not.toBe(first!.clientId);
  });
});

describe("a message that failed while the next was being typed", () => {
  async function failedUnderNextWords(words: string) {
    const host = failing();
    const p = await pane(sending(host.send));
    await attach(p, "a.txt");
    if (words !== "") await typed(p, words);
    await enter(p);
    await typed(p, "unrelated");
    await host.fail();
    await settled(p);
    return p;
  }

  it("keeps its files off the new words and says where they are", async () => {
    const p = await failedUnderNextWords("review this");
    expect(p.text()).not.toContain("a.txt (2 KB)");
    expect(p.notices.at(-1)).toContain("its files");
    await enter(p);
    expect(sent(p)[1]).toMatchObject({ text: "unrelated" });
    expect(sent(p)[1]).not.toHaveProperty("attachments");
  });

  it("brings its files back with it from the history", async () => {
    const p = await failedUnderNextWords("review this");
    await clearBox(p, "unrelated".length);
    await p.press(KEYS.up);
    await settled(p);
    expect(p.text()).toContain("a.txt (2 KB)");
    await enter(p);
    const [first, again] = sent(p);
    expect(again!.text).toBe("review this");
    expect(again!.attachments).toEqual(first!.attachments);
    expect(again!.clientId).toBe(first!.clientId);
  });

  it("takes its files along when the history is walked past it", async () => {
    const p = await failedUnderNextWords("review this");
    await clearBox(p, "unrelated".length);
    await p.press(KEYS.up);
    await p.press(KEYS.down);
    await settled(p);
    expect(p.text()).not.toContain("a.txt (2 KB)");
    await p.press(KEYS.up);
    await settled(p);
    expect(p.text()).toContain("a.txt (2 KB)");
  });

  it("leaves the files with the words once they are edited", async () => {
    const p = await failedUnderNextWords("review this");
    await clearBox(p, "unrelated".length);
    await p.press(KEYS.up);
    await typed(p, "?");
    await enter(p);
    expect(sent(p)[1]!.attachments).toHaveLength(1);
    await p.press(KEYS.up);
    await p.press(KEYS.up);
    await settled(p);
    expect(p.text()).not.toContain("a.txt (2 KB)");
  });

  it("can get back files that had no words with them", async () => {
    const p = await failedUnderNextWords("");
    expect(p.text()).not.toContain("a.txt (2 KB)");
    expect(p.notices.at(-1)).toContain("files back");
    await clearBox(p, "unrelated".length);
    await p.press(KEYS.up);
    await settled(p);
    expect(p.text()).toContain("a.txt (2 KB)");
    await enter(p);
    const [first, again] = sent(p);
    expect(again!.attachments).toEqual(first!.attachments);
    expect(again!.clientId).toBe(first!.clientId);
  });

  it("has its files withdrawn on quitting like the ones in the box", async () => {
    const p = await failedUnderNextWords("review this");
    withdrawUnsent(p.ctx.wire);
    await settled(p);
    expect(
      p.calls.filter((call) => call.op === "conversations.unattach"),
    ).toHaveLength(1);
  });
});
