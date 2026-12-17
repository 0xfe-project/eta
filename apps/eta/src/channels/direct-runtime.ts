/** One isolated context per channel. Eta owns retries, permissions and command dispatch. */
import type { DirectPlatform } from "@eta/client-contracts";
import type { ChannelSession } from "./adapter";
import type { DirectInput } from "./direct";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { Context, Universal } from "@koishijs/core";
import { KookBot } from "@satorijs/adapter-kook";
import { LarkBot } from "@satorijs/adapter-lark";
import { QQBot } from "@satorijs/adapter-qq";
import { SlackBot } from "@satorijs/adapter-slack";
import { ChannelAuthError } from "./adapter";
import { directInbox } from "./direct-inbox";
import { connectDirect, directHttp } from "./direct-network";
import { qqEvent, qqHeartbeat, qqReply } from "./qq";
import { slackEvents } from "./slack";
import { openWeCom } from "./wecom";

// The Satori plugins install a WsClient. Its default connect() retries independently and
// doesn't await async frame handlers. Let the reader observe those failures instead.
interface Stream {
  socket?: WebSocket;
  prepare: () => Promise<WebSocket>;
  accept: () => Promise<void>;
  connect: () => Promise<void>;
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
  qq: (ctx: Context, account: string, secret: string) =>
    new QQBot(
      ctx,
      QQBot.Config({
        ...connection,
        protocol: "websocket",
        id: account,
        secret,
        type: "public",
        intents: 1 << 25,
        retryWhen: [],
        manualAcknowledge: false,
        uploadThreshold: 3000000,
        markdownVerifyImage: false,
      }),
    ),
  slack: (ctx: Context, _account: string, secret: string) => {
    const [token, botToken] = secret.split(":");
    return new SlackBot(
      ctx,
      SlackBot.Config({ ...connection, token, botToken }),
    );
  },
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
  switch (platform) {
    case "wecom":
      return openWeCom(input, connect);
    case "slack":
    case "qq":
    case "feishu":
    case "kook":
      return openSatori(platform, input, connect);
  }
}

async function openSatori(
  platform: keyof typeof bots,
  input: DirectInput,
  connect: typeof connectDirect,
): Promise<ChannelSession> {
  const spec = DIRECT_PLATFORMS[platform];
  const account = input.accountId!;
  const ctx = new Context();
  const chats = new Map<string, string>();
  let failure: Error | undefined;
  const inbox = directInbox(platform, input, () => failure, fail);
  let closed = false;
  let socket: WebSocket | undefined;
  const ready = Promise.withResolvers<void>();
  function fail(error?: unknown) {
    if (failure || closed) return;
    failure =
      error instanceof ChannelAuthError
        ? error
        : new Error(`${spec.name} connection interrupted`);
    ready.resolve();
  }
  async function ws(url: string, headers: Record<string, string>) {
    if (failure) throw failure;
    const raw = await connect(platform, url, headers, input);
    if (closed) {
      raw.close();
      throw new Error("Stopped");
    }
    socket = raw;
    raw.binaryType = "arraybuffer";
    raw.addEventListener("close", (event) => {
      if (platform === "qq" && [4004, 4013, 4014].includes(event.code))
        fail(
          new ChannelAuthError("QQ rejected the credentials or C2C intent."),
        );
      else fail();
    });
    raw.addEventListener("error", fail);
    return raw;
  }
  ctx.set("http", directHttp(platform, input, ws, fail));
  const bot = bots[platform](ctx, account, input.token);
  if (bot instanceof QQBot) {
    // The plugin uses ctx.bots on stop, before Cordis disposes that service.
    const stop = bot.stop.bind(bot);
    let stopping: Promise<void> | undefined;
    bot.stop = () => (stopping ??= stop());
    // QQ schedules refreshes without awaiting them. Report refresh failures to the reader.
    const refresh = bot._ensureAccessToken.bind(bot);
    bot._ensureAccessToken = async () => {
      try {
        await refresh();
      } catch (error) {
        fail(error);
        if (!socket) throw error;
      }
      if (closed)
        clearTimeout(
          (bot as unknown as { _timer: ReturnType<typeof setTimeout> })._timer,
        );
    };
  }
  const slack = bot instanceof SlackBot ? slackEvents(bot, account) : undefined;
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
    if (bot instanceof QQBot) void bot.stop().finally(() => ctx.stop());
    else void ctx.stop();
  }
  stream.connect = async () => {
    try {
      const raw = await stream.prepare();
      raw.addEventListener("open", () => {
        if (closed) return;
        // Forward just the socket methods the adapters consume, catching async decoder errors.
        stream.socket = {
          send:
            platform === "qq"
              ? (data: string) => raw.send(qqHeartbeat(data))
              : raw.send.bind(raw),
          close: raw.close.bind(raw),
          addEventListener(
            type: string,
            listener: (event: Event) => Promise<void>,
          ) {
            raw.addEventListener(type, (event) => {
              if (closed) return;
              void Promise.resolve()
                .then(() => {
                  if (type !== "message") return listener(event);
                  if (platform === "qq")
                    return listener(qqEvent(event as MessageEvent));
                  if (slack)
                    return listener(slack.frame(event as MessageEvent));
                  return listener(event);
                })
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
    if (bot.status !== Universal.Status.ONLINE) return;
    if (bot instanceof QQBot || bot instanceof SlackBot) ready.resolve();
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
    if (bot instanceof QQBot) {
      const event = session.qq;
      if (
        !event ||
        !("t" in event) ||
        event.t !== "C2C_MESSAGE_CREATE" ||
        !event.d ||
        event.d.author.bot ||
        event.d.author.id !== senderId
      )
        return;
      inbox.receive(
        session.messageId,
        senderId,
        event.d.content,
        session.event.user?.name,
        qqReply(bot, senderId, session.messageId, session.timestamp),
      );
      return;
    }
    if (slack) {
      const message = slack.take(session.channelId, session.messageId);
      if (message?.event.user === senderId)
        inbox.receive(
          message.id,
          senderId,
          message.event.text,
          senderId,
          message.reply,
        );
      return;
    }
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
    } else if (platform === "kook") {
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
    } else return;
    if (
      inbox.receive(
        session.messageId,
        senderId,
        text,
        session.event.user?.name,
      ) &&
      input.allowed?.(senderId)
    )
      chats.set(senderId, session.channelId);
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
  if (platform === "qq" || platform === "slack")
    return { close, ...inbox.session, ...inbox.routed };
  return {
    close,
    ...inbox.session,
    send: async (to, text, buttons, chat) => {
      if (closed || failure || buttons?.length || chat || !input.allowed?.(to))
        throw new Error(
          `${spec.name} direct text only. Check allowed senders.`,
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
        } else if (bot instanceof KookBot) {
          await bot.internal.createDirectMessage({
            ...(original ? { chat_code: original } : { target_id: to }),
            type: 1,
            content: text,
          });
        }
      } catch {
        throw new Error(
          `${spec.name} could not send the message. Check bot permissions.`,
        );
      }
    },
  };
}
