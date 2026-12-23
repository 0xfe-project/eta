import type { AttachmentView } from "@eta/client-contracts";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDraftStore } from "../../src/config/drafts";
import { row, rows } from "../conversation/pane";
import { tempDir } from "../support/temp";
import { draftRuns } from "../ui-support/draft-runs";
import { eagerDraftFs } from "../ui-support/eager-draft-fs";
import { KEYS, plain } from "../ui-support/render";
import { callsOf, inputBox, quiet, settle, typingApp } from "./world";

const paste = Array.from({ length: 12 }, (_, i) => `row ${i}`).join("\n");
const file: AttachmentView = {
  id: "0c2c1f5e-0000-4000-8000-000000000001",
  name: "notes.txt",
  contentType: "text/plain",
  size: 5,
};
const OPS = [
  "conversations.send",
  "conversations.attach",
  "conversations.unattach",
  "conversations.recall",
];

async function disk() {
  const directory = join(await tempDir("eta-drafts-app-"), "tui-drafts");
  const runs = draftRuns();
  return {
    store: () =>
      createDraftStore(directory, { idleMs: 20 }, eagerDraftFs, runs.next()),
    files: async () =>
      (await readdir(directory).catch(() => [])).filter((name) =>
        name.endsWith(".json"),
      ),
  };
}

const written = () => settle(150);

describe("drafts survive the program", () => {
  it("comes back in another run with the cursor at the end", async () => {
    const { store } = await disk();
    const first = await typingApp(quiet, { drafts: store() });
    await first.type("half a thought");
    await written();
    const second = await typingApp(quiet, { drafts: store() });
    expect(inputBox(second)).toBe("half a thought");
    await second.type("!");
    expect(inputBox(second)).toBe("half a thought!");
  });

  it("is deleted once sent or once the box is emptied", async () => {
    const { store, files } = await disk();
    const r = await typingApp(quiet, { drafts: store() });
    await r.type("send me");
    await written();
    expect(await files()).toHaveLength(1);
    await r.press(KEYS.enter);
    await written();
    expect(await files()).toEqual([]);
    await r.type("clear me");
    await written();
    await r.press(KEYS.ctrlC);
    await written();
    expect(await files()).toEqual([]);
    expect(inputBox(await typingApp(quiet, { drafts: store() }))).toContain(
      "Write a message",
    );
  });

  it("is still there when the program dies before the host answered", async () => {
    const { store } = await disk();
    const hung = await typingApp(quiet, {
      drafts: store(),
      answers: { "conversations.send": () => new Promise(() => {}) },
    });
    await hung.type("did this get through");
    await hung.press(KEYS.enter);
    await written();
    const next = await typingApp(quiet, { drafts: store() });
    expect(inputBox(next)).toBe("did this get through");
    await next.press(KEYS.enter);
    await written();
    const [first] = callsOf(hung.calls, "conversations.send");
    const [again] = callsOf(next.calls, "conversations.send");
    expect(again!.clientId).toBe(first!.clientId);
  });

  it("goes away when that message turns out to have arrived", async () => {
    const { store, files } = await disk();
    const hung = await typingApp(quiet, {
      drafts: store(),
      answers: { "conversations.send": () => new Promise(() => {}) },
    });
    await hung.type("it did get through");
    await hung.press(KEYS.enter);
    await written();
    const id = callsOf(hung.calls, "conversations.send")[0]!.clientId as string;
    const next = await typingApp(
      { messages: [row(1, { id, text: "it did get through" })] },
      { drafts: store() },
    );
    await written();
    expect(inputBox(next)).not.toContain("it did get through");
    expect(plain(next)).toContain("Already delivered");
    expect(await files()).toEqual([]);
  });

  it("puts a folded paste back whole", async () => {
    const { store } = await disk();
    const first = await typingApp(quiet, { drafts: store() });
    await first.type("see ");
    await first.press(KEYS.paste(paste));
    await written();
    const second = await typingApp(quiet, { drafts: store() });
    expect(inputBox(second)).toContain("see [paste #1 +12 lines]");
    await second.press(KEYS.enter);
    await settle();
    expect(callsOf(second.calls, "conversations.send")).toMatchObject([
      { text: `see ${paste}`, blocks: [[4, 4 + paste.length]] },
    ]);
  });

  it("saves the box, not the older message Up is showing", async () => {
    const { store } = await disk();
    const first = await typingApp(
      { messages: [row(1, { text: "an old one" })] },
      { drafts: store() },
    );
    await first.press(KEYS.up);
    expect(inputBox(first)).toBe("an old one");
    await written();
    const second = await typingApp(quiet, { drafts: store() });
    expect(inputBox(second)).not.toContain("an old one");
  });

  it("saves the words Ctrl+C cleared once Up has put them back", async () => {
    const { store } = await disk();
    const first = await typingApp(quiet, { drafts: store() });
    await first.type("not sent yet");
    await first.press(KEYS.ctrlC);
    await first.press(KEYS.up);
    await written();
    expect(inputBox(await typingApp(quiet, { drafts: store() }))).toBe(
      "not sent yet",
    );
  });

  it("belongs to its conversation and no other", async () => {
    const { store, files } = await disk();
    const first = await typingApp(quiet, { drafts: store() });
    await first.type("only here");
    await written();
    const elsewhere = await typingApp(quiet, {
      drafts: store(),
      state: {
        tabs: [{ kind: "conversation", id: "another-conversation" }],
        activeTab: 0,
      },
    });
    await written();
    expect(plain(elsewhere)).not.toContain("only here");
    expect(await files()).toHaveLength(1);
  });

  it("keeps words typed on the home screen off the disk", async () => {
    const { store, files } = await disk();
    const r = await typingApp(quiet, {
      drafts: store(),
      state: { tabs: [], activeTab: undefined },
    });
    await r.type("home words");
    await written();
    expect(await files()).toEqual([]);
  });

  it("keeps attached files through quitting and sends them in the next run", async () => {
    const { store } = await disk();
    const answers = {
      "conversations.recall": () => ({ recalled: true }),
      "conversations.attach": () => ({ attachment: file }),
    };
    const held = row(5, { text: "with a file", data: { attachments: [file] } });
    const first = await typingApp(
      { messages: rows(1, 1), held: [held], ops: OPS },
      { drafts: store(), answers },
    );
    await first.press(KEYS.up);
    await settle();
    await written();
    expect(plain(first)).toContain("notes.txt");
    first.controller.setPhase({ name: "stopped" });
    await settle();
    expect(callsOf(first.calls, "conversations.unattach")).toEqual([]);
    const second = await typingApp(
      { messages: rows(1, 1), ops: OPS },
      { drafts: store(), answers },
    );
    await settle();
    expect(plain(second)).toContain("notes.txt");
    await second.press(KEYS.enter);
    await settle();
    expect(callsOf(second.calls, "conversations.send")).toMatchObject([
      { text: "with a file", attachments: [file.id] },
    ]);
  });

  it("says which file the host no longer has, and keeps the words", async () => {
    const { store } = await disk();
    const held = row(5, { text: "with a file", data: { attachments: [file] } });
    const first = await typingApp(
      { messages: rows(1, 1), held: [held], ops: OPS },
      {
        drafts: store(),
        answers: { "conversations.recall": () => ({ recalled: true }) },
      },
    );
    await first.press(KEYS.up);
    await settle();
    await written();
    const second = await typingApp(
      { messages: rows(1, 1), ops: OPS },
      {
        drafts: store(),
        answers: {
          "conversations.attach": () => {
            throw new Error("chunk 1 is out of order; start the upload again");
          },
        },
      },
    );
    await written();
    expect(plain(second)).toContain("notes.txt is no longer on the host");
    expect(inputBox(second)).toBe("with a file");
    await second.press(KEYS.enter);
    await settle();
    expect(
      callsOf(second.calls, "conversations.send")[0]!.attachments,
    ).toBeUndefined();
  });
});

