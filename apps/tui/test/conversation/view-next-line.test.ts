import type {
  AgentView,
  ConversationInfo,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import type { DraftStore } from "../../src/config/drafts";
import type { WireClient, WireState } from "../../src/connection/types";
import { afterEach, describe, expect, it } from "vitest";
import { createStore } from "zustand/vanilla";
import { draftFs } from "../../src/config/draft-file";
import { createDraftStore } from "../../src/config/drafts";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { tempDir } from "../support/temp";
import { renderApp } from "../ui-support/app";
import { testConfig } from "../ui-support/config";
import { draftRuns } from "../ui-support/draft-runs";
import { flush, KEYS, plain, realDelay } from "../ui-support/render";

const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
});

const NAMES: Record<string, string> = { a1: "Ada", a2: "Ben" };
const LINE = "Run the tests again";

function row(seq: number, patch: Partial<MessageView> = {}): MessageView {
  return {
    id: `m${seq}`,
    conversationId: "c1",
    seq,
    kind: "message",
    author: "agent",
    agentId: "a1",
    text: `reply ${seq}`,
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: seq,
    updatedAt: seq,
    ...patch,
  };
}

interface Scene {
  members?: string[];
  kind?: ConversationInfo["kind"];
  rows?: MessageView[];
  line?: string | null;
  enabled?: boolean;
  ops?: string[];
}

const target = (sections: Record<string, unknown>) => ({
  sections,
  revisions: {},
  version: 1,
});

function conversation(id: string, scene: Scene) {
  const members = scene.members ?? ["a1", "a2"];
  const sections: Record<string, unknown> = {
    info: {
      id,
      projectId: "p1",
      kind: scene.kind ?? "group",
      name: id,
      stewardId: "a1",
      readSeq: 99,
      lastSeq: 99,
    } as ConversationInfo,
    members: members.map(
      (agentId): MemberView => ({
        agentId,
        sessionId: `s-${agentId}`,
        lastSeq: 0,
        status: "idle",
      }),
    ),
    timeline: {
      messages: scene.rows ?? [row(1)],
      hasMore: false,
      held: [],
    },
  };
  const line = scene.line === undefined ? LINE : scene.line;
  if (line !== null) sections.nextLine = { text: line };
  return target(sections);
}

function sceneWire(scenes: Record<string, Scene>) {
  const [first] = Object.values(scenes);
  const store = createStore<WireState>(() => ({
    status: "open",
    ops: first?.ops ?? [
      "conversations.send",
      "conversations.stop",
      "conversations.consumeNextLine",
    ],
    mounted: [],
    targets: {
      agents: target({
        list: Object.entries(NAMES).map(
          ([id, name]) => ({ id, name }) as AgentView,
        ),
      }),
      conversations: target({
        list: Object.keys(scenes).map(
          (id) => ({ id, name: id, participants: [] }) as never,
        ),
        nextLine: { enabled: first?.enabled !== false },
      }),
      ...Object.fromEntries(
        Object.entries(scenes).map(([id, scene]) => [
          `conversations.${id}`,
          conversation(id, scene),
        ]),
      ),
    },
    missing: {},
    error: undefined,
  }));
  const calls: { op: string; args: Record<string, unknown> }[] = [];
  const wire: WireClient = {
    store,
    can: (op) => store.getState().ops.includes(op),
    call: async (name, action, args) => {
      calls.push({
        op: `${name}.${action}`,
        args: (args ?? {}) as Record<string, unknown>,
      });
      return { message: row(50, { author: "user" }) } as never;
    },
    subscribe: () => () => {},
    onEvent: () => () => {},
  };
  const change = (id: string, sections: Record<string, unknown>) => {
    const name = `conversations.${id}`;
    store.setState((state) => ({
      targets: {
        ...state.targets,
        [name]: target({ ...state.targets[name]!.sections, ...sections }),
      },
    }));
  };
  const rows = (id: string, messages: MessageView[]) =>
    change(id, { timeline: { messages, hasMore: false, held: [] } });
  const sent = () =>
    calls.filter((call) => call.op === "conversations.send").map((c) => c.args);
  return { wire, calls, change, rows, sent };
}

async function settle() {
  await flush();
  await realDelay(50);
  await flush();
}

