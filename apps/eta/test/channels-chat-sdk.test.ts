import type {
  Adapter,
  AdapterPostableMessage,
  ChatInstance,
  WebhookOptions,
} from "chat";
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { Message } from "chat";
import { describe, expect, it } from "vitest";
import {
  ChannelFileUnavailableError,
  ChannelSenderNotReachableError,
} from "../src/channels/adapter";
import { createChatSdkAdapter } from "../src/channels/chat-sdk";
import { ChannelService } from "../src/channels/service";
import { ChannelStore } from "../src/channels/store";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { tempDir, testHost } from "./support/host";

interface FakePosted {
  threadId: string;
  message: AdapterPostableMessage;
}

interface FakeAdapterHarness {
  adapter: Adapter<string, Record<string, unknown>>;
  posted: FakePosted[];
  typing: string[];
  stoppedTyping: string[];
  openedDms: string[];
  disconnected: () => boolean;
}

/**
 * Minimal in-memory Vercel Chat SDK `Adapter` that exercises the real `Chat` runtime
 * (`new Chat`, `chat.webhooks[name]`, `processMessage`, `processAction`).
 */
function createFakeChatSdkAdapter(options?: {
  name?: string;
  supportOpenDM?: boolean;
  supportEndTyping?: boolean;
}): FakeAdapterHarness {
  const adapterName = options?.name ?? "slack";
  const posted: FakePosted[] = [];
  const typing: string[] = [];
  const stoppedTyping: string[] = [];
  const openedDms: string[] = [];
  let chat: ChatInstance | undefined;
  let disconnected = false;
  let msgSeq = 0;

  const parseMessage = (raw: Record<string, unknown>) =>
    new Message({
      id: String(raw.id ?? `m-${++msgSeq}`),
      threadId: String(raw.threadId),
      text: String(raw.text ?? ""),
      formatted: { type: "root", children: [] },
      raw,
      author: {
        userId: String(raw.userId ?? "U1"),
        userName: String(raw.userName ?? "alice"),
        fullName: String(raw.fullName ?? "Alice"),
        isBot: false,
        isMe: Boolean(raw.isMe ?? false),
      },
      metadata: {
        dateSent: new Date(),
        edited: false,
      },
      attachments: Array.isArray(raw.attachments)
        ? (raw.attachments as Record<string, unknown>[]).map((item) => ({
            type: String(item.type ?? "image") as "image",
            name: typeof item.name === "string" ? item.name : undefined,
            mimeType:
              typeof item.mimeType === "string" ? item.mimeType : undefined,
            fetchData: Array.isArray(item.bytes)
              ? async () => Buffer.from(item.bytes as number[])
              : undefined,
          }))
        : [],
      isMention: Boolean(raw.isMention ?? false),
    });

  const adapter: Adapter<string, Record<string, unknown>> = {
    name: adapterName,
    userName: "eta",
    async initialize(instance) {
      chat = instance;
    },
    async disconnect() {
      disconnected = true;
    },
    async handleWebhook(request: Request, webhookOptions?: WebhookOptions) {
      if (chat === undefined)
        return new Response("Not initialized", { status: 503 });
      const payload = (await request.json()) as Record<string, unknown>;
      if (payload.type === "action") {
        await chat.processAction(
          {
            adapter,
            actionId: String(payload.actionId ?? "act"),
            messageId: String(payload.messageId ?? "msg-1"),
            threadId: String(payload.threadId),
            value:
              typeof payload.value === "string" ? payload.value : undefined,
            user: {
              userId: String(payload.userId ?? "U1"),
              userName: String(payload.userName ?? "alice"),
              fullName: String(payload.fullName ?? "Alice"),
              isBot: false,
              isMe: false,
            },
            raw: payload,
          },
          webhookOptions,
        );
        return new Response("action-ok", { status: 200 });
      }
      const message = parseMessage(payload);
      await chat.processMessage(
        adapter,
        String(payload.threadId),
        message,
        webhookOptions,
      );
      return new Response("message-ok", { status: 200 });
    },
    isDM(threadId) {
      return threadId.startsWith(`${adapterName}:dm:`);
    },
    encodeThreadId(platformData) {
      return platformData;
    },
    decodeThreadId(threadId) {
      return threadId;
    },
    channelIdFromThreadId(threadId) {
      return threadId;
    },
    parseMessage,
    renderFormatted() {
      return "";
    },
    async postMessage(threadId, message) {
      posted.push({ threadId, message });
      return {
        id: `sent-${posted.length}`,
        threadId,
        raw: { threadId, message },
      };
    },
    async editMessage(threadId, messageId, message) {
      return { id: messageId, threadId, raw: { message } };
    },
    async deleteMessage() {
      // No-op
    },
    async addReaction() {
      // No-op
    },
    async removeReaction() {
      // No-op
    },
    async startTyping(threadId) {
      typing.push(threadId);
    },
    ...(options?.supportEndTyping === false
      ? {}
      : {
          async endTyping(threadId: string) {
            stoppedTyping.push(threadId);
          },
        }),
    ...(options?.supportOpenDM === false
      ? {}
      : {
          async openDM(userId: string) {
            const threadId = `${adapterName}:dm:${userId}`;
            openedDms.push(threadId);
            return threadId;
          },
        }),
    async fetchMessages() {
      return { messages: [] };
    },
    async fetchThread(threadId) {
      return {
        id: threadId,
        channelId: threadId,
        isDM: threadId.startsWith(`${adapterName}:dm:`),
        metadata: {},
      };
    },
  };

  return {
    adapter,
    posted,
    typing,
    stoppedTyping,
    openedDms,
    disconnected: () => disconnected,
  };
}

