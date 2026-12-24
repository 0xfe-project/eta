import type { AttachmentView } from "@eta/client-contracts";
import type { DraftFs } from "../../src/config/draft-file";
import type { Machine } from "../../src/config/draft-owners";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDraftStore } from "../../src/config/drafts";
import { WireError } from "../../src/connection/wire";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { ID, row, rows, scriptedWire } from "../conversation/pane";
import { readIfThere, tempDir } from "../support/temp";
import { renderApp } from "../ui-support/app";
import { testConfig } from "../ui-support/config";
import { draftRuns } from "../ui-support/draft-runs";
import { eagerDraftFs } from "../ui-support/eager-draft-fs";
import { KEYS, plain } from "../ui-support/render";
import { inputBox, quiet, settle, typingApp } from "./world";

const file: AttachmentView = {
  id: "0c2c1f5e-0000-4000-8000-000000000003",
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
const written = () => settle(150);
const hung = { "conversations.send": () => new Promise(() => {}) };
const delivered = {
  "conversations.send": () => ({ message: { seq: 9 }, nobody: false }),
};

interface Stored {
  box: { text: string; clientId?: string };
  waiting: { text: string; clientId?: string; files: unknown[] }[];
}

async function disk() {
  const directory = join(await tempDir("eta-truth-"), "tui-drafts");
  const read = async (): Promise<Stored | undefined> => {
    const name = (await readdir(directory).catch(() => [])).find((each) =>
      each.endsWith(".json"),
    );
    const text = name && (await readIfThere(join(directory, name)));
    return text ? (JSON.parse(text) as Stored) : undefined;
  };
  const runs = draftRuns();
  const created = (fs: DraftFs, idleMs: number, machine: Machine) =>
    createDraftStore(directory, { idleMs, mostMs: idleMs * 4 }, fs, machine);
  const store = (fs: DraftFs = eagerDraftFs, idleMs = 20) =>
    created(fs, idleMs, runs.next());
  const beside = () => created(eagerDraftFs, 20, runs.beside());
  return { directory, read, store, beside };
}

type Drafts = ReturnType<typeof createDraftStore>;

async function quit(
  app: {
    controller: Awaited<ReturnType<typeof renderApp>>["controller"];
    unmount: () => void;
  },
  drafts: Drafts,
) {
  app.controller.setPhase({ name: "stopped" });
  await settle();
  drafts.flush();
  app.unmount();
}

describe("what is left behind on the way out", () => {
  const conversation = (text: string) => ({
    messages: rows(1, 1),
    held: [row(5, { text, data: { attachments: [file] } })],
    ops: OPS,
  });
  const answers = {
    "conversations.recall": () => ({ recalled: true }),
    "conversations.attach": () => ({ attachment: file }),
  };

  it.each(["see the log", ""])(
    "keeps the files of a message that did not go out (%j)",
    async (text) => {
      const { read, store } = await disk();
      let fail: (error: Error) => void = () => {};
      const drafts = store();
      const app = await typingApp(conversation(text), {
        drafts,
        answers: {
          ...answers,
          "conversations.send": () =>
            new Promise((_, reject) => {
              fail = reject;
            }),
        },
      });
      await app.press(KEYS.up);
      await settle();
      app.push(rows(1, 1), []);
      await settle();
      await app.press(KEYS.enter);
      await app.type("bee");
      fail(new Error("refused"));
      await settle();
      await quit(app, drafts);
      expect((await read())?.waiting).toMatchObject([{ text, files: [file] }]);
    },
  );
});

describe("two windows on one conversation", () => {
  const next = async (store: () => Drafts) =>
    inputBox(await typingApp(quiet, { drafts: store() }));

  it("leaves the second window's box empty", async () => {
    const { store, beside } = await disk();
    const first = await typingApp(quiet, { drafts: store() });
    await first.type("in the first window");
    await written();
    const second = await typingApp(quiet, { drafts: beside() });
    expect(inputBox(second)).toContain("Write a message");
  });

  it.each(["one already open", "one opened after it"])(
    "keeps the long draft when %s sends a short message",
    async (when) => {
      const { store, beside } = await disk();
      const y = store();
      const x = beside();
      const early =
        when === "one already open"
          ? await typingApp(quiet, { drafts: x, answers: delivered })
          : undefined;
      const second = await typingApp(quiet, { drafts: y });
      await second.type("a long and careful draft");
      await written();
      const first =
        early ?? (await typingApp(quiet, { drafts: x, answers: delivered }));
      await first.type("hi");
      await first.press(KEYS.enter);
      await written();
      await quit(first, x);
      await quit(second, y);
      expect(await next(store)).toContain("a long and careful draft");
    },
  );

  it("keeps what the second typed when the first sends what it had", async () => {
    const { store, beside } = await disk();
    const x = store();
    const first = await typingApp(quiet, { drafts: x, answers: delivered });
    await first.type("base");
    await written();
    const y = beside();
    const second = await typingApp(quiet, { drafts: y });
    await second.type("and a long paragraph");
    await written();
    await first.press(KEYS.enter);
    await written();
    await quit(first, x);
    await quit(second, y);
    const box = await next(store);
    expect(box).toContain("and a long paragraph");
    expect(box).not.toContain("base");
  });

  it("brings both drafts back once both have closed", async () => {
    const { store, beside } = await disk();
    const x = store();
    const first = await typingApp(quiet, { drafts: x });
    await first.type("from one");
    await written();
    const y = beside();
    const second = await typingApp(quiet, { drafts: y });
    await second.type("from the other");
    await written();
    await quit(first, x);
    await quit(second, y);
    expect(await next(store)).toContain("from one\nfrom the other");
  });
});

describe("what was cleared with ctrl+C", () => {
  const again = async (store: () => Drafts) => {
    const drafts = store();
    const app = await typingApp(quiet, { drafts });
    await written();
    return { app, drafts };
  };

  it("stays gone after it was put back into the box", async () => {
    const { store } = await disk();
    const x = store();
    const first = await typingApp(quiet, { drafts: x, answers: hung });
    await first.type("never answered");
    await first.press(KEYS.enter);
    await quit(first, x);
    const second = await again(store);
    expect(inputBox(second.app)).toContain("never answered");
    await second.app.press(KEYS.ctrlC);
    await written();
    await quit(second.app, second.drafts);
    expect(inputBox((await again(store)).app)).toContain("Write a message");
  });

  it("stays gone after Up brought it back from beside other words", async () => {
    const { store } = await disk();
    let fail: () => void = () => {};
    const x = store();
    const first = await typingApp(quiet, {
      drafts: x,
      answers: {
        "conversations.send": () =>
          new Promise((_, reject) => {
            fail = () => reject(new Error("refused"));
          }),
      },
    });
    await first.type("refused one");
    await first.press(KEYS.enter);
    await first.type("x");
    fail();
    await written();
    await first.press(KEYS.ctrlC);
    await first.press(KEYS.up);
    await first.press(KEYS.up);
    expect(inputBox(first)).toBe("refused one");
    await first.press(KEYS.ctrlC);
    await written();
    await quit(first, x);
    expect(inputBox((await again(store)).app)).toContain("Write a message");
  });
});

describe("ctrl+C", () => {
  it("takes the words out of the draft and leaves the files the box keeps", async () => {
    const { read, store } = await disk();
    const app = await typingApp(
      {
        messages: rows(1, 1),
        held: [row(5, { text: "see", data: { attachments: [file] } })],
        ops: OPS,
      },
      {
        drafts: store(),
        answers: {
          "conversations.recall": () => ({ recalled: true }),
          "conversations.attach": () => ({ attachment: file }),
        },
      },
    );
    await app.press(KEYS.up);
    await settle();
    await written();
    await app.press(KEYS.ctrlC);
    await written();
    expect(await read()).toMatchObject({
      box: { text: "", files: [file] },
    });
  });
});

describe("what the file holds", () => {
  it("has a message and its id before the pause in typing", async () => {
    const { read, store } = await disk();
    const app = await typingApp(quiet, {
      drafts: store(eagerDraftFs, 60_000),
      answers: hung,
    });
    await app.type("sent at once");
    await app.press(KEYS.enter);
    await settle();
    expect((await read())?.waiting).toMatchObject([
      { text: "sent at once", clientId: expect.any(String) },
    ]);
  });

  it("is written once for one state, however often it is asked", async () => {
    const { store } = await disk();
    let writes = 0;
    const drafts = store({
      ...eagerDraftFs,
      writeFile: async (path, text) => {
        writes++;
        await eagerDraftFs.writeFile(path, text);
      },
      replaceNow: (path, text) => {
        writes++;
        eagerDraftFs.replaceNow(path, text);
      },
    });
    const app = await typingApp(quiet, { drafts, answers: hung });
    await app.type("on its way");
    await app.press(KEYS.enter);
    await written();
    const before = writes;
    await settle(30);
    drafts.flush();
    drafts.flush();
    expect(writes).toBe(before);
  });

  it.each(["box", "waiting"] as const)(
    "has the id of an unanswered message that came back into the %s",
    async (where) => {
      const { read, store } = await disk();
      let fail: () => void = () => {};
      const app = await typingApp(quiet, {
        drafts: store(),
        answers: {
          "conversations.send": () =>
            new Promise((_, reject) => {
              fail = () => reject(new WireError("timeout", "lost"));
            }),
        },
      });
      await app.type("did it arrive");
      await app.press(KEYS.enter);
      if (where === "waiting") await app.type("next");
      fail();
      await written();
      const [sent] = app.calls.filter(
        (call) => call.op === "conversations.send",
      );
      const stored = await read();
      const part = where === "box" ? stored?.box : stored?.waiting[0];
      expect(part).toMatchObject({
        text: "did it arrive",
        clientId: sent!.args.clientId,
      });
    },
  );

  it("keeps the messages not yet put back when the conversation has not loaded", async () => {
    const { read, store } = await disk();
    const x = store();
    const first = await typingApp(quiet, { drafts: x, answers: hung });
    await first.type("left over");
    await first.press(KEYS.enter);
    await first.type("box words");
    await quit(first, x);
    const y = store();
    const scripted = scriptedWire(quiet);
    const loaded = scripted.wire.store.getState().targets;
    scripted.wire.store.setState({ targets: { agents: loaded.agents! } });
    const second = await renderApp({
      patch: { wire: scripted.wire },
      state: { tabs: [{ kind: CONVERSATION_VIEW, id: ID }], activeTab: 0 },
      without: ["setup"],
      drafts: y,
      columns: 80,
      rows: 24,
    });
    await settle();
    await second.type("!");
    await quit(second, y);
    expect(await read()).toMatchObject({
      box: { text: "box words!" },
      waiting: [{ text: "left over" }],
    });
  });
});

describe("a draft that is there but cannot be taken over", () => {
  it.each([
    ["en", "Could not take over the draft in"],
    ["zh", "没能接手"],
  ] as const)("is said in the status area (%s)", async (locale, words) => {
    const { store, beside, directory } = await disk();
    const x = store();
    const first = await typingApp(quiet, { drafts: x });
    await first.type("waiting words");
    await written();
    await quit(first, x);
    const [name] = await readdir(directory);
    await writeFile(
      join(directory, `${name!.split(".")[0]}.700001-1-abc.claim`),
      "",
    );
    const second = await typingApp(quiet, {
      drafts: beside(),
      columns: 160,
      config: testConfig({ locale }),
    });
    await written();
    expect(plain(second)).toContain(words);
  });
});