async function show(
  scene: Scene | Record<string, Scene>,
  options: {
    columns?: number;
    locale?: "en" | "zh";
    drafts?: DraftStore;
  } = {},
) {
  const scenes = "c1" in scene ? scene : { c1: scene as Scene };
  const host = sceneWire(scenes as Record<string, Scene>);
  const r = await renderApp({
    patch: { wire: host.wire },
    state: {
      tabs: Object.keys(scenes).map((id) => ({ kind: CONVERSATION_VIEW, id })),
      activeTab: 0,
    },
    columns: options.columns ?? 80,
    rows: 24,
    config: testConfig({ locale: options.locale ?? "en" }),
    ...(options.drafts === undefined ? {} : { drafts: options.drafts }),
  });
  open.push(r);
  await settle();
  const screen = () => plain(r);
  const press = async (data: string) => {
    await r.press(data);
    await settle();
  };
  return { ...host, r, screen, press };
}

describe("the suggestion in the empty input box", () => {
  it("is written after the recipient, with the key that fills it", async () => {
    const zh = await show({}, { locale: "zh" });
    expect(zh.screen()).toContain(`写给 Ada · ${LINE} · Tab 填入`);
    const en = await show({});
    expect(en.screen()).toContain(`To Ada · ${LINE} · Tab fills it`);
  });

  it("has no recipient where there is one reader", async () => {
    const shown = await show({ members: ["a1"] });
    expect(shown.screen()).toContain(`${LINE} · Tab fills it`);
    expect(shown.screen()).not.toContain("To Ada");
  });

  it("is filled in by Tab without being sent, and then sent like any draft", async () => {
    const shown = await show({});
    await shown.press(KEYS.tab);
    expect(shown.screen()).toContain(LINE);
    expect(shown.screen()).not.toContain("Tab fills it");
    expect(shown.sent()).toEqual([]);
    await shown.press(KEYS.enter);
    expect(shown.sent()).toMatchObject([{ text: LINE }]);
  });

  it("goes when something is typed, and is back when the box is empty again", async () => {
    const shown = await show({});
    await shown.press("x");
    expect(shown.screen()).not.toContain(LINE);
    await shown.press(KEYS.tab);
    expect(shown.screen()).not.toContain(LINE);
    await shown.press(KEYS.backspace);
    expect(shown.screen()).toContain(`${LINE} · Tab fills it`);
  });

  it("goes when something is pasted", async () => {
    const shown = await show({});
    await shown.press(KEYS.paste("pasted words"));
    expect(shown.screen()).toContain("pasted words");
    expect(shown.screen()).not.toContain(LINE);
  });

  it("is one line in the box and keeps its lines when filled", async () => {
    const shown = await show({ line: "first part\nsecond part" });
    expect(shown.screen()).toContain("first part second part · Tab fills it");
    await shown.press(KEYS.tab);
    await shown.press(KEYS.enter);
    expect(shown.sent()).toMatchObject([{ text: "first part\nsecond part" }]);
  });

  it("is cut before the recipient and the key when the screen is narrow", async () => {
    const line = "Please run the whole test suite once more and report back";
    const shown = await show({ line }, { columns: 40, locale: "zh" });
    expect(shown.screen()).toMatch(/写给 Ada · Please run [^\n]*… · Tab 填入/);
    await shown.press(KEYS.tab);
    await shown.press(KEYS.enter);
    expect(shown.sent()).toMatchObject([{ text: line }]);
  });

  it("is not offered beside an attached file", async () => {
    const drafts = createDraftStore(await tempDir("eta-tui-next-"));
    drafts
      .open("c1", () => ({
        box: {
          text: "",
          pastes: new Map(),
          files: [
            { id: "f1", name: "notes.txt", contentType: "text/plain", size: 1 },
          ],
        },
        waiting: [],
      }))
      .changed();
    drafts.flush();
    const shown = await show({}, { drafts });
    expect(shown.screen()).toContain("notes.txt");
    expect(shown.screen()).not.toContain(LINE);
  });

  it("is not a draft until Tab takes it, and is not in the history", async () => {
    const dir = await tempDir("eta-tui-next-");
    const drafts = createDraftStore(dir);
    const shown = await show({}, { drafts });
    await shown.press(KEYS.up);
    expect(shown.screen()).toContain(`${LINE} · Tab fills it`);
    const runs = draftRuns();
    const nextRun = () =>
      createDraftStore(dir, {}, draftFs, runs.next()).open(
        "c1",
        () => undefined,
      ).saved;
    drafts.flush();
    expect(nextRun()).toBe(undefined);
    await shown.press(KEYS.tab);
    drafts.flush();
    expect(nextRun()?.box.text).toBe(LINE);
  });

  it("leaves Tab to the menu while one is open", async () => {
    const shown = await show({});
    await shown.press("/");
    await shown.press(KEYS.tab);
    expect(shown.screen()).not.toContain(LINE);
  });
});

