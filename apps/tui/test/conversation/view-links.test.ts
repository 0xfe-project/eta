import type {
  AgentView,
  ConversationInfo,
  MessageView,
} from "@eta/client-contracts";
import type { LoadedConfig, TuiConfig } from "../../src/config/types";
import type { WireClient, WireState } from "../../src/connection/types";
import {
  resetCapabilitiesCache,
  setCapabilities,
} from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { renderApp } from "../ui-support/app";
import { flush, plain, realDelay } from "../ui-support/render";

vi.hoisted(() => {
  globalThis.process.env.FORCE_COLOR = "3";
});

const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const ID = "c1";
function row(seq: number, patch: Partial<MessageView> = {}): MessageView {
  return {
    id: `m${seq}`,
    conversationId: ID,
    seq,
    kind: "message",
    author: "user",
    agentId: null,
    text: `line ${seq}`,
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

const target = (sections: Record<string, unknown>) => ({
  sections,
  revisions: {},
  version: 1,
});

function sceneWire(rows: MessageView[]): WireClient {
  const last = rows.at(-1)?.seq ?? 0;
  const info = {
    id: ID,
    projectId: "p1",
    kind: "group",
    name: "Notes",
    readSeq: last,
    lastSeq: last,
  } as ConversationInfo;
  const store = createStore<WireState>(() => ({
    status: "open",
    ops: ["conversations.send", "conversations.stop"],
    mounted: [],
    targets: {
      agents: target({ list: [{ id: "a1", name: "Ada" } as AgentView] }),
      conversations: target({
        list: [{ id: ID, name: "Notes", participants: [] } as never],
      }),
      [`conversations.${ID}`]: target({
        info,
        members: [
          { agentId: "a1", sessionId: "s1", lastSeq: 0, status: "idle" },
        ],
        timeline: { messages: rows, hasMore: false, held: [] },
      }),
    },
    missing: {},
    error: undefined,
  }));
  return {
    store,
    can: (op) => store.getState().ops.includes(op),
    call: async () => undefined as never,
    subscribe: () => () => {},
    onEvent: () => () => {},
  };
}

async function show(
  rows: MessageView[],
  options: {
    config?: TuiConfig;
    rows?: number;
    tabs?: number;
    loadConfig?: () => Promise<LoadedConfig>;
    env?: NodeJS.ProcessEnv;
  } = {},
) {
  const tabs = [
    { kind: CONVERSATION_VIEW, id: ID },
    ...(options.tabs === 2 ? [{ kind: "elsewhere", id: "x" }] : []),
  ];
  const r = await renderApp({
    patch: { wire: sceneWire(rows) },
    state: { tabs, activeTab: 0 },
    columns: 60,
    rows: options.rows ?? 30,
    ...(options.config === undefined ? {} : { config: options.config }),
    ...(options.loadConfig === undefined
      ? {}
      : { loadConfig: options.loadConfig }),
    ...(options.env === undefined ? {} : { env: options.env }),
  });
  open.push(r);
  await settle();
  return r;
}

async function settle() {
  await flush();
  await realDelay(50);
  await flush();
}

const URL = "https://example.com/a/rather/long/path";

describe("a link in a reply on the screen", () => {
  it("reaches the terminal as one clickable link with the words beside it kept", async () => {
    setCapabilities({ images: null, trueColor: true, hyperlinks: true });
    const r = await show([
      row(1, {
        author: "agent",
        agentId: "a1",
        text: `before [the docs](${URL}) after`,
      }),
    ]);
    expect(plain(r)).toContain("before the docs after");
    expect(r.lastFrame()).toContain(`\u001B]8;;${URL}`);
    expect(r.lastFrame().split(`\u001B]8;;${URL}`).length - 1).toBe(1);
    resetCapabilitiesCache();
  });
});
