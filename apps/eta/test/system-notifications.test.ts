/**
 * System notifications: what is waiting for the user, said once for outside the app.
 *
 * The rule is the host's, so every client raises the same banner: a conversation's questions are
 * one notification with a count, and it keeps its id while that burst of questions waits.
 */
import type {
  InteractionView,
  MessageView,
  NotificationView,
} from "@eta/client-contracts";
import type { ConversationStore } from "../src/conversations/store";
import type { Timeline } from "../src/conversations/timeline";
import { describe, expect, it } from "vitest";
import {
  CaptainNotifications,
  excerptOf,
  notificationsOf,
} from "../src/notifications/notifications";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

/** A question as the inbox keeps it. */
function question(
  id: string,
  overrides: Partial<InteractionView> = {},
): InteractionView {
  return {
    id,
    sessionId: "session-1",
    questionId: `q-${id}`,
    agentId: "agent-1",
    conversationId: "group-1",
    replyId: null,
    prompt: "Which colour?",
    options: [],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

/** A model that asks the user which colour, then repeats what it was told. */
const colours = () =>
  scriptedModels((request) =>
    request.lastRole === "toolResult"
      ? say(`Chose: ${request.last}`)
      : call(
          "ask_user",
          {
            question: "Which colour?",
            options: [{ title: "red" }, { title: "blue" }],
          },
          "q-1",
        ),
  );

const notifications = (
  w: Awaited<ReturnType<typeof world>>,
): NotificationView[] =>
  w.client.section<NotificationView[]>("notifications", "pending") ?? [];

describe("what a notification says", () => {
  it("is the first line of the question, and no longer than a banner holds", () => {
    expect(excerptOf("Which colour?\nred or blue")).toBe("Which colour?");
    expect(excerptOf("\n\n  Which colour?  ")).toBe("Which colour?");
    expect(excerptOf("")).toBe("");
    expect(excerptOf("x".repeat(200))).toHaveLength(123);
  });

  it("holds one conversation's questions as one notification, with the count", () => {
    const notifications = notificationsOf([
      question("b", { createdAt: 2_000 }),
      question("a", { createdAt: 1_000 }),
    ]);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      kind: "waiting",
      // The oldest question leads: its id is the burst's, and its prompt the preview.
      id: "a",
      conversationId: "group-1",
      agentId: "agent-1",
      count: 2,
      excerpt: "Which colour?",
      askedAt: 1_000,
    });
  });

  it("keeps one notification per conversation, so a group is not a queue of banners", () => {
    const notifications = notificationsOf([
      question("a", { conversationId: "group-1" }),
      question("b", { conversationId: "group-2" }),
    ]);
    expect(notifications.map((notice) => notice.conversationId)).toEqual([
      "group-1",
      "group-2",
    ]);
    expect(notifications.every((notice) => notice.count === 1)).toBe(true);
  });

  it("keeps the id while the same questions wait, and gives a new burst a new one", () => {
    const first = notificationsOf([question("a")]);
    expect(notificationsOf([question("a")])[0]!.id).toBe(first[0]!.id);
    // The oldest question was answered; what is left is a new burst.
    expect(notificationsOf([question("b")])[0]!.id).toBe("b");
  });

  it("says nothing when nothing waits", () => {
    expect(notificationsOf([])).toEqual([]);
  });
});

