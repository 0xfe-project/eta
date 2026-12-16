/** One isolated context per channel. Eta owns retries, permissions and command dispatch. */
import type { DirectPlatform } from "@eta/client-contracts";
import type { ChannelMessage, ChannelSession } from "./adapter";
import type { DirectInput } from "./direct";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { Context } from "@koishijs/core";
import { LarkBot } from "@satorijs/adapter-lark";
import { KookBot } from "@satorijs/adapter-kook";
import { ChannelAuthError } from "./adapter";
import { directHttp, connectDirect } from "./direct-network";

// Both plugins install a WsClient. Its default connect() retries independently and
// doesn't await async frame handlers. Let the reader observe those failures instead.
interface Stream {
  socket?: WebSocket;
  prepare(): Promise<WebSocket>;
  accept(): Promise<void>;
  connect(): Promise<void>;
  _heartbeat?: ReturnType<typeof setInterval>;
  _ping?: ReturnType<typeof setTimeout>;
}
const connection = {
  protocol: "ws",
  retryTimes: 0,
  retryInterval: 0,
  retryLazy: 0,
} as const;
const bots = {
  feishu: (ctx: Context, account: string, token: string) =>
    new LarkBot(
      ctx,
      LarkBot.Config({ ...connection, appId: account, appSecret: token }),
    ),
  kook: (ctx: Context, _account: string, token: string) =>
    new KookBot(ctx, KookBot.Config({ ...connection, token })),
};