function makeService(adapter: ReturnType<typeof createChatSdkAdapter>) {
  const db = openDatabase(":memory:");
  applyMigrations(db, loadMigrations());
  const store = new ChannelStore(db, randomBytes(32));
  const delivered: {
    conversationId: string;
    text: string;
    senderId: string;
    chat?: string;
    images: number;
  }[] = [];
  const pressed: { data: string; senderId: string }[] = [];
  const service = new ChannelService({
    store,
    adapters: [adapter],
    group: () => ({ name: "Ops", usable: true }),
    captain: async () => "conv-captain",
    makeGroup: async () => "conv-group",
    members: () => [],
    deliver: async (input) => {
      delivered.push({
        conversationId: input.conversationId,
        text: input.text,
        senderId: input.data.channel.senderId,
        chat: input.data.channel.chat,
        images: input.images.length,
      });
    },
    decisions: {
      draftPrompt: () => () => ({ text: "", buttons: [] }),
      proposalPrompt: () => () => ({ text: "", buttons: [] }),
      questionPrompt: () => () => ({ text: "", buttons: [] }),
      pending: () => [],
      decideByCode: async () => "ok",
      answerByCode: async () => "ok",
      decide: async (data) => {
        pressed.push({ data, senderId: "ok" });
        return "Approved";
      },
    },
    changed: () => undefined,
    warn: () => undefined,
    timer: false,
  });
  return { db, service, delivered, pressed };
}

