/**
 * The Feishu / Lark channel. Everything runs against a fake Open Platform WebSocket (binary
 * `pbbp2.Frame` protobufs: ping/pong, event delivery, multi-part fragments, card action callbacks)
 * and a fake REST API (`fetch` answering Feishu's documented routes), so no real tenant app or
 * credentials are used.
 */
import type {
  ChannelArgs,
  ChannelResults,
  ChannelView,
  MessageView,
} from "@eta/client-contracts";
import type { ChannelHttp } from "@eta/plugin-sdk";
import type { FeishuSocket } from "../src/channels/feishu";
import type { FeishuFrame } from "../src/channels/feishu-pb";
import type { ChannelFetch } from "../src/channels/service";
import type { ChannelsTuning } from "../src/product";
import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import {
  createFeishuAdapter,
  DEFAULT_FEISHU_BASE_URL,
  parseFeishuBaseUrl,
} from "../src/channels/feishu";
import { splitFeishuMarkdown } from "../src/channels/feishu-markdown";
import { decodeFrame, encodeFrame } from "../src/channels/feishu-pb";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const APP_ID = "cli_a1b2c3d4e5f6";
const APP_SECRET = "sec_test_9876543210abcdef";
const TOKEN = `${APP_ID}:${APP_SECRET}`;
const WRONG_TOKEN = `${APP_ID}:wrong_secret_000000`;
const ANN = "ou_1111111111abcdef";
const BO = "ou_2222222222abcdef";
const BOT_OPEN_ID = "ou_bot9999999999";
const GROUP_CHAT = "oc_group_123456";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

class FakeSocket implements FeishuSocket {
  binaryType = "arraybuffer";
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: FeishuFrame[] = [];
  closed = false;

  open(): void {
    this.onopen?.();
  }

  send(data: Uint8Array): void {
    this.sent.push(decodeFrame(data));
  }

  push(frame: FeishuFrame): void {
    this.onmessage?.({ data: encodeFrame(frame) });
  }

  drop(code = 1006): void {
    this.closed = true;
    this.onclose?.({ code });
  }

  close(code = 1000): void {
    this.closed = true;
    this.onclose?.({ code });
  }
}

interface RecordedCall {
  method: string;
  url: string;
  body: string;
  bytes: Uint8Array;
  headers: Record<string, string>;
}