export async function openDirect(
  platform: DirectPlatform,
  input: DirectInput,
  connect = connectDirect,
): Promise<ChannelSession> {
  const spec = DIRECT_PLATFORMS[platform];
  const account = input.accountId!;
  const ctx = new Context();
  const queue: ChannelMessage[] = [];
  const chats = new Map<string, string>();
  const recent: string[] = input.cursor ? JSON.parse(input.cursor) : [];
  let failure: Error | undefined;
  let closed = false;
  let socket: WebSocket | undefined;
  const ready = Promise.withResolvers<void>();
  function fail(error?: unknown) {
    if (failure || closed) return;
    failure =
      error instanceof ChannelAuthError
        ? error
        : new Error(spec.name + " connection interrupted");
    ready.resolve();
  }
  async function ws(url: string, headers: Record<string, string>) {
    const raw = await connect(platform, url, headers, input);
    if (closed) {
      raw.close();
      throw new Error("Stopped");
    }
    socket = raw;
    raw.binaryType = "arraybuffer";
    raw.addEventListener("close", fail);
    raw.addEventListener("error", fail);
    return raw;
  }
  ctx.set("http", directHttp(platform, input, ws, fail));
  const bot = bots[platform](ctx, account, input.token);
  // Adapter debug output can contain complete events, access tokens and signed URLs.
  bot.logger = Object.assign(Object.create(bot.logger), { level: 0 });
  const stream = bot.adapter as unknown as Stream;
  function clearTimers() {
    clearTimeout(stream._ping);
    clearInterval(stream._heartbeat);
    if (bot instanceof LarkBot) clearTimeout(bot._refresher);
  }
  function close() {
    if (closed) return;
    fail();
    closed = true;
    input.signal?.removeEventListener("abort", close);
    clearTimers();
    socket?.close();
    void ctx.stop();
  }
  stream.connect = async () => {
    try {
      const raw = await stream.prepare();
      raw.addEventListener("open", () => {
        if (closed) return;
        // Forward just the socket methods the adapters consume, catching async decoder errors.
        stream.socket = {
          send: raw.send.bind(raw),
          close: raw.close.bind(raw),
          addEventListener(
            type: string,
            listener: (event: Event) => Promise<void>,
          ) {
            raw.addEventListener(type, (event) => {
              if (closed) return;
              void Promise.resolve(listener(event))
                .catch(fail)
                .finally(() => {
                  if (closed) clearTimers();
                });
            });
          },
        } as WebSocket;
        void stream
          .accept()
          .then(() => {
            if (bot instanceof LarkBot) ready.resolve();
          })
          .catch(fail)
          .finally(() => {
            if (closed) clearTimers();
          });
      });
    } catch (error) {
      fail(error);
    }
  };
  ctx.on("bot-status-updated", () => {
    if (bot instanceof KookBot && bot.selfId) {
      if (bot.selfId !== account)
        fail(new ChannelAuthError("KOOK Bot ID does not match this token."));
      else ready.resolve();
    }
  });
  // Stop the framework's command middleware. Only ChannelService may act on a message.
  ctx.middleware(() => {}, true);
  ctx.on("message-created", (session) => {
    if (
      closed ||
      failure ||
      !session.isDirect ||
      !session.messageId ||
      !session.channelId ||
      !session.userId ||
      session.userId === bot.selfId
    )
      return;
    const senderId = session.userId;
    if (!spec.sender.test(senderId)) return;
    let text: string;
    if (platform === "feishu") {
      const event = session.lark;
      if (
        event.type !== "im.message.receive_v1" ||
        event.event.sender.sender_type !== "user" ||
        event.event.message.message_type !== "text" ||
        event.event.message.chat_type !== "p2p" ||
        event.header.app_id !== account
      )
        return;
      text = JSON.parse(event.event.message.content).text;
    } else {
      const event = session.kook;
      if (
        !event ||
        event.channel_type !== "PERSON" ||
        event.author_id !== senderId ||
        event.target_id !== account ||
        event.extra.author.bot ||
        ![1, 9].includes(event.type)
      )
        return;
      text =
        event.type === 9
          ? (event.extra.kmarkdown?.raw_content ?? event.content)
          : event.content;
    }
    if (typeof text !== "string" || !text.trim()) return;
    const id = session.messageId;
    if (recent.includes(id)) return;
    if (queue.length >= 256) {
      fail();
      return;
    }
    recent.push(id);
    if (recent.length > 128) recent.shift();
    if (input.allowed?.(senderId)) chats.set(senderId, session.channelId);
    const match = /^\/(\w{1,32})(?:\s([\s\S]*))?$/.exec(text.trim());
    queue.push({
      kind: "message",
      id,
      cursor: JSON.stringify(recent),
      senderId,
      senderName: session.event.user?.name ?? senderId,
      text,
      ...(match
        ? {
            command: {
              name: match[1]!.toLowerCase(),
              args: (match[2] ?? "").trim(),
            },
          }
        : {}),
    });
  });
  const deadline = setTimeout(fail, 30000);
  input.signal?.addEventListener("abort", close, { once: true });
  try {
    input.signal?.throwIfAborted();
    await ctx.start();
    await ready.promise;
    if (failure) throw failure;
    if (!bot.selfId) throw new Error("Missing bot identity");
  } catch (error) {
    close();
    throw error;
  } finally {
    clearTimeout(deadline);
  }
  return {
    close,
    kind: "poll",
    baseline: async () => "[]",
    poll: async (cursor) => {
      if (!queue.length && failure) throw failure;
      const events = queue.splice(0);
      return { events, cursor: events.at(-1)?.cursor ?? cursor };
    },
    setCommands: async () => {},
    answer: async () => {},
    clearButtons: async () => {},
    send: async (to, text, buttons, chat) => {
      if (closed || failure || buttons?.length || chat || !input.allowed?.(to))
        throw new Error(
          spec.name + " direct text only. Check allowed senders.",
        );
      const original = chats.get(to);
      try {
        if (bot instanceof LarkBot) {
          await bot.internal.im.message.create(
            {
              receive_id: original ?? to,
              msg_type: "text",
              content: JSON.stringify({ text }),
            },
            { receive_id_type: original ? "chat_id" : "open_id" },
          );
        } else {
          await bot.internal.createDirectMessage({
            ...(original ? { chat_code: original } : { target_id: to }),
            type: 1,
            content: text,
          });
        }
      } catch {
        throw new Error(
          spec.name + " could not send the message. Check bot permissions.",
        );
      }
    },
  };
}
