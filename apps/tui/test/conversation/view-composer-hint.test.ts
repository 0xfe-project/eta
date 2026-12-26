import type {
  AgentView,
  ConversationInfo,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import type { WireClient, WireState } from "../../src/connection/types";
import { afterEach, describe, expect, it } from "vitest";
import { createStore } from "zustand/vanilla";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { renderApp } from "../ui-support/app";
import { testConfig } from "../ui-support/config";
import { flush, plain, realDelay } from "../ui-support/render";

const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
});

const ID = "c1";
const NAMES: Record<string, string> = { a1: "Ada", a2: "Ben", a3: "Cora" };

interface Scene {
  members?: string[];
  steward?: string | null;
  kind?: ConversationInfo["kind"];
  waiting?: string[];
}

function waitingRow(agentId: string, seq: number): MessageView {
  return {
    id: `m${seq}`,
    conversationId: ID,
    seq,
    kind: "message",
    author: "agent",
    agentId,
    text: "",
    thinking: "",
    status: "waiting_for_input",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: 0,
    updatedAt: 0,
  };
}

const target = (sections: Record<string, unknown>) => ({
  sections,
  revisions: {},
  version: 1,
});

function sceneWire(scene: Scene): WireClient {
  const members = scene.members ?? ["a1", "a2", "a3"];
  const store = createStore<WireState>(() => ({
    status: "open",
    ops: ["conversations.send"],
    mounted: [],
    targets: {
      agents: target({
        list: Object.entries(NAMES).map(
          ([id, name]) => ({ id, name }) as AgentView,
        ),
      }),
      conversations: target({
        list: [{ id: ID, name: "Notes", participants: [] } as never],
      }),
      [`conversations.${ID}`]: target({
        info: {
          id: ID,
          projectId: "p1",
          kind: scene.kind ?? "group",
          name: "Notes",
          stewardId: scene.steward === undefined ? "a1" : scene.steward,
          readSeq: 9,
          lastSeq: 9,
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
          messages: (scene.waiting ?? []).map((id, at) =>
            waitingRow(id, at + 1),
          ),
          hasMore: false,
          held: [],
        },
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

async function box(
  scene: Scene,
  options: { columns?: number; locale?: "en" | "zh" } = {},
) {
  const r = await renderApp({
    patch: { wire: sceneWire(scene) },
    state: { tabs: [{ kind: CONVERSATION_VIEW, id: ID }], activeTab: 0 },
    columns: options.columns ?? 80,
    rows: 24,
    config: testConfig({ locale: options.locale ?? "zh" }),
  });
  open.push(r);
  await flush();
  await realDelay(50);
  await flush();
  return plain(r);
}

describe("the empty input box in a group", () => {
  it("says who the message will go to", async () => {
    expect(await box({})).toContain("写给 Ada · / 命令，@ 成员或文件");
    expect(await box({}, { locale: "en" })).toContain(
      "To Ada · / commands, @ mention",
    );
  });

  it("says who is waiting and how to answer, without taking the typing for an answer", async () => {
    const shown = await box({ waiting: ["a3"] });
    expect(shown).toContain("写给 Ada · Ctrl+R 回答 Cora");
    expect(await box({ waiting: ["a3"] }, { locale: "en" })).toContain(
      "To Ada · Ctrl+R answer Cora",
    );
  });

  it("names everyone who waits", async () => {
    expect(await box({ waiting: ["a2", "a3"] })).toContain("回答 Ben、Cora");
  });

  it("drops the command hints first when they do not fit", async () => {
    const shown = await box({ waiting: ["a3"] }, { columns: 40 });
    expect(shown).toContain("写给 Ada · Ctrl+R 回答 Cora");
    expect(shown).not.toContain("命令");
  });

  it("says to name someone when a message naming nobody wakes nobody", async () => {
    expect(await box({ steward: null })).toContain("用 @ 指定写给谁");
  });

  it("goes to the only member of a group without a steward", async () => {
    expect(await box({ members: ["a2"], steward: null })).toContain(
      "写消息；/ 用命令，@ 提及成员或文件",
    );
  });

  it("stays as it was in a conversation with one reader", async () => {
    expect(await box({ kind: "captain", members: ["a1"] })).toContain(
      "写消息；/ 用命令，@ 提及成员或文件",
    );
    expect(
      await box({ members: ["a3"], steward: "a3", waiting: ["a3"] }),
    ).toContain("写消息 · Ctrl+R 回答 Cora");
  });
});