describe("when nothing is suggested", () => {
  it.each([
    ["the host sends none", { line: null }],
    ["the setting is off", { enabled: false }],
  ])("%s", async (_name, scene) => {
    const shown = await show(scene);
    expect(shown.screen()).toContain("To Ada · / commands, @ mention");
    expect(shown.screen()).not.toContain(LINE);
    await shown.press(KEYS.tab);
    expect(shown.screen()).not.toContain(LINE);
  });

  it("a reply is running", async () => {
    const shown = await show({
      rows: [row(1), row(2, { status: "working" })],
    });
    expect(shown.screen()).not.toContain(LINE);
    await shown.press(KEYS.tab);
    expect(shown.screen()).not.toContain(LINE);
    expect(shown.sent()).toEqual([]);
  });

  it("an older reply of another member is still running", async () => {
    const shown = await show({
      rows: [row(1, { agentId: "a2", status: "working" }), row(2)],
    });
    expect(shown.screen()).not.toContain(LINE);
    await shown.press(KEYS.tab);
    expect(shown.screen()).not.toContain(LINE);
  });

  it("someone waits for an answer", async () => {
    const shown = await show({
      rows: [row(1, { agentId: "a2", status: "waiting_for_input" }), row(2)],
    });
    expect(shown.screen()).toContain("answer Ben");
    expect(shown.screen()).not.toContain(LINE);
  });

  it.each(["failed", "stopped"] as const)(
    "the newest reply %s, though the host still holds the older sentence",
    async (status) => {
      const shown = await show({ rows: [row(1), row(2, { status })] });
      expect(shown.screen()).not.toContain(LINE);
    },
  );
});

describe("a sentence from before the newest reply", () => {
  it("goes when a new reply starts and does not come back when it ends", async () => {
    const shown = await show({});
    shown.rows("c1", [row(1), row(2, { status: "working" })]);
    await settle();
    expect(shown.screen()).not.toContain(LINE);
    shown.rows("c1", [row(1), row(2, { revision: 2 })]);
    await settle();
    expect(shown.screen()).not.toContain(LINE);
    shown.change("c1", { nextLine: { text: "Ship it" } });
    await settle();
    expect(shown.screen()).toContain("Ship it · Tab fills it");
  });

  it("goes when a message is sent, and the host is told, so the same words can be offered again", async () => {
    const shown = await show({});
    await shown.press("something else");
    await shown.press(KEYS.enter);
    expect(shown.calls.map((call) => call.op)).toEqual([
      "conversations.consumeNextLine",
      "conversations.send",
    ]);
    expect(shown.screen()).not.toContain(LINE);
    shown.change("c1", { nextLine: null });
    shown.rows("c1", [row(1), row(2)]);
    await settle();
    shown.change("c1", { nextLine: { text: LINE } });
    await settle();
    expect(shown.screen()).toContain(`${LINE} · Tab fills it`);
  });

  it("is not asked of a host without the call", async () => {
    const shown = await show({ ops: ["conversations.send"] });
    await shown.press("hello");
    await shown.press(KEYS.enter);
    expect(shown.calls.map((call) => call.op)).toEqual(["conversations.send"]);
    expect(shown.screen()).not.toContain(LINE);
  });

  it("goes when the host reports none after a reconnect", async () => {
    const shown = await show({});
    shown.change("c1", { nextLine: null });
    await settle();
    expect(shown.screen()).not.toContain(LINE);
    await shown.press(KEYS.tab);
    expect(shown.screen()).not.toContain(LINE);
  });
});

describe("two conversations", () => {
  it("each offer their own sentence across tab switches", async () => {
    const shown = await show({
      c1: { line: "sentence of one" },
      c2: { line: null },
    });
    expect(shown.screen()).toContain("sentence of one");
    await shown.press(KEYS.alt("2"));
    expect(shown.screen()).not.toContain("sentence of one");
    await shown.press(KEYS.tab);
    expect(shown.screen()).not.toContain("sentence of one");
    await shown.press(KEYS.alt("1"));
    expect(shown.screen()).toContain("sentence of one · Tab fills it");
  });
});