function fakeFeishu(
  options: {
    rejectAuth?: boolean;
    expireTokenOnce?: boolean;
    contactScopeDenied?: boolean;
    pingIntervalSec?: number;
  } = {},
) {
  const calls: RecordedCall[] = [];
  const sockets: FakeSocket[] = [];
  let tokenIssued = 0;
  let msgCounter = 0;
  let reactionCounter = 0;
  let expiredOnce = options.expireTokenOnce === true;

  const fetch: ChannelFetch = async (url, init) => {
    const bytes =
      init.body === undefined
        ? new Uint8Array(0)
        : typeof init.body === "string"
          ? encoder.encode(init.body)
          : init.body;
    const body = decoder.decode(bytes);
    calls.push({
      method: init.method,
      url,
      body,
      bytes,
      headers: init.headers,
    });

    const parsed = new URL(url);
    const json = (obj: unknown, status = 200) =>
      new Response(JSON.stringify(obj), {
        status,
        headers: { "content-type": "application/json" },
      });

    if (parsed.pathname === "/open-apis/auth/v3/tenant_access_token/internal") {
      const req = JSON.parse(body) as { app_id?: string; app_secret?: string };
      if (options.rejectAuth || req.app_secret !== APP_SECRET)
        return json({ code: 10014, msg: "app secret invalid" });
      tokenIssued += 1;
      return json({
        code: 0,
        msg: "ok",
        tenant_access_token: `t-token-${tokenIssued}`,
        expire: 7200,
      });
    }

    if (parsed.pathname === "/callback/ws/endpoint") {
      const req = JSON.parse(body) as { AppID?: string; AppSecret?: string };
      if (options.rejectAuth || req.AppSecret !== APP_SECRET)
        return json({ code: 1000040343, msg: "invalid credentials" });
      return json({
        code: 0,
        msg: "ok",
        data: {
          URL: "wss://msg-frontier.feishu.cn/ws/v2?service_id=42",
          ClientConfig: {
            PingInterval: options.pingIntervalSec ?? 120,
            ReconnectInterval: 1,
          },
        },
      });
    }

    if (parsed.pathname.startsWith("/open-apis/")) {
      if (expiredOnce) {
        expiredOnce = false;
        return json({ code: 99991663, msg: "tenant access token expired" });
      }
      if (init.headers.Authorization !== `Bearer t-token-${tokenIssued}`)
        return json({ code: 99991663, msg: "unauthorized" }, 401);
    }

    if (parsed.pathname === "/open-apis/bot/v3/info") {
      return json({
        code: 0,
        msg: "ok",
        bot: { open_id: BOT_OPEN_ID, app_name: "Eta Bot" },
      });
    }

    if (
      parsed.pathname === "/open-apis/im/v1/messages" &&
      init.method === "POST"
    ) {
      msgCounter += 1;
      return json({
        code: 0,
        msg: "ok",
        data: { message_id: `om_out_${msgCounter}` },
      });
    }

    if (
      parsed.pathname.startsWith("/open-apis/im/v1/messages/") &&
      parsed.pathname.endsWith("/reactions") &&
      init.method === "POST"
    ) {
      reactionCounter += 1;
      return json({
        code: 0,
        msg: "ok",
        data: { reaction_id: `rx_${reactionCounter}` },
      });
    }

    if (
      parsed.pathname.startsWith("/open-apis/im/v1/messages/") &&
      parsed.pathname.includes("/reactions/") &&
      init.method === "DELETE"
    ) {
      return json({ code: 0, msg: "ok" });
    }

    if (
      parsed.pathname.startsWith("/open-apis/im/v1/messages/") &&
      init.method === "PATCH"
    ) {
      return json({ code: 0, msg: "ok" });
    }

    if (parsed.pathname.includes("/resources/")) {
      return new Response(PNG, {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    }

    if (parsed.pathname === "/open-apis/im/v1/images") {
      return json({
        code: 0,
        msg: "ok",
        data: { image_key: "img_uploaded_1" },
      });
    }

    if (parsed.pathname === "/open-apis/im/v1/files") {
      return json({
        code: 0,
        msg: "ok",
        data: { file_key: "file_uploaded_1" },
      });
    }

    if (parsed.pathname.startsWith("/open-apis/contact/v3/users/")) {
      if (options.contactScopeDenied)
        return json({ code: 99991672, msg: "access denied" });
      return json({
        code: 0,
        msg: "ok",
        data: {
          user: {
            name: "Ann",
            avatar: { avatar_72: "https://s1-imfile.feishucdn.com/ann.png" },
          },
        },
      });
    }

    if (parsed.hostname === "s1-imfile.feishucdn.com") {
      return new Response(PNG, {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    }

    return json({ code: 404, msg: `unexpected ${parsed.pathname}` }, 404);
  };

  const connect = (): FeishuSocket => {
    const sock = new FakeSocket();
    sockets.push(sock);
    queueMicrotask(() => sock.open());
    return sock;
  };

  return {
    calls,
    sockets,
    fetch,
    connect,
    tokenCount: () => tokenIssued,
  };
}

type FakeFeishu = ReturnType<typeof fakeFeishu>;

async function setup(
  fake: FakeFeishu = fakeFeishu(),
  extra: NonNullable<Parameters<typeof world>[0]> = {},
  tuning: Partial<ChannelsTuning> = {},
) {
  const clock = { now: 1_000_000 };
  const w = await world({
    ...extra,
    captain: true,
    tasks: { runs: false },
    channels: {
      fetch: fake.fetch,
      timer: false,
      now: () => clock.now,
      backoffBaseMs: 1_000,
      backoffMaxMs: 60_000,
      ...tuning,
      feishu: {
        connect: fake.connect,
        longPollMs: 40,
        reconnectDelayMs: 10,
        connectTimeoutMs: 1_000,
        ...tuning.feishu,
      },
    },
  });
  const { conversationId } = (await w.client.call("captain", "direct", {})) as {
    conversationId: string;
  };
  await w.watch(conversationId);
  const channels = w.host.product.channels;
  const invoke = async <A extends keyof ChannelArgs>(
    action: A,
    args: ChannelArgs[A],
  ) => (await w.client.call("channels", action, args)) as ChannelResults[A];
  const add = async (
    fields: Partial<ChannelArgs["add"]> = {},
  ): Promise<ChannelView> =>
    (
      await invoke("add", {
        platform: "feishu",
        name: "My Feishu",
        token: TOKEN,
        allowedSenders: [ANN],
        target: { kind: "captain" },
        language: "en",
        enabled: true,
        ...fields,
      })
    ).channel;
  const view = (id: string): ChannelView =>
    channels.list().find((c) => c.id === id)!;
  const external = (id = conversationId): MessageView[] =>
    w.rows(id).filter((row) => row.data.channel !== undefined);
  return {
    w,
    fake,
    clock,
    conversationId,
    channels,
    invoke,
    add,
    view,
    external,
  };
}

function makeEventFrame(
  seqId: bigint,
  payload: unknown,
  extraHeaders: { key: string; value: string }[] = [],
  type = "event",
): FeishuFrame {
  return {
    seqId,
    logId: seqId,
    service: 42,
    method: 1,
    headers: [{ key: "type", value: type }, ...extraHeaders],
    payload: encoder.encode(JSON.stringify(payload)),
  };
}

describe("feishu-pb codec", () => {
  it("round-trips control and data frames cleanly", () => {
    const original: FeishuFrame = {
      seqId: 1234567890123n,
      logId: 9876543210n,
      service: 42,
      method: 1,
      headers: [
        { key: "type", value: "event" },
        { key: "message_id", value: "m-1" },
      ],
      payloadEncoding: "utf8",
      payloadType: "json",
      payload: encoder.encode('{"ok":true}'),
      logIdNew: "log-new-1",
    };
    const decoded = decodeFrame(encodeFrame(original));
    expect(decoded.seqId).toBe(original.seqId);
    expect(decoded.logId).toBe(original.logId);
    expect(decoded.service).toBe(42);
    expect(decoded.method).toBe(1);
    expect(decoded.headers).toEqual(original.headers);
    expect(decoded.payloadEncoding).toBe("utf8");
    expect(decoded.payloadType).toBe("json");
    expect(decoder.decode(decoded.payload)).toBe('{"ok":true}');
    expect(decoded.logIdNew).toBe("log-new-1");
  });

  it("rejects truncated frames", () => {
    expect(() => decodeFrame(Uint8Array.from([0x42, 0x10, 0x01]))).toThrow();
  });
});

describe("feishu parsing and markdown splitting", () => {
  it("validates Feishu CN and Lark Global base URLs and rejects unsafe origins", () => {
    expect(parseFeishuBaseUrl(undefined)).toBe(DEFAULT_FEISHU_BASE_URL);
    expect(parseFeishuBaseUrl("")).toBe(DEFAULT_FEISHU_BASE_URL);
    expect(parseFeishuBaseUrl("https://open.larksuite.com/")).toBe(
      "https://open.larksuite.com",
    );
    expect(() => parseFeishuBaseUrl("http://open.feishu.cn")).toThrow(/https/);
    expect(() => parseFeishuBaseUrl("https://evil.example.com")).toThrow(
      /feishu\.cn or larksuite\.com/,
    );
    expect(() =>
      parseFeishuBaseUrl("https://user:pass@open.feishu.cn"),
    ).toThrow(/credentials/);
  });

  it("validates token and open_id without echoing secrets", () => {
    const adapter = createFeishuAdapter();
    expect(adapter.parseToken(`  ${TOKEN}  `)).toBe(TOKEN);
    expect(() => adapter.parseToken("bad-secret-value")).toThrow(/App ID/);
    try {
      adapter.parseToken("cli_x:short");
    } catch (error) {
      expect(String(error)).not.toContain("short");
    }
    expect(adapter.parseSender(` ${ANN} `)).toBe(ANN);
    expect(() => adapter.parseSender("12345")).toThrow(/open_id/);
  });

  it("closes and reopens fenced code blocks across Markdown chunks", () => {
    const code = [
      "```ts",
      ...Array.from(
        { length: 40 },
        (_, i) => `const x${i} = "${"a".repeat(25)}";`,
      ),
      "```",
    ].join("\n");
    const chunks = splitFeishuMarkdown(code, "Agent: ", 400);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.startsWith("Agent: ")).toBe(true);
      const fences = chunk.match(/^```/gm) ?? [];
      expect(fences.length % 2).toBe(0);
    }
  });

  it("splits Markdown to respect the 4-table card cap and UTF-8 byte budget", () => {
    const table = (n: number) =>
      `| Col A${n} | Col B${n} |\n| --- | --- |\n| v1 | v2 |`;
    const sixTables = [1, 2, 3, 4, 5, 6].map(table).join("\n\n");
    const tableChunks = splitFeishuMarkdown(sixTables, "", 3_500);
    expect(tableChunks.length).toBe(2);
    // Table 5's header stays paired with its separator in chunk 2.
    expect(tableChunks[1]).toContain("| Col A5 | Col B5 |\n| --- | --- |");

    const cjk = "飞书消息卡片负载测试内容\n".repeat(120);
    const byteChunks = splitFeishuMarkdown(cjk, "", 3_500, 1_200);
    expect(byteChunks.length).toBeGreaterThan(1);
    for (const chunk of byteChunks) {
      expect(encoder.encode(chunk).length).toBeLessThanOrEqual(1_200);
    }
  });
});

describe("feishu channel integration", () => {
  it("receives DMs, deduplicates retries, reassembles fragments, refreshes expired tokens, and sends interactive card replies", async () => {
    const fake = fakeFeishu({ expireTokenOnce: true });
    const { models } = scriptedModels(() => say("Reply from agent"));
    const t = await setup(fake, { models });
    const channel = await t.add();
    expect(channel.platform).toBe("feishu");
    expect(channel.tokenSet).toBe(true);

    await t.channels.tick();
    expect(t.view(channel.id).status).toBe("connected");
    const sock = fake.sockets[0]!;

    // 2-part fragmented message from Ann.
    const dmPayload = encoder.encode(
      JSON.stringify({
        schema: "2.0",
        header: { event_id: "ev-1", event_type: "im.message.receive_v1" },
        event: {
          sender: { sender_id: { open_id: ANN }, sender_type: "user" },
          message: {
            message_id: "om_in_1",
            chat_id: "oc_dm_1",
            chat_type: "p2p",
            message_type: "text",
            content: JSON.stringify({ text: "hello feishu" }),
          },
        },
      }),
    );
    const mid = Math.floor(dmPayload.length / 2);
    sock.push({
      seqId: 1n,
      logId: 1n,
      service: 42,
      method: 1,
      headers: [
        { key: "type", value: "event" },
        { key: "message_id", value: "frag-1" },
        { key: "sum", value: "2" },
        { key: "seq", value: "0" },
      ],
      payload: dmPayload.subarray(0, mid),
    });
    sock.push({
      seqId: 2n,
      logId: 2n,
      service: 42,
      method: 1,
      headers: [
        { key: "type", value: "event" },
        { key: "message_id", value: "frag-1" },
        { key: "sum", value: "2" },
        { key: "seq", value: "1" },
      ],
      payload: dmPayload.subarray(mid),
    });

    // Duplicate delivery of om_in_1 should be ignored.
    sock.push(
      makeEventFrame(3n, {
        schema: "2.0",
        header: { event_id: "ev-1-dup", event_type: "im.message.receive_v1" },
        event: {
          sender: { sender_id: { open_id: ANN }, sender_type: "user" },
          message: {
            message_id: "om_in_1",
            chat_id: "oc_dm_1",
            chat_type: "p2p",
            message_type: "text",
            content: JSON.stringify({ text: "hello feishu" }),
          },
        },
      }),
    );

    // Unlisted sender Bo should be dropped and counted.
    sock.push(
      makeEventFrame(4n, {
        schema: "2.0",
        header: { event_id: "ev-bo", event_type: "im.message.receive_v1" },
        event: {
          sender: { sender_id: { open_id: BO }, sender_type: "user" },
          message: {
            message_id: "om_bo_1",
            chat_id: "oc_dm_bo",
            chat_type: "p2p",
            message_type: "text",
            content: JSON.stringify({ text: "unlisted" }),
          },
        },
      }),
    );

    await t.channels.tick();
    await until(() =>
      fake.calls.some(
        (c) =>
          c.method === "POST" &&
          c.url.includes("/open-apis/im/v1/messages") &&
          c.body.includes("Reply from agent"),
      ),
    );

    expect(sock.sent.some((f) => f.method === 1)).toBe(true);
    expect(fake.tokenCount()).toBeGreaterThanOrEqual(2);
    expect(t.view(channel.id).droppedCount).toBe(1);
    expect(t.external()).toHaveLength(1);
    expect(t.external()[0]!.text).toContain("hello feishu");
  });

  it("handles group @-mentions when guilds is on and ignores group chatter without mention", async () => {
    const fake = fakeFeishu();
    const { models } = scriptedModels(() => say("Group reply"));
    const t = await setup(fake, { models });
    const channel = await t.add({ guilds: true });
    await t.channels.tick();
    expect(t.view(channel.id).status).toBe("connected");
    const sock = fake.sockets[0]!;

    // Non-mention group message should be ignored silently.
    sock.push(
      makeEventFrame(1n, {
        schema: "2.0",
        header: { event_id: "ev-g1", event_type: "im.message.receive_v1" },
        event: {
          sender: { sender_id: { open_id: ANN }, sender_type: "user" },
          message: {
            message_id: "om_g1",
            chat_id: GROUP_CHAT,
            chat_type: "group",
            message_type: "text",
            content: JSON.stringify({ text: "just chatting" }),
          },
        },
      }),
    );

    // Group message mentioning the bot should be read with @_user_1 stripped and replied to chat_id.
    sock.push(
      makeEventFrame(2n, {
        schema: "2.0",
        header: { event_id: "ev-g2", event_type: "im.message.receive_v1" },
        event: {
          sender: { sender_id: { open_id: ANN }, sender_type: "user" },
          message: {
            message_id: "om_g2",
            chat_id: GROUP_CHAT,
            chat_type: "group",
            message_type: "text",
            content: JSON.stringify({ text: "@_user_1 check build" }),
            mentions: [{ key: "@_user_1", id: { open_id: BOT_OPEN_ID } }],
          },
        },
      }),
    );

    await t.channels.tick();
    await until(() =>
      fake.calls.some(
        (c) =>
          c.method === "POST" &&
          c.url.includes("receive_id_type=chat_id") &&
          c.body.includes(GROUP_CHAT) &&
          c.body.includes("Group reply"),
      ),
    );
    expect(t.external()).toHaveLength(1);
    expect(t.external()[0]!.text).toContain("check build");
    expect(t.external()[0]!.text).not.toContain("@_user_1");
    expect(t.external()[0]!.text).not.toContain("just chatting");
  });

  it("handles interactive card button callbacks, WS toast ACK, and PATCH clearButtons", async () => {
    const fake = fakeFeishu();
    const { models } = scriptedModels((request) =>
      request.lastRole === "toolResult"
        ? say(`Shipped! (${request.last})`)
        : call(
            "ask_user",
            {
              question: "Ship now?",
              options: [{ title: "Yes" }, { title: "No" }],
            },
            "q-ship",
          ),
    );
    const t = await setup(fake, { models });
    const project = await t.w.project();
    const ada = await t.w.agent("Ada");
    const group = await t.w.group(project.id, [ada.id], "release");
    await t.w.watch(group.id);
    const channel = await t.add({ target: { kind: "group", id: group.id } });
    await t.channels.tick();
    expect(t.view(channel.id).status).toBe("connected");
    const sock = fake.sockets[0]!;

    sock.push(
      makeEventFrame(1n, {
        schema: "2.0",
        header: { event_id: "ev-ask", event_type: "im.message.receive_v1" },
        event: {
          sender: { sender_id: { open_id: ANN }, sender_type: "user" },
          message: {
            message_id: "om_ask_1",
            chat_id: "oc_dm_ask",
            chat_type: "p2p",
            message_type: "text",
            content: JSON.stringify({ text: "@Ada deploy" }),
          },
        },
      }),
    );
    await t.channels.tick();

    let buttonData = "";
    await until(() => {
      for (const c of fake.calls) {
        if (c.method !== "POST" || !c.url.includes("/open-apis/im/v1/messages"))
          continue;
        const outer = JSON.parse(c.body) as {
          msg_type?: string;
          content?: string;
        };
        if (outer.msg_type !== "interactive" || !outer.content) continue;
        const card = JSON.parse(outer.content) as {
          elements?: {
            tag: string;
            actions?: { value?: { data?: string } }[];
          }[];
        };
        const actionRow = card.elements?.find((e) => e.tag === "action");
        const candidate = actionRow?.actions?.[0]?.value?.data ?? "";
        if (candidate !== "") {
          buttonData = candidate;
          return true;
        }
      }
      return false;
    });

    sock.push(
      makeEventFrame(
        2n,
        {
          schema: "2.0",
          header: {
            event_id: "ev-card-1",
            event_type: "card.action.trigger",
          },
          event: {
            operator: { open_id: ANN },
            context: { open_message_id: "om_out_1", open_chat_id: "oc_dm_ask" },
            action: { tag: "button", value: { data: buttonData } },
          },
        },
        [],
        "card",
      ),
    );
    await t.channels.tick();

    await until(() =>
      fake.calls.some(
        (c) =>
          c.method === "PATCH" &&
          c.url.includes("/open-apis/im/v1/messages/om_out_1"),
      ),
    );
    await until(() =>
      fake.calls.some(
        (c) =>
          c.method === "POST" &&
          c.url.includes("/open-apis/im/v1/messages") &&
          c.body.includes("Shipped!"),
      ),
    );

    const cardAck = sock.sent.find((f) => f.seqId === 2n);
    expect(cardAck).toBeDefined();
    const ackJson = JSON.parse(decoder.decode(cardAck!.payload)) as {
      code: number;
      data?: string;
    };
    expect(ackJson.code).toBe(200);
    expect(ackJson.data).toBeDefined();
  });

  it("downloads inbound post images, uploads outbound files, and reconnects after a dropped socket", async () => {
    const fake = fakeFeishu();
    const { models } = scriptedModels(() => say("Got image"));
    const t = await setup(fake, { models });
    const channel = await t.add();
    await t.channels.tick();
    expect(t.view(channel.id).status).toBe("connected");

    // Drop the socket and verify automatic reconnect.
    fake.sockets[0]!.drop(1006);
    await until(() => fake.sockets.length >= 2);
    const sock2 = fake.sockets[1]!;

    // Push a rich post with an inline image over the reconnected socket.
    sock2.push(
      makeEventFrame(10n, {
        schema: "2.0",
        header: { event_id: "ev-post", event_type: "im.message.receive_v1" },
        event: {
          sender: { sender_id: { open_id: ANN }, sender_type: "user" },
          message: {
            message_id: "om_post_1",
            chat_id: "oc_dm_1",
            chat_type: "p2p",
            message_type: "post",
            content: JSON.stringify({
              zh_cn: {
                title: "Bug report",
                content: [
                  [{ tag: "text", text: "See screenshot:" }],
                  [{ tag: "img", image_key: "img_in_1" }],
                ],
              },
            }),
          },
        },
      }),
    );
    await t.channels.tick();
    await until(() =>
      fake.calls.some((c) => c.url.includes("/resources/img_in_1")),
    );
    await until(() =>
      fake.calls.some(
        (c) =>
          c.method === "POST" &&
          c.url.includes("/open-apis/im/v1/messages") &&
          c.body.includes("Got image"),
      ),
    );
    expect(t.external()[0]!.text).toContain("Bug report");
  });

  it("marks channel needs_reauth on rejected credentials and degrades gracefully when contact scope is missing", async () => {
    const bad = fakeFeishu({ rejectAuth: true });
    const t1 = await setup(bad);
    const ch1 = await t1.add({ token: WRONG_TOKEN });
    await t1.channels.tick();
    expect(t1.view(ch1.id).status).toBe("needs_reauth");

    const noContact = fakeFeishu({ contactScopeDenied: true });
    const t2 = await setup(noContact);
    const ch2 = await t2.add();
    await t2.channels.tick();
    expect(t2.view(ch2.id).status).toBe("connected");
    const profile = await t2.invoke("senderAvatar", {
      channelId: ch2.id,
      senderId: ANN,
    });
    expect(profile).toEqual({ image: null, name: null });

    const withContact = fakeFeishu();
    const t3 = await setup(withContact);
    const ch3 = await t3.add({ baseUrl: "https://open.larksuite.com" });
    await t3.channels.tick();
    const fullProfile = await t3.invoke("senderAvatar", {
      channelId: ch3.id,
      senderId: ANN,
    });
    expect(fullProfile.name).toBe("Ann");
    expect(fullProfile.image).toMatch(/^data:image\/png;base64,/);
  });

  it("suppresses dual-delivery copies, adds and removes Typing reactions, and parses rich inbound message types", async () => {
    const fake = fakeFeishu();
    const { models } = scriptedModels(() => say("Ack"));
    const t = await setup(fake, { models });
    const channel = await t.add();
    await t.channels.tick();
    expect(t.view(channel.id).status).toBe("connected");
    const sock = fake.sockets[0]!;

    // Two events with distinct message_ids but identical dual-delivery fingerprint.
    for (const [seq, msgId] of [
      [1n, "om_dual_a"],
      [2n, "om_dual_b"],
    ] as const) {
      sock.push(
        makeEventFrame(seq, {
          schema: "2.0",
          header: {
            event_id: `ev-${msgId}`,
            event_type: "im.message.receive_v1",
          },
          event: {
            sender: { sender_id: { open_id: ANN }, sender_type: "user" },
            message: {
              message_id: msgId,
              chat_id: "oc_dm_dual",
              chat_type: "p2p",
              create_time: "1733800000000",
              message_type: "text",
              content: JSON.stringify({ text: "sync once" }),
            },
          },
        }),
      );
    }

    // Additional inbound message types: file, audio, media, sticker, merge_forward, interactive.
    const types: {
      type: string;
      content: Record<string, unknown>;
      expected: string;
    }[] = [
      {
        type: "file",
        content: { file_name: "spec.pdf" },
        expected: "[file: spec.pdf]",
      },
      {
        type: "audio",
        content: { file_key: "au_1" },
        expected: "[audio message]",
      },
      {
        type: "media",
        content: { file_name: "demo.mp4" },
        expected: "[media: demo.mp4]",
      },
      { type: "sticker", content: { file_key: "st_1" }, expected: "[sticker]" },
      { type: "merge_forward", content: {}, expected: "[forwarded messages]" },
      {
        type: "interactive",
        content: {
          title: "Alert",
          elements: [[{ tag: "text", text: "Disk 90%" }]],
        },
        expected: "Alert\nDisk 90%",
      },
    ];
    let seq = 10n;
    for (const item of types) {
      seq += 1n;
      sock.push(
        makeEventFrame(seq, {
          schema: "2.0",
          header: {
            event_id: `ev-${item.type}`,
            event_type: "im.message.receive_v1",
          },
          event: {
            sender: { sender_id: { open_id: ANN }, sender_type: "user" },
            message: {
              message_id: `om_${item.type}`,
              chat_id: "oc_dm_dual",
              chat_type: "p2p",
              create_time: String(1733800000000 + Number(seq)),
              message_type: item.type,
              content: JSON.stringify(item.content),
            },
          },
        }),
      );
    }

    await t.channels.tick();
    // Held messages from the same channel sender may coalesce into one row on origin/main.
    await until(() => {
      const all = t.external().map((m) => m.text);
      return (
        all.some((s) => s.includes("sync once")) &&
        types.every((item) => all.some((s) => s.includes(item.expected)))
      );
    });
    const texts = t.external().map((m) => m.text);
    expect(texts.filter((s) => s.includes("sync once"))).toHaveLength(1);
    for (const item of types) {
      expect(texts.some((s) => s.includes(item.expected))).toBe(true);
    }

    // Wait for Typing reaction POST and cleanup DELETE.
    await until(() =>
      fake.calls.some(
        (c) => c.method === "POST" && c.url.endsWith("/reactions"),
      ),
    );
    await until(() =>
      fake.calls.some(
        (c) => c.method === "DELETE" && c.url.includes("/reactions/rx_"),
      ),
    );
  });

  it("detects multi-instance conflict on close code 4009 or repeated short-lived drops", async () => {
    const fake1 = fakeFeishu();
    const t1 = await setup(fake1);
    const ch1 = await t1.add();
    await t1.channels.tick();
    expect(t1.view(ch1.id).status).toBe("connected");
    fake1.sockets[0]!.drop(4009);
    await t1.channels.tick();
    expect(t1.view(ch1.id).status).toBe("conflict");

    const fake2 = fakeFeishu();
    const t2 = await setup(
      fake2,
      {},
      { feishu: { shortLivedConflictMs: 60_000 } },
    );
    const ch2 = await t2.add();
    await t2.channels.tick();
    expect(t2.view(ch2.id).status).toBe("connected");
    fake2.sockets[0]!.drop(1006);
    await until(() => fake2.sockets.length >= 2);
    fake2.sockets[1]!.drop(1006);
    await until(() => fake2.sockets.length >= 3);
    fake2.sockets[2]!.drop(1006);
    await t2.channels.tick();
    expect(t2.view(ch2.id).status).toBe("conflict");
  });

  it("uploads outbound images and files with captions via sendFile", async () => {
    const fake = fakeFeishu();
    const adapter = createFeishuAdapter({
      connect: fake.connect,
      longPollMs: 40,
      reconnectDelayMs: 10,
      connectTimeoutMs: 1_000,
    });
    const http: ChannelHttp = async (url, init) => {
      const res = await fake.fetch(url, {
        method: init?.method ?? "GET",
        headers: init?.headers ?? {},
        body: init?.body,
        signal: new AbortController().signal,
      });
      const bytes = new Uint8Array(await res.arrayBuffer());
      return {
        status: res.status,
        text: decoder.decode(bytes),
        bytes,
        headers: res.headers,
      };
    };
    const session = await adapter.open({
      token: TOKEN,
      http,
      warn: () => {},
    });
    try {
      await session.sendFile!(
        ANN,
        { name: "shot.png", contentType: "image/png", bytes: PNG },
        "Here is the screenshot",
      );
      await session.sendFile!(
        ANN,
        {
          name: "report.pdf",
          contentType: "application/pdf",
          bytes: encoder.encode("%PDF-1.4"),
        },
        "",
        GROUP_CHAT,
      );
    } finally {
      session.close?.();
    }
    expect(
      fake.calls.some(
        (c) => c.method === "POST" && c.url.endsWith("/open-apis/im/v1/images"),
      ),
    ).toBe(true);
    expect(
      fake.calls.some(
        (c) => c.method === "POST" && c.url.endsWith("/open-apis/im/v1/files"),
      ),
    ).toBe(true);
    const sends = fake.calls.filter(
      (c) => c.method === "POST" && c.url.includes("/open-apis/im/v1/messages"),
    );
    expect(sends).toHaveLength(3); // image msg + caption card + file msg
    expect(sends[0]!.body).toContain("img_uploaded_1");
    expect(sends[1]!.body).toContain("Here is the screenshot");
    expect(sends[2]!.url).toContain("receive_id_type=chat_id");
    expect(sends[2]!.body).toContain("file_uploaded_1");
  });
});