describe("up takes what I said in this conversation", () => {
  const said = {
    messages: [
      row(1, { text: "first question" }),
      row(2, { author: "agent", agentId: "a1", text: "an answer" }),
      row(3, { text: "again" }),
      row(4, { text: "again" }),
      row(5, {
        author: "system",
        text: "> Bo\n\nfrom a channel",
        data: {
          channel: {
            channelId: "c",
            platform: "slack",
            senderId: "s",
            senderName: "Bo",
          },
        },
      }),
      row(6, { text: "woke by a watch", data: { event: "watch_wake" } }),
    ],
  };

  it("newest first, repeats once, nothing sent for me", async () => {
    const r = await typingApp(said);
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("again");
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("first question");
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("first question");
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    expect(inputBox(r)).not.toContain("again");
  });

  it("finds what Ctrl+C cleared in its place among them", async () => {
    const r = await typingApp(said);
    await r.type("thrown away");
    await r.press(KEYS.ctrlC);
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("thrown away");
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("again");
    r.push([...said.messages, row(7, { text: "sent afterwards" })]);
    await settle();
    await r.press(KEYS.down);
    await r.press(KEYS.down);
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("sent afterwards");
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("thrown away");
  });

  it("folds a sent paste again and sends it whole", async () => {
    const r = await typingApp({
      messages: [
        row(1, {
          text: `see ${paste}`,
          data: { blocks: [[4, 4 + paste.length]] },
        }),
      ],
    });
    await r.press(KEYS.up);
    expect(inputBox(r)).toContain("see [paste #1 +12 lines]");
    await r.press(KEYS.enter);
    await settle();
    expect(callsOf(r.calls, "conversations.send")).toMatchObject([
      { text: `see ${paste}` },
    ]);
  });

  it("reads older pages when Up reaches the oldest one held", async () => {
    const r = await typingApp(
      {
        messages: [row(10, { text: "newest" })],
        hasMore: true,
        ops: ["conversations.send", "conversations.history"],
      },
      {
        answers: {
          "conversations.history": () => ({
            messages: [row(1, { text: "much older" })],
            hasMore: false,
          }),
        },
      },
    );
    await r.press(KEYS.up);
    await settle();
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("much older");
  });
});

describe("older pages under Up", () => {
  it("appends only what is older when a text repeats", async () => {
    const r = await typingApp(
      {
        messages: [
          row(10, { text: "yes" }),
          row(11, { text: "middle" }),
          row(12, { text: "yes" }),
        ],
        hasMore: true,
        ops: ["conversations.send", "conversations.history"],
      },
      {
        answers: {
          "conversations.history": () => ({
            messages: [row(1, { text: "much older" })],
            hasMore: false,
          }),
        },
      },
    );
    const walked: string[] = [];
    for (let i = 0; i < 5; i++) {
      await r.press(KEYS.up);
      await settle();
      walked.push(inputBox(r));
    }
    expect(walked).toEqual([
      "yes",
      "middle",
      "yes",
      "much older",
      "much older",
    ]);
  });
});