describe("createChatSdkAdapter (Vercel Chat SDK bridge)", () => {
  it("routes inbound DM webhooks through ChannelService and posts replies back via Chat SDK", async () => {
    const fake = createFakeChatSdkAdapter({ name: "slack" });
    const adapter = createChatSdkAdapter({
      platform: "slack",
      name: "Slack",
      pollWaitMs: 10,
      createAdapter: () => fake.adapter,
    });
    const { db, service, delivered } = makeService(adapter);
    try {
      service.start();
      const channel = await service.add({
        platform: "slack",
        name: "Engineering Slack",
        token: "xoxb-secret-token",
        allowedSenders: ["U123"],
        target: { kind: "captain" },
        enabled: true,
      });

      // Open the session so the webhook route is active.
      await service.tick();

      const webhookResponse = await service.route(
        new Request(`http://127.0.0.1/webhooks/channels/${channel.id}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            id: "slack-msg-1",
            threadId: "slack:dm:U123",
            userId: "U123",
            userName: "alice",
            fullName: "Alice",
            text: "Deploy status?",
          }),
        }),
      );
      expect(webhookResponse?.status).toBe(200);
      expect(await webhookResponse?.text()).toBe("message-ok");

      // Next tick drains the queued DM event and delivers it to Captain.
      await service.tick();
      expect(delivered).toHaveLength(1);
      expect(delivered[0]).toMatchObject({
        conversationId: "conv-captain",
        senderId: "U123",
        chat: undefined,
      });
      expect(delivered[0]!.text).toContain("Deploy status?");

      // Reply routes back to the DM thread via sdkAdapter.postMessage.
      const replyResult = await service.reply(
        { kind: "captain" },
        { channelId: channel.id, senderId: "U123" },
        "All systems green.",
      );
      expect(replyResult).toEqual({ sent: true, via: "Slack" });
      expect(fake.posted).toHaveLength(1);
      expect(fake.posted[0]).toEqual({
        threadId: "slack:dm:U123",
        message: { markdown: "All systems green." },
      });
    } finally {
      await service.stop();
      db.close();
    }
  });

  it("handles group mentions only when guilds is enabled and replies to the originating thread", async () => {
    const fake = createFakeChatSdkAdapter({ name: "teams" });
    const adapter = createChatSdkAdapter({
      platform: "teams",
      name: "Teams",
      pollWaitMs: 10,
      createAdapter: () => fake.adapter,
    });

    const controller = new AbortController();
    const sessionWithoutGuilds = await adapter.open({
      token: "teams-token",
      guilds: false,
      signal: controller.signal,
      http: async () => {
        throw new Error("unused");
      },
      warn: () => undefined,
    });
    const base0 = await sessionWithoutGuilds.baseline();
    await sessionWithoutGuilds.webhook!(
      new Request("http://127.0.0.1/webhooks/channels/c1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "g-1",
          threadId: "teams:C999:T1",
          userId: "U9",
          text: "@eta check build",
          isMention: true,
        }),
      }),
    );
    const poll0 = await sessionWithoutGuilds.poll(base0);
    expect(poll0.events).toHaveLength(0);
    sessionWithoutGuilds.close?.();

    const sessionWithGuilds = await adapter.open({
      token: "teams-token",
      guilds: true,
      signal: controller.signal,
      http: async () => {
        throw new Error("unused");
      },
      warn: () => undefined,
    });
    const base1 = await sessionWithGuilds.baseline();
    await sessionWithGuilds.webhook!(
      new Request("http://127.0.0.1/webhooks/channels/c1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "g-2",
          threadId: "teams:C999:T1",
          userId: "U9",
          text: "@eta check build",
          isMention: true,
        }),
      }),
    );
    const poll1 = await sessionWithGuilds.poll(base1);
    expect(poll1.events).toHaveLength(1);
    expect(poll1.events[0]).toMatchObject({
      kind: "message",
      id: "g-2",
      senderId: "U9",
      chat: "teams:C999:T1",
    });

    await sessionWithGuilds.send(
      "U9",
      "Build passed",
      undefined,
      "teams:C999:T1",
    );
    expect(fake.posted.at(-1)).toEqual({
      threadId: "teams:C999:T1",
      message: { markdown: "Build passed" },
    });
    sessionWithGuilds.close?.();
  });

  it("bridges interactive buttons (Card/Actions/Button), action callbacks, files, typing, and image downloads", async () => {
    const fake = createFakeChatSdkAdapter({ name: "slack" });
    const adapter = createChatSdkAdapter({
      platform: "slack",
      name: "Slack",
      pollWaitMs: 10,
      createAdapter: () => fake.adapter,
    });
    const session = await adapter.open({
      token: "tok",
      signal: new AbortController().signal,
      http: async () => {
        throw new Error("unused");
      },
      warn: () => undefined,
    });

    // Outbound buttons become a Chat SDK Card with Actions + Button elements.
    await session.send("U1", "Approve deploy?", [
      [
        { label: "Approve", data: "approve:1" },
        { label: "Reject", data: "reject:1" },
      ],
    ]);
    expect(fake.openedDms).toEqual(["slack:dm:U1"]);
    expect(fake.posted).toHaveLength(1);
    expect(fake.posted[0]!.message).toMatchObject({
      type: "card",
      children: [
        { type: "text", content: "Approve deploy?" },
        {
          type: "actions",
          children: [
            {
              type: "button",
              id: "approve:1",
              label: "Approve",
              value: "approve:1",
            },
            {
              type: "button",
              id: "reject:1",
              label: "Reject",
              value: "reject:1",
            },
          ],
        },
      ],
    });

    // Outbound file upload + typing + stopTyping.
    await session.sendFile!(
      "U1",
      {
        name: "report.txt",
        contentType: "text/plain",
        bytes: new Uint8Array([65, 66]),
      },
      "Attached report",
    );
    expect(fake.posted.at(-1)).toMatchObject({
      threadId: "slack:dm:U1",
      message: {
        markdown: "Attached report",
        files: [{ filename: "report.txt", mimeType: "text/plain" }],
      },
    });
    await session.typing!("U1");
    await session.stopTyping!("U1");
    expect(fake.typing).toEqual(["slack:dm:U1"]);
    expect(fake.stoppedTyping).toEqual(["slack:dm:U1"]);

    // Inbound button click becomes ChannelCallback.
    const cursor0 = await session.baseline();
    const actionRes = await session.webhook!(
      new Request("http://127.0.0.1/webhooks/channels/c1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "action",
          actionId: "approve:1",
          value: "approve:1",
          messageId: "sent-1",
          threadId: "slack:dm:U1",
          userId: "U1",
        }),
      }),
    );
    expect(actionRes.status).toBe(200);
    const pollAction = await session.poll(cursor0);
    expect(pollAction.events).toHaveLength(1);
    expect(pollAction.events[0]).toMatchObject({
      kind: "callback",
      senderId: "U1",
      callbackId: "approve:1",
      data: "approve:1",
      messageRef: "sent-1",
    });

    // Inbound image attachment enforces maxBytes.
    await session.webhook!(
      new Request("http://127.0.0.1/webhooks/channels/c1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "img-1",
          threadId: "slack:dm:U1",
          userId: "U1",
          text: "/help",
          attachments: [
            {
              type: "image",
              name: "shot.png",
              mimeType: "image/png",
              bytes: [1, 2, 3, 4],
            },
          ],
        }),
      }),
    );
    const pollImg = await session.poll(pollAction.cursor);
    expect(pollImg.events).toHaveLength(1);
    const evt = pollImg.events[0]!;
    expect(evt.kind).toBe("message");
    if (evt.kind === "message") {
      expect(evt.command).toEqual({ name: "help", args: "" });
      expect(evt.images).toHaveLength(1);
      await expect(evt.images![0]!.download(10)).resolves.toEqual(
        new Uint8Array([1, 2, 3, 4]),
      );
      await expect(evt.images![0]!.download(2)).rejects.toBeInstanceOf(
        ChannelFileUnavailableError,
      );
    }

    session.close?.();
    await Promise.resolve();
    expect(fake.disconnected()).toBe(true);
  });

  it("reports unreachable senders when the Chat SDK adapter has no openDM", async () => {
    const fake = createFakeChatSdkAdapter({
      name: "wecom",
      supportOpenDM: false,
    });
    const adapter = createChatSdkAdapter({
      platform: "wecom",
      name: "WeCom",
      pollWaitMs: 10,
      createAdapter: () => fake.adapter,
    });
    const session = await adapter.open({
      token: "wecom-token",
      signal: new AbortController().signal,
      http: async () => {
        throw new Error("unused");
      },
      warn: () => undefined,
    });
    expect(session.canReach?.("U1")).toBe(false);
    await expect(session.send("U1", "hello")).rejects.toBeInstanceOf(
      ChannelSenderNotReachableError,
    );
    session.close?.();
  });

  it("exempts /webhooks/channels/:channelId from the host token gate and returns 404 for unknown channels", async () => {
    const dataDir = await tempDir();
    const host = await testHost({
      dataDir,
      tokenFile: `${dataDir}/host.token`,
      channels: { timer: false },
    });
    try {
      // Unauthenticated POST to /webhooks/channels/missing should bypass the token gate (not 401)
      // and reach ChannelService.route, which returns 404 for an unknown channel.
      const res = await fetch(
        `http://127.0.0.1:${host.port}/webhooks/channels/missing-channel`,
        { method: "POST", body: "{}" },
      );
      expect(res.status).toBe(404);
    } finally {
      await host.close();
    }
  });
});
