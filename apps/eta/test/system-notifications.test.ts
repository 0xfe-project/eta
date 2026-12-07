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
import { describe, expect, it } from "xmas:test";
import {
  captainNotificationsOf,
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

/** A finished timeline row; Captain's reply unless overridden. */
function row(id: string, overrides: Partial<MessageView> = {}): MessageView {
  return {
    id,
    conversationId: "captain-chat",
    seq: 1,
    kind: "message",
    author: "agent",
    agentId: "captain",
    text: `reply ${id}`,
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

/** Captain's latest reply, read from these rows. */
function captainOf(rows: MessageView[]): NotificationView[] {
  const timeline = {
    page: (conversationId: string) => ({
      messages: rows.filter((r) => r.conversationId === conversationId),
      hasMore: false,
      held: [],
    }),
    get: (id: string) => rows.find((r) => r.id === id),
  };
  return captainNotificationsOf(timeline, {
    agentId: "captain",
    conversationId: "captain-chat",
  });
}

describe("the notification for Captain's replies", () => {
  it("is its latest finished reply to the user, never a message it writes in a group", () => {
    expect(
      captainOf([
        row("a"),
        row("dispatch", { conversationId: "group-1", seq: 9 }),
        row("b", { seq: 2, text: "Done.\nDetails follow" }),
        row("c", { seq: 3, status: "working" }),
      ]),
    ).toEqual([
      {
        kind: "captain",
        id: "b",
        conversationId: "captain-chat",
        agentId: "captain",
        count: 1,
        excerpt: "Done.",
        askedAt: 1_000,
      },
    ]);
    expect(captainOf([row("dispatch", { conversationId: "group-1" })])).toEqual(
      [],
    );
  });

  it("leaves out what Captain says about the board to itself", () => {
    expect(
      captainOf([
        row("a"),
        row("outcome", {
          seq: 2,
          author: "system",
          agentId: null,
          data: { captainOutcome: { kind: "accepted" } },
        }),
        row("b", { seq: 3, replyToId: "outcome" }),
        row("c", { seq: 4, data: { internal: true } }),
      ]).map((n) => n.id),
    ).toEqual(["a"]);
  });

  it("is published when Captain finishes a reply", async () => {
    const { models } = scriptedModels(() => say("Captain is ready."));
    const w = await world({ captain: true, models, tasks: { runs: false } });
    const { conversationId } = (await w.client.call(
      "captain",
      "direct",
      {},
    )) as { conversationId: string };
    await w.watch(conversationId);
    w.client.subscribe("notifications");
    const captain = () =>
      w.client.section<NotificationView[]>("notifications", "captain") ?? [];
    await until(
      () => w.client.section("notifications", "captain") !== undefined,
    );
    expect(captain()).toEqual([]);
    const sent = await w.send(conversationId, "Hello");
    await w.settled(conversationId, sent.replies[0]!.id);
    await until(() => captain().length > 0);
    expect(captain()).toMatchObject([
      { kind: "captain", conversationId, excerpt: "Captain is ready." },
    ]);
  });
});
