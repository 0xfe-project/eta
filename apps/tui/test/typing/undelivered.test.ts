import type { AttachmentView } from "@eta/client-contracts";
import type { DraftRuns } from "../ui-support/draft-runs";
import { cp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { draftFs } from "../../src/config/draft-file";
import { createDraftStore } from "../../src/config/drafts";
import { WireError } from "../../src/connection/wire";
import { queueFirstMessage } from "../../src/ext/conversation/composer/first-message";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { ID, row, rows, scriptedWire } from "../conversation/pane";
import { tempDir } from "../support/temp";
import { renderApp } from "../ui-support/app";
import { draftRuns } from "../ui-support/draft-runs";
import { eagerDraftFs } from "../ui-support/eager-draft-fs";
import { KEYS, plain } from "../ui-support/render";
import { callsOf, inputBox, quiet, settle, typingApp } from "./world";

const file: AttachmentView = {
  id: "0c2c1f5e-0000-4000-8000-000000000002",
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
  const directory = join(await tempDir("eta-undelivered-"), "tui-drafts");
  const runs = draftRuns();
  const opened = (at: string) =>
    createDraftStore(at, { idleMs: 20 }, eagerDraftFs, runs.next());
  return {
    store: () => opened(directory),
    ifItDiedNow: async () => opened(await copyOf(directory)),
  };
}

async function copyOf(directory: string) {
  const copy = await tempDir("eta-undelivered-read-");
  await cp(directory, copy, { recursive: true }).catch(() => undefined);
  return copy;
}

const written = () => settle(150);

function held() {
  let fail: (error: unknown) => void = () => {};
  return {
    answer: () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
    fail: (error: unknown) => fail(error),
  };
}

const lost = () => new WireError("disconnected", "connection lost");

async function quit(r: Awaited<ReturnType<typeof typingApp>>) {
  r.controller.setPhase({ name: "stopped" });
  r.status("reconnecting");
  await written();
}

describe("a message that did not go out", () => {
  it("is in the draft once after Enter on a lost connection, and gone once sent", async () => {
    const { store, ifItDiedNow } = await disk();
    const r = await typingApp(quiet, { drafts: store() });
    r.status("reconnecting");
    await r.type("deploy it");
    await r.press(KEYS.enter);
    await r.press(KEYS.enter);
    await written();
    expect(inputBox(r)).toBe("deploy it");
    const after = await typingApp(quiet, { drafts: await ifItDiedNow() });
    expect(inputBox(after)).toBe("deploy it");
    r.status("open");
    await settle();
    await r.press(KEYS.enter);
    await written();
    expect(callsOf(r.calls, "conversations.send")).toHaveLength(1);
    expect(inputBox(await typingApp(quiet, { drafts: store() }))).toContain(
      "Write a message",
    );
  });

  it("survives the program ending with other words in the box", async () => {
    const { store } = await disk();
    const send = held();
    const r = await typingApp(quiet, {
      drafts: store(),
      answers: { "conversations.send": send.answer },
    });
    await r.type("the long message");
    await r.press(KEYS.enter);
    await r.type("bee");
    r.controller.setPhase({ name: "stopped" });
    r.status("reconnecting");
    send.fail(lost());
    await written();
    const next = await typingApp(quiet, { drafts: store() });
    expect(inputBox(next)).toBe("the long message\nbee");
  });

  it("is not brought back beside the new words when it had arrived after all", async () => {
    const { store } = await disk();
    const r = await typingApp(quiet, {
      drafts: store(),
      answers: { "conversations.send": () => new Promise(() => {}) },
    });
    await r.type("it did get through");
    await r.press(KEYS.enter);
    await r.type("bee");
    await written();
    const id = callsOf(r.calls, "conversations.send")[0]!.clientId as string;
    const next = await typingApp(
      { messages: [row(1, { id, text: "it did get through" })] },
      { drafts: store() },
    );
    await written();
    expect(inputBox(next)).toBe("bee");
    expect(plain(next)).toContain("Already delivered");
  });

  it("keeps a recalled file through an edit and quitting", async () => {
    const { store } = await disk();
    const send = held();
    const answers = {
      "conversations.recall": () => ({ recalled: true }),
      "conversations.attach": () => ({ attachment: file }),
      "conversations.send": send.answer,
    };
    const queued = row(5, {
      text: "see the log",
      data: { attachments: [file] },
    });
    const r = await typingApp(
      { messages: rows(1, 1), held: [queued], ops: OPS },
      { drafts: store(), answers },
    );
    await r.press(KEYS.up);
    await settle();
    r.push(rows(1, 1), []);
    await settle();
    await r.press(KEYS.enter);
    await r.type("bee");
    send.fail(new Error("host refused"));
    await settle();
    await r.press(KEYS.ctrlC);
    for (let i = 0; i < 3 && !inputBox(r).includes("see the log"); i++) {
      await r.press(KEYS.up);
      await settle();
    }
    await r.type(" please");
    await settle();
    expect(plain(r)).toContain("notes.txt");
    const edited = inputBox(r);
    expect(edited).toContain("please");
    await quit(r);
    expect(callsOf(r.calls, "conversations.unattach")).toEqual([]);
    const next = await typingApp(
      { messages: rows(1, 1), ops: OPS },
      { drafts: store(), answers },
    );
    await settle();
    expect(inputBox(next)).toBe(edited);
    expect(plain(next)).toContain("notes.txt");
  });

  it("keeps the file of a message that fails while Up is showing its words", async () => {
    const { store } = await disk();
    const send = held();
    const answers = {
      "conversations.recall": () => ({ recalled: true }),
      "conversations.attach": () => ({ attachment: file }),
      "conversations.send": send.answer,
    };
    const queued = row(5, {
      text: "see the log",
      data: { attachments: [file] },
    });
    const r = await typingApp(
      { messages: rows(1, 1), held: [queued], ops: OPS },
      { drafts: store(), answers },
    );
    await r.press(KEYS.up);
    await settle();
    r.push(rows(1, 1), []);
    await settle();
    await r.press(KEYS.enter);
    await r.press(KEYS.up);
    send.fail(new Error("host refused"));
    await settle();
    expect(plain(r)).toContain("notes.txt");
    await r.press(KEYS.enter);
    await settle();
    expect(callsOf(r.calls, "conversations.send").at(-1)).toMatchObject({
      text: "see the log",
      attachments: [file.id],
    });
  });

  it("keeps a first message refused on arrival, with what was typed after it", async () => {
    const skills = ["conversations.send", "conversations.skills"];
    const scripted = scriptedWire(
      { messages: [], ops: skills },
      { "conversations.skills": () => new Promise(() => {}) },
    );
    const loaded = scripted.wire.store.getState().targets;
    scripted.wire.store.setState({ targets: { agents: loaded.agents! } });
    queueFirstMessage(scripted.wire, ID, {
      text: "//deep-review the parser",
      pastes: new Map(),
      files: [],
    });
    const r = await renderApp({
      patch: { wire: scripted.wire },
      state: { tabs: [{ kind: CONVERSATION_VIEW, id: ID }], activeTab: 0 },
      without: ["setup"],
      columns: 80,
      rows: 24,
    });
    await settle();
    await r.type(" also the tests");
    scripted.wire.store.setState({ targets: loaded });
    await settle(150);
    expect(inputBox(r)).toBe("//deep-review the parser also the tests");
    r.unmount();
  });
});

describe("what goes into the draft file", () => {
  const read = async (directory: string, runs: DraftRuns) => {
    const copy = await copyOf(directory);
    return createDraftStore(copy, {}, draftFs, runs.next()).open(
      ID,
      () => undefined,
    ).saved;
  };

  async function at() {
    const directory = join(await tempDir("eta-undelivered-"), "tui-drafts");
    const runs = draftRuns();
    return {
      store: () =>
        createDraftStore(directory, { idleMs: 20 }, eagerDraftFs, runs.next()),
      slow: () =>
        createDraftStore(
          directory,
          { idleMs: 60_000, mostMs: 60_000 },
          eagerDraftFs,
          runs.next(),
        ),
      saved: () => read(directory, runs),
    };
  }

  const recalled = {
    messages: rows(1, 1),
    held: [row(5, { text: "see the log", data: { attachments: [file] } })],
    ops: OPS,
  };
  const answers = {
    "conversations.recall": () => ({ recalled: true }),
    "conversations.attach": () => ({ attachment: file }),
  };

  it("holds words typed while a message is on its way, beside that message", async () => {
    const { store } = await at();
    const r = await typingApp(quiet, {
      drafts: store(),
      answers: { "conversations.send": () => new Promise(() => {}) },
    });
    await r.type("first");
    await r.press(KEYS.enter);
    await r.type("second");
    await written();
    expect(inputBox(await typingApp(quiet, { drafts: store() }))).toBe(
      "first\nsecond",
    );
  });

  it("holds every message still on its way, not only the first", async () => {
    const { store, saved } = await at();
    const r = await typingApp(quiet, {
      drafts: store(),
      answers: { "conversations.send": () => new Promise(() => {}) },
    });
    for (const words of ["one", "two"]) {
      await r.type(words);
      await r.press(KEYS.enter);
    }
    await written();
    expect((await saved())?.waiting.map((part) => part.text)).toEqual([
      "one",
      "two",
    ]);
  });

  it("is deleted once the host answers, however long that takes", async () => {
    const { store, saved } = await at();
    let answer: () => void = () => {};
    const r = await typingApp(quiet, {
      drafts: store(),
      answers: {
        "conversations.send": () =>
          new Promise((resolve) => {
            answer = () => resolve({ message: { seq: 9 }, nobody: false });
          }),
      },
    });
    await r.type("slow to arrive");
    await r.press(KEYS.enter);
    await written();
    expect((await saved())?.waiting).toHaveLength(1);
    answer();
    await written();
    expect(await saved()).toBeUndefined();
  });

  it("keeps a file taken back just before quitting, and does not withdraw it", async () => {
    const { saved, slow } = await at();
    const r = await typingApp(recalled, { drafts: slow(), answers });
    await r.press(KEYS.up);
    await settle(30);
    r.controller.setPhase({ name: "stopped" });
    await settle();
    expect(callsOf(r.calls, "conversations.unattach")).toEqual([]);
    expect((await saved())?.box.files).toEqual([file]);
  });

  it("leaves out a file still going up", async () => {
    const { store, saved } = await at();
    const directory = await tempDir("eta-undelivered-file-");
    await writeFile(join(directory, "going.txt"), "x");
    const r = await typingApp(
      { messages: [], ops: OPS },
      {
        drafts: store(),
        answers: { "conversations.attach": () => new Promise(() => {}) },
      },
    );
    await r.type("with ");
    await r.press(KEYS.paste(join(directory, "going.txt")));
    await settle();
    await r.press(KEYS.alt("a"));
    await written();
    expect(plain(r)).toContain("going.txt (");
    expect((await saved())?.box.files).toEqual([]);
  });

  it("keeps a file shown under Up with its own message, not with the box", async () => {
    const { store, saved } = await at();
    const send = held();
    const r = await typingApp(recalled, {
      drafts: store(),
      answers: { ...answers, "conversations.send": send.answer },
    });
    await r.press(KEYS.up);
    await settle();
    r.push(rows(1, 1), []);
    await settle();
    await r.press(KEYS.enter);
    await r.type("bee");
    send.fail(new Error("host refused"));
    await settle();
    await r.press(KEYS.ctrlC);
    for (let i = 0; i < 3 && !inputBox(r).includes("see the log"); i++) {
      await r.press(KEYS.up);
      await settle();
    }
    await written();
    expect((await saved())?.box.files).toEqual([]);
    expect((await saved())?.waiting).toMatchObject([
      { text: "see the log", files: [file] },
    ]);
  });

  it("says when it cannot be written", async () => {
    const directory = join(await tempDir("eta-undelivered-"), "tui-drafts");
    await writeFile(directory, "a file where the directory goes");
    const r = await typingApp(quiet, {
      drafts: createDraftStore(directory, { idleMs: 20 }, eagerDraftFs),
      columns: 160,
    });
    await r.type("x");
    await written();
    expect(plain(r)).toContain("Could not save the draft");
  });
});

describe("a command on a lost connection", () => {
  it("leaves the line in the box and says it was not done", async () => {
    const { store } = await disk();
    const r = await typingApp(quiet, { drafts: store() });
    r.status("reconnecting");
    await r.type("/queue check the parser");
    await r.press(KEYS.enter);
    await written();
    expect(inputBox(r)).toBe("/queue check the parser");
    expect(plain(r)).toContain("/queue was not done");
    expect(inputBox(await typingApp(quiet, { drafts: store() }))).toBe(
      "/queue check the parser",
    );
  });

  it("says it is not known when the line went out and no answer came", async () => {
    const r = await typingApp(quiet, {
      answers: {
        "conversations.send": () => {
          throw lost();
        },
      },
    });
    await r.type("/queue check the parser");
    await r.press(KEYS.enter);
    await settle();
    expect(plain(r)).not.toContain("was not done");
    expect(plain(r)).toContain("may or may not have been done");
  });
});

describe("words typed on the home screen", () => {
  it("move to the new home screen with another connection, Up included", async () => {
    const r = await typingApp(quiet, {
      state: { tabs: [], activeTab: undefined },
    });
    await r.type("cleared before");
    await r.press(KEYS.escape);
    await r.type("write the release notes");
    const second = scriptedWire(quiet);
    r.controller.patch({ wire: undefined });
    r.controller.patch({ wire: second.wire });
    await settle();
    expect(inputBox(r)).toBe("write the release notes");
    await r.press(KEYS.ctrlC);
    await settle(700);
    await r.press(KEYS.up);
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("cleared before");
  });
});