describe("captain message notifications", () => {
  it("baselines history, observes completed replies, filters hidden rows and bounds bursts", () => {
    const rows: MessageView[] = [];
    const conversation = { id: "c", lastSeq: 0 };
    const conversations = {
      list: () => [conversation],
      get: () => conversation,
    } as unknown as ConversationStore;
    const timeline = {
      page: (_id: string, beforeSeq: number | undefined, limit: number) => {
        const visible = rows.filter(
          (row) =>
            row.data.held == null &&
            (beforeSeq === undefined || row.seq < beforeSeq),
        );
        return {
          messages: visible.slice(-limit),
          hasMore: visible.length > limit,
          held: rows.filter((row) => row.data.held != null),
        };
      },
      get: (id: string) => rows.find((r) => r.id === id),
    } as unknown as Timeline;
    const add = (overrides: Partial<MessageView> = {}) => {
      const seq = ++conversation.lastSeq;
      const row: MessageView = {
        id: `m${seq}`,
        conversationId: "c",
        seq,
        kind: "message",
        author: "agent",
        agentId: "captain",
        text: "Hello\nmore",
        thinking: "",
        status: "done",
        revision: 1,
        mentions: [],
        rootMessageId: null,
        replyToId: null,
        data: {},
        createdAt: seq,
        updatedAt: seq,
        ...overrides,
      };
      rows.push(row);
      return row;
    };
    add();
    const tracker = new CaptainNotifications(
      conversations,
      timeline,
      () => "captain",
    );
    expect(tracker.changed(["c"])).toBe(false);
    expect(tracker.current()).toEqual([]);
    const reply = add({ status: "working", text: "" });
    tracker.changed(["c"]);
    reply.status = "done";
    reply.text = "Finished\nmore";
    expect(tracker.changed(["c"])).toBe(true);
    expect(tracker.current()).toMatchObject([
      { kind: "captain", id: reply.id, excerpt: "Finished", count: 1 },
    ]);
    expect(tracker.changed(["c"])).toBe(false);
    const hidden = add({
      author: "system",
      agentId: null,
      data: { captainOutcome: {} },
    });
    add({ replyToId: hidden.id });
    add({ data: { held: true } });
    add({ data: { internal: true } });
    add({ kind: "system" });
    add({ author: "user" });
    add({ status: "working", text: "" });
    expect(tracker.changed(["c"])).toBe(false);
    expect(tracker.current()[0]!.id).toBe(reply.id);
    for (let i = 0; i < 150; i++) add();
    expect(tracker.changed(["c"])).toBe(true);
    expect(tracker.current()).toHaveLength(1);
    expect(tracker.current()[0]!.id).toBe(rows.at(-1)!.id);
  });

  it("finds Captain rows that fell behind the newest page", () => {
    const rows: MessageView[] = [];
    const conversation = { id: "c", lastSeq: 0 };
    const conversations = {
      list: () => [conversation],
      get: () => conversation,
    } as unknown as ConversationStore;
    const timeline = {
      page: (_id: string, beforeSeq: number | undefined, limit: number) => {
        const visible = rows.filter(
          (row) =>
            row.data.held == null &&
            (beforeSeq === undefined || row.seq < beforeSeq),
        );
        return {
          messages: visible.slice(-limit),
          hasMore: visible.length > limit,
          held: rows.filter((row) => row.data.held != null),
        };
      },
      get: (id: string) => rows.find((row) => row.id === id),
    } as unknown as Timeline;
    const add = (overrides: Partial<MessageView> = {}) => {
      const seq = ++conversation.lastSeq;
      const row: MessageView = {
        id: `m${seq}`,
        conversationId: "c",
        seq,
        kind: "message",
        author: "user",
        agentId: null,
        text: "ordinary",
        thinking: "",
        status: "done",
        revision: 1,
        mentions: [],
        rootMessageId: null,
        replyToId: null,
        data: {},
        createdAt: seq,
        updatedAt: seq,
        ...overrides,
      };
      rows.push(row);
      return row;
    };
    const tracker = new CaptainNotifications(
      conversations,
      timeline,
      () => "captain",
    );
    const oldReply = add({
      author: "captain",
      agentId: "captain",
      text: "Old reply",
    });
    for (let i = 0; i < 150; i++) add();
    expect(tracker.changed(["c"])).toBe(true);
    expect(tracker.current()[0]?.id).toBe(oldReply.id);

    const pending = add({
      author: "captain",
      agentId: "captain",
      status: "working",
      text: "",
    });
    for (let i = 0; i < 150; i++) add();
    expect(tracker.changed(["c"])).toBe(false);
    pending.status = "done";
    pending.text = "Late reply";
    expect(tracker.changed(["c"])).toBe(true);
    expect(tracker.current()[0]).toMatchObject({
      id: pending.id,
      excerpt: "Late reply",
    });

    const stopping = add({
      author: "captain",
      agentId: "captain",
      status: "working",
      text: "",
    });
    expect(tracker.changed(["c"])).toBe(false);
    stopping.status = "stopping";
    for (let i = 0; i < 150; i++) add();
    expect(tracker.changed(["c"])).toBe(false);
    stopping.status = "done";
    stopping.text = "Stopped in time";
    expect(tracker.changed(["c"])).toBe(true);
    expect(tracker.current()[0]).toMatchObject({
      id: stopping.id,
      excerpt: "Stopped in time",
    });
  });

  it("keeps a stable burst for each conversation and starts a new one for a new root", () => {
    const first = { id: "c1", lastSeq: 0 };
    const second = { id: "c2", lastSeq: 0 };
    const rows: MessageView[] = [];
    const conversations = {
      list: () => [first, second],
      get: (id: string) => [first, second].find((c) => c.id === id),
    } as unknown as ConversationStore;
    const timeline = {
      page: (id: string, beforeSeq: number | undefined, limit: number) => {
        const visible = rows.filter(
          (row) =>
            row.conversationId === id &&
            row.data.held == null &&
            (beforeSeq === undefined || row.seq < beforeSeq),
        );
        return {
          messages: visible.slice(-limit),
          hasMore: visible.length > limit,
          held: rows.filter(
            (row) => row.conversationId === id && row.data.held != null,
          ),
        };
      },
      get: (id: string) => rows.find((row) => row.id === id),
    } as unknown as Timeline;
    const tracker = new CaptainNotifications(
      conversations,
      timeline,
      () => "captain",
    );
    const add = (
      conversation: typeof first,
      id: string,
      rootMessageId: string,
    ) => {
      rows.push({
        id,
        conversationId: conversation.id,
        seq: ++conversation.lastSeq,
        kind: "message",
        author: "captain",
        agentId: "captain",
        text: id,
        thinking: "",
        status: "done",
        revision: 1,
        mentions: [],
        rootMessageId,
        replyToId: null,
        data: {},
        createdAt: conversation.lastSeq,
        updatedAt: conversation.lastSeq,
      });
      tracker.changed([conversation.id]);
    };
    add(first, "a", "root-a");
    add(second, "b", "root-b");
    expect(tracker.current().map((n) => n.id)).toEqual(["a", "b"]);
    add(first, "a2", "root-a");
    expect(
      tracker.current().find((n) => n.conversationId === "c1"),
    ).toMatchObject({ id: "a", count: 2, excerpt: "a2" });
    add(first, "a3", "root-new");
    expect(
      tracker.current().find((n) => n.conversationId === "c1"),
    ).toMatchObject({ id: "a3", count: 1 });
    expect(tracker.current().find((n) => n.conversationId === "c2")?.id).toBe(
      "b",
    );
  });

  it("publishes a newly completed Captain reply on the notifications target", async () => {
    const { models } = scriptedModels(() => say("Captain is ready."));
    const w = await world({ captain: true, models, tasks: { runs: false } });
    const { conversationId } = (await w.client.call(
      "captain",
      "direct",
      {},
    )) as { conversationId: string };
    await w.watch(conversationId);
    w.client.subscribe("notifications");
    await until(
      () => w.client.section("notifications", "pending") !== undefined,
    );
    expect(notifications(w)).toEqual([]);
    const captainNotifications = () =>
      w.client.section<NotificationView[]>("notifications", "captain") ?? [];
    const sent = await w.send(conversationId, "Hello");
    await w.settled(conversationId, sent.replies[0]!.id);
    await until(() => captainNotifications().length > 0);
    expect(captainNotifications()).toMatchObject([
      { kind: "captain", conversationId, excerpt: "Captain is ready." },
    ]);
    expect(notifications(w)).toEqual([]);
  });
});

describe("the notifications target", () => {
  it("is on the pipe, with nothing waiting", async () => {
    const w = await world();
    const hello = await w.client.hello();
    expect(hello.mounted.map((plugin) => plugin.name)).toContain(
      "notifications",
    );
    w.client.subscribe("notifications");
    await until(() => notifications(w) !== undefined);
    expect(notifications(w)).toEqual([]);
  });

  it("says what is waiting, and is quiet once it is answered", async () => {
    const { models } = colours();
    const w = await world({ models });
    const agent = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [agent.id]);
    await w.watch(group.id);
    w.client.subscribe("inbox");
    w.client.subscribe("notifications");

    await w.send(group.id, "paint it");
    await until(() => notifications(w).length === 1);
    expect(notifications(w)[0]).toMatchObject({
      kind: "waiting",
      conversationId: group.id,
      agentId: agent.id,
      count: 1,
      excerpt: "Which colour?",
    });

    const pending = w.client
      .section<InteractionView[]>("inbox", "list")
      ?.find((row) => row.status === "pending");
    expect(pending).toBeDefined();
    await w.client.call("inbox", "answer", {
      id: pending!.id,
      response: { kind: "selection", selections: ["blue"] },
    });
    await until(() => notifications(w).length === 0);
  });
});
