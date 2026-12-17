import type { Context, Session } from "@koishijs/core";
import type { Reply } from "./direct-inbox";
import { DingtalkBot } from "@satorijs/adapter-dingtalk";
import { KookBot } from "@satorijs/adapter-kook";
import { LarkBot } from "@satorijs/adapter-lark";
import { QQBot } from "@satorijs/adapter-qq";
import { SlackBot } from "@satorijs/adapter-slack";
import { ChannelAuthError } from "./adapter";

import { qqEvent, qqHeartbeat, qqReply } from "./qq";
import { slackEvents } from "./slack";

interface StreamDriver {
  bot: Pick<QQBot, "logger" | "selfId" | "status"> & { adapter: unknown };
  frame?: (event: MessageEvent, raw: WebSocket) => MessageEvent | undefined;
  outgoing?: (data: string) => string;
  disconnect?: (code: number) => Error | undefined;
  online?: () => boolean;
  readyOnAccept?: boolean;
  beforeStop?: () => Promise<void>;
  clear?: () => void;
  parse: (
    session: Session,
    senderId: string,
    messageId: string,
  ) => { id?: string; text: string; reply?: Reply } | undefined;
  send?: (to: string, text: string, original?: string) => Promise<void>;
}
interface Options {
  ctx: Context;
  account: string;
  secret: string;
  closed: () => boolean;
  connected: () => boolean;
  fail: (error?: unknown) => void;
}
const connection = {
  protocol: "ws",
  retryTimes: 0,
  retryInterval: 0,
  retryLazy: 0,
} as const;

export function qqStream({
  ctx,
  account,
  secret,
  closed,
  connected,
  fail,
}: Options): StreamDriver {
  const bot = new QQBot(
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
  );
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
      if (!connected()) throw error;
    }
    if (closed())
      clearTimeout(
        (bot as unknown as { _timer: ReturnType<typeof setTimeout> })._timer,
      );
  };

  return {
    bot,
    frame: qqEvent,
    outgoing: qqHeartbeat,
    beforeStop: () => bot.stop(),
    disconnect: (code) =>
      [4004, 4013, 4014].includes(code)
        ? new ChannelAuthError("QQ rejected the credentials or C2C intent.")
        : undefined,
    parse(session, senderId, id) {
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

      return {
        text: event.d.content,
        reply: qqReply(bot, senderId, id, session.timestamp),
      };
    },
  };
}
export function slackStream({ ctx, account, secret }: Options): StreamDriver {
  const [token, botToken] = secret.split(":");
  const bot = new SlackBot(
    ctx,
    SlackBot.Config({ ...connection, token, botToken }),
  );
  const slack = slackEvents(bot, account);
  return {
    bot,
    frame: slack.frame,
    parse(session, sender, id) {
      const message = slack.take(session.channelId!, id);
      if (message?.event.user === sender)
        return {
          id: message.id,
          text: message.event.text,
          reply: message.reply,
        };
    },
  };
}
export function feishuStream({ ctx, account, secret }: Options): StreamDriver {
  const bot = new LarkBot(
    ctx,
    LarkBot.Config({ ...connection, appId: account, appSecret: secret }),
  );
  return {
    bot,
    readyOnAccept: true,
    clear: () => clearTimeout(bot._refresher),
    parse(session) {
      const event = session.lark;
      if (
        event.type !== "im.message.receive_v1" ||
        event.event.sender.sender_type !== "user" ||
        event.event.message.message_type !== "text" ||
        event.event.message.chat_type !== "p2p" ||
        event.header.app_id !== account
      )
        return;
      return { text: JSON.parse(event.event.message.content).text };
    },
    async send(to, text, original) {
      await bot.internal.im.message.create(
        {
          receive_id: original ?? to,
          msg_type: "text",
          content: JSON.stringify({ text }),
        },
        { receive_id_type: original ? "chat_id" : "open_id" },
      );
    },
  };
}
export function kookStream({ ctx, account, secret }: Options): StreamDriver {
  const bot = new KookBot(
    ctx,
    KookBot.Config({ ...connection, token: secret }),
  );
  return {
    bot,
    online() {
      if (!bot.selfId) return false;
      if (bot.selfId !== account)
        throw new ChannelAuthError("KOOK Bot ID does not match this token.");
      return true;
    },
    parse(session, senderId) {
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
      return {
        text:
          event.type === 9
            ? (event.extra.kmarkdown?.raw_content ?? event.content)
            : event.content,
      };
    },
    async send(to, text, original) {
      await bot.internal.createDirectMessage({
        ...(original ? { chat_code: original } : { target_id: to }),
        type: 1,
        content: text,
      });
    },
  };
}
export function dingStream({
  ctx,
  account,
  secret,
  fail,
  connected,
  closed,
}: Options): StreamDriver {
  const bot = new DingtalkBot(
    ctx,
    DingtalkBot.Config({
      ...connection,
      api: {},
      oldApi: {},
      appkey: account.split(":")[0]!,
      secret,
    }),
  );
  // Stream authenticates the app key. Do not request the directory of other internal apps.
  bot.getLogin = async () => bot.toJSON();

  const clear = () =>
    clearTimeout(
      (bot as unknown as { refreshTokenTimer: ReturnType<typeof setTimeout> })
        .refreshTokenTimer,
    );
  const refresh = bot.refreshToken.bind(bot);
  bot.refreshToken = async () => {
    try {
      await refresh();
    } catch (error) {
      fail(error);
      if (!connected()) throw error;
    }
    if (closed()) clear();
  };
  return {
    bot,
    clear,
    frame(event, raw) {
      const frame = JSON.parse((event as MessageEvent).data);
      if (frame.type === "SYSTEM" && frame.headers.topic === "disconnect")
        throw new Error("Stream ended");
      if (frame.type === "CALLBACK") {
        const data = JSON.parse(frame.data);
        const corp = account.split(":")[1];
        if (
          frame.headers.topic !== "/v1.0/im/bot/messages/get" ||
          data.robotCode !== bot.config.appkey ||
          data.chatbotCorpId !== corp ||
          data.senderCorpId !== corp ||
          data.senderId === data.chatbotUserId ||
          data.conversationType !== "1" ||
          data.msgtype !== "text" ||
          typeof data.text?.content !== "string"
        ) {
          raw.send(
            JSON.stringify({
              code: 200,
              headers: {
                messageId: frame.headers.messageId,
                contentType: "application/json",
              },
              message: "OK",
              data: JSON.stringify({ response: {} }),
            }),
          );
          return;
        }
      }

      return event;
    },
    parse(session, senderId) {
      return {
        text: (session.elements ?? [])
          .map((element) => element.attrs.content)
          .join(""),
        reply: {
          available: () => true,
          async send(text) {
            const result = await bot.internal.batchSendOTO({
              robotCode: bot.config.appkey,
              userIds: [senderId],
              msgKey: "sampleText",
              msgParam: JSON.stringify({ content: text }),
            });
            if (!result.processQueryKey || result.invalidStaffIdList?.length)
              throw new Error("DingTalk rejected the recipient.");
          },
        },
      };
    },
  };
}
