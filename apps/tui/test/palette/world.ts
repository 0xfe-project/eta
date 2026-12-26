import type {
  ConversationSummary,
  MessageView,
  SearchHit,
} from "@eta/client-contracts";
import type { RenderedApp } from "../ui-support/app";
import { expect } from "vitest";
import { until } from "../support/temp";
import { renderApp } from "../ui-support/app";
import { fakeWire } from "../ui-support/fake-wire";
import { waitingForFrames } from "../ui-support/frame";
import { flush, plain } from "../ui-support/render";

export const CTRL_P = "\u0010";

export const summary = (
  id: string,
  name: string,
  more: Partial<ConversationSummary> = {},
): ConversationSummary => ({
  id,
  projectId: "p",
  kind: "group",
  name,
  archived: false,
  stewardId: null,
  participants: [],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: 1,
  updatedAt: 1,
  ...more,
});

export const userRow = (seq: number, text: string): MessageView => ({
  id: `m${seq}`,
  conversationId: "c1",
  seq,
  kind: "message",
  author: "user",
  agentId: null,
  text,
  status: "done",
  data: {},
  thinking: "",
  revision: 0,
  mentions: [],
  rootMessageId: null,
  replyToId: null,
  createdAt: seq,
  updatedAt: seq,
});

export const hit = (
  seq: number,
  text: string,
  match: string,
  more: Partial<SearchHit> = {},
): SearchHit => {
  const at = text.indexOf(match);
  return {
    conversationId: "c1",
    messageId: `m${seq}`,
    seq,
    author: "user",
    createdAt: seq,
    archived: false,
    snippet: {
      text,
      before: false,
      after: false,
      match: [at, at + match.length],
    },
    ...more,
  };
};

export const section = (sections: Record<string, unknown>) => ({
  sections,
  revisions: {},
  version: 1,
});

export interface Asked {
  op: string;
  args: Record<string, unknown>;
}

export async function paletteWorld(
  options: {
    conversations?: ConversationSummary[];
    rows?: MessageView[];
    loaded?: number;
    answer?: (op: string, args: Record<string, unknown>) => unknown;
    size?: { columns: number; rows: number };
    tabs?: string[];
    recent?: string[];
  } = {},
) {
  const conversations = options.conversations ?? [
    summary("c1", "Release room", { updatedAt: 3 }),
    summary("c2", "产品发布会", { updatedAt: 2 }),
    summary("c3", "Old notes", { archived: true }),
  ];
  const all = options.rows ?? [userRow(1, "hello there")];
  const shown = all.slice(-(options.loaded ?? all.length));
  const wire = fakeWire({
    ops: ["conversations.send", "conversations.search"],
    targets: {
      agents: section({ list: [{ id: "a1", name: "Ada" }] }),
      conversations: section({ list: conversations }),
      "conversations.c1": section({
        info: conversations[0],
        members: [],
        timeline: {
          messages: shown,
          held: [],
          hasMore: shown.length < all.length,
        },
      }),
    },
  });
  const asked: Asked[] = [];
  wire.call = async (target, action, args) => {
    const op = `${target}.${action}`;
    const given = (args ?? {}) as Record<string, unknown>;
    asked.push({ op, args: given });
    const answered = await options.answer?.(op, given);
    if (answered !== undefined) return answered as never;
    if (op === "conversations.search") return { hits: [] } as never;
    if (op === "conversations.history") {
      const older = all.filter((row) => row.seq < Number(given.beforeSeq));
      const page = older.slice(-Number(given.limit));
      return {
        conversationId: "c1",
        messages: page,
        hasMore: page.length < older.length,
        hasNewer: true,
      } as never;
    }
    return undefined as never;
  };
  const tabs = (options.tabs ?? []).map((id) => ({ kind: "conversation", id }));
  const r = waitingForFrames(
    await renderApp({
      patch: { wire },
      ops: [],
      state: {
        tabs,
        activeTab: tabs.length > 0 ? 0 : undefined,
        ...(options.recent === undefined
          ? {}
          : {
              recent: options.recent.map((id) => ({
                kind: "conversation",
                id,
              })),
            }),
      },
      columns: options.size?.columns ?? 80,
      rows: options.size?.rows ?? 24,
    }),
  );
  return { wire, asked, r };
}

export async function shows(r: RenderedApp, text: string): Promise<void> {
  await until(
    async () => {
      await flush();
      return plain(r).includes(text);
    },
    5_000,
    `the screen to show ${text}`,
  ).catch(() => expect(plain(r)).toContain(text));
  await flush();
}
