import type { WireClient } from "../../src/connection/types";
import type { Conversation } from "../conversation/pane";
import type { AppOptions } from "../ui-support/app";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { draftFs } from "../../src/config/draft-file";
import { createDraftStore } from "../../src/config/drafts";
import { queueFirstMessage } from "../../src/ext/conversation/composer/first-message";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { ID, rows, scriptedWire } from "../conversation/pane";
import { tempDir, until } from "../support/temp";
import { renderApp } from "../ui-support/app";
import { draftRuns } from "../ui-support/draft-runs";
import { KEYS, plain } from "../ui-support/render";
import { callsOf, inputBox, settle, typingApp } from "./world";

const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const app of open.splice(0)) app.unmount();
});

const paste = (text: string) => `\u001B[200~${text}\u001B[201~`;
const NOT_ARRIVED = "did not arrive";

async function unloaded(
  options: AppOptions = {},
  conversation: Conversation = { messages: rows(1, 2) },
  before: (wire: WireClient) => void = () => {},
) {
  const scripted = scriptedWire(conversation);
  before(scripted.wire);
  const key = `conversations.${ID}`;
  const target =
    scripted.wire.store.getState().targets[
      key as keyof ReturnType<typeof scripted.wire.store.getState>["targets"]
    ];
  const without = () => {
    const targets = { ...scripted.wire.store.getState().targets };
    delete (targets as Record<string, unknown>)[key];
    return targets;
  };
  scripted.wire.store.setState({ targets: without() });
  const r = await renderApp({
    patch: { wire: scripted.wire },
    state: { tabs: [{ kind: CONVERSATION_VIEW, id: ID }], activeTab: 0 },
    without: ["setup"],
    columns: 80,
    rows: 24,
    ...options,
  });
  open.push(r);
  await settle();
  const deliver = async () => {
    scripted.wire.store.setState((state) => ({
      targets: { ...state.targets, [key]: target },
    }));
    await settle(700);
  };
  const gone = async () => {
    scripted.wire.store.setState({ missing: { [key]: true } });
    await settle();
  };
  const sent = () => callsOf(scripted.calls, "conversations.send");
  return { ...r, ...scripted, deliver, gone, sent };
}

describe("typing while the conversation is still loading", () => {
  it("draws the input and takes what is typed and pasted", async () => {
    const r = await unloaded();
    await settle(200);
    expect(plain(r)).toContain("Loading…");
    await r.type("hello ");
    await r.press(paste("world"));
    await settle();
    expect(inputBox(r)).toBe("hello world");
    expect(plain(r)).not.toContain(NOT_ARRIVED);
  });

  it("keeps the text on Enter and sends only on an Enter after loading", async () => {
    const r = await unloaded();
    await r.type("ship it");
    await r.press(KEYS.enter);
    await settle();
    expect(r.sent()).toEqual([]);
    expect(inputBox(r)).toBe("ship it");
    expect(plain(r)).toContain("Still loading");
    await r.deliver();
    expect(r.sent()).toEqual([]);
    expect(inputBox(r)).toBe("ship it");
    expect(plain(r)).not.toContain("Still loading");
    await r.press(KEYS.enter);
    await settle();
    expect(r.sent().map((call) => call.text)).toEqual(["ship it"]);
  });

  it("sends the first message as written and keeps what was typed while loading", async () => {
    const r = await unloaded({}, { messages: [] }, (wire) =>
      queueFirstMessage(wire, ID, {
        text: "first words",
        pastes: new Map(),
        files: [],
      }),
    );
    await r.type(" and more");
    await r.deliver();
    expect(r.sent().map((call) => call.text)).toEqual(["first words"]);
    expect(inputBox(r)).toBe("and more");
  });

  it("asks the host for nothing but what reading takes, whatever is pressed", async () => {
    const r = await unloaded();
    for (const key of ["y", KEYS.enter, "\t", KEYS.escape, KEYS.enter])
      await r.press(key);
    await r.type("/stop");
    await r.press(KEYS.enter);
    await settle();
    expect(r.calls.filter((c) => c.op !== "conversations.read")).toEqual([]);
  });

  it("puts what is typed after the draft on disk, losing neither", async () => {
    const directory = join(await tempDir("eta-loading-"), "tui-drafts");
    const runs = draftRuns();
    const store = () =>
      createDraftStore(directory, { idleMs: 20 }, draftFs, runs.next());
    const onDisk = (text: string) =>
      until(
        async () => {
          for (const name of await readdir(directory).catch(() => []))
            if (name.endsWith(".json")) {
              const stored = await readFile(join(directory, name), "utf8");
              if (stored.includes(text)) return true;
            }
          return false;
        },
        20_000,
        `"${text}" to be on disk`,
      );
    const first = await typingApp({ messages: [] }, { drafts: store() });
    await first.type("from before. ");
    await onDisk("from before. ");
    const r = await unloaded({ drafts: store() });
    await r.type("and now");
    await r.deliver();
    expect(inputBox(r)).toBe("from before. and now");
    await onDisk("from before. and now");
    const next = await typingApp({ messages: [] }, { drafts: store() });
    expect(inputBox(next)).toBe("from before. and now");
  });

  it("takes the input away once the host says the conversation is not there", async () => {
    const r = await unloaded();
    await r.gone();
    expect(plain(r)).toContain("This conversation was not found");
    expect(inputBox(r)).toBe("");
  });

  it("offers no input on a host that cannot take a message", async () => {
    const r = await unloaded({}, { messages: [], ops: [] });
    expect(inputBox(r)).toBe("");
  });
});
