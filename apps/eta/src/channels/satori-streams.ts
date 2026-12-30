import type { Context, Session } from "@koishijs/core";
import type { DirectInput } from "./direct";
import type { Files } from "./direct-files";
import type {
  Bind,
  Command,
  Lookup,
  Press,
  Reply,
  Route,
} from "./direct-inbox";
import { DingtalkBot } from "@satorijs/adapter-dingtalk";
import { KookBot } from "@satorijs/adapter-kook";
import { LarkBot } from "@satorijs/adapter-lark";
import { QQBot } from "@satorijs/adapter-qq";
import { SlackBot } from "@satorijs/adapter-slack";
import { ChannelAuthError } from "./adapter";
import { KookConnectionError } from "./direct";
import { formFor, media } from "./direct-files";
import { escapeMarkup } from "./direct-inbox";
import { FeishuContentError } from "./direct-network";
import { feishuFallback, feishuPost, feishuText } from "./feishu-markdown";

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
  ) =>
    | {
        id?: string;
        text: string;
        route: Route;
        files?: Files | undefined;
        transcript?: boolean;
      }
    | undefined;
  bind: Bind;
  lookup?: Lookup;
  push?: (sender: string) => Reply;
}
interface Options {
  press: Press;
  command: Command;
  input: DirectInput;
  ctx: Context;
  account: string;
  secret: string;
  closed: () => boolean;
  connected: () => boolean;
  onHello: () => void;
  fail: (error?: unknown) => void;
}
const connection = {
  protocol: "ws",
  retryTimes: 0,
  retryInterval: 0,
  retryLazy: 0,
} as const;

export function qqStream({
  press,
  input,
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
      intents: (1 << 25) | (1 << 26),
      retryWhen: [],
      manualAcknowledge: false,
      uploadThreshold: 3000000,
      markdownVerifyImage: false,
    }),
  );
  // The plugin uses ctx.bots on stop, before Cordis disposes that service.
  ctx.on("interaction/button", (session) => {
    const event = session.qq;
    if (
      session.isDirect &&
      event &&
      "t" in event &&
      event.t === "INTERACTION_CREATE" &&
      event.d?.chat_type === 2
    )
      press(event.d.user_openid, event.d.data.resolved.button_data);
  });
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
    push: (sender) => qqReply(bot, sender, "", {}, () => {}),
    lookup: async (sender) => ({
      avatar: `https://q.qlogo.cn/qqapp/${account}/${encodeURIComponent(sender)}/640`,
    }),
    frame: qqEvent,
    bind: (sender, id, route, save) => qqReply(bot, sender, id, route, save),
    outgoing: qqHeartbeat,
    beforeStop: () => bot.stop(),
    disconnect: (code) =>
      [4004, 4013, 4014].includes(code)
        ? new ChannelAuthError("QQ rejected the credentials or C2C intent.")
        : undefined,
    parse(session, senderId) {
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
        route: { expires: session.timestamp + 3600000 },
        files: event.d.attachments?.map((f) =>
          media(
            input.http,
            /(^|\.)(qq\.com|qpic\.cn|myqcloud\.com)$/,
            () => (f.url.startsWith("https://") ? f.url : `https://${f.url}`),
            f.filename,
            f.content_type.includes("/") ? f.content_type : undefined,
            undefined,
            f.size,
          ),
        ),
      };
    },
  };
}
export function slackStream({
  command,
  press,
  input,
  ctx,
  account,
  secret,
}: Options): StreamDriver {
  const [token, botToken] = secret.split(":");
  const bot = new SlackBot(
    ctx,
    SlackBot.Config({ ...connection, token, botToken }),
  );
  const slack = slackEvents(bot, account, input, press, command);
  return {
    bot,
    frame: slack.frame,
    bind: slack.bind,
    push: (sender) => slack.bind(sender, "", { room: sender }),
    async lookup(sender) {
      const u = await bot.getUser(sender);
      return { name: u.nickname || u.name, avatar: u.avatar };
    },
    parse(session, sender, id) {
      const message = slack.take(session.channelId!, id);
      if (message?.event.user === sender)
        return {
          id: message.id,
          text: message.event.text ?? "",
          route: message.route,
          files: message.files,
        };
    },
  };
}
export function feishuStream({
  command,
  press,
  input,
  ctx,
  account,
  secret,
}: Options): StreamDriver {
  const bot = new LarkBot(
    ctx,
    LarkBot.Config({ ...connection, appId: account, appSecret: secret }),
  );
  ctx.on("interaction/command", (session) => {
    const event = session.lark;
    if (
      event.type === "application.bot.menu_v6" &&
      event.header.app_id === account &&
      session.isDirect &&
      session.userId &&
      session.content
    ) {
      command(
        event.header.event_id,
        session.userId,
        `/${session.content.replace(/^\//, "")}`,
      );
      return;
    }
    if (
      session.isDirect &&
      event.type === "card.action.trigger" &&
      event.header.app_id === account
    )
      press(
        event.event.operator.open_id,
        event.event.action.value?.eta,
        event.event.context.open_chat_id,
      );
  });
  return {
    bot,
    bind: (to, _id, r) => reply(to, r.room),
    push: (to) => reply(to),
    lookup: (sender) => bot.getUser(sender),
    readyOnAccept: true,
    clear: () => clearTimeout(bot._refresher),
    parse(session) {
      const event = session.lark;
      if (
        event.type !== "im.message.receive_v1" ||
        event.event.sender.sender_type !== "user" ||
        !["text", "image", "file", "post"].includes(
          event.event.message.message_type,
        ) ||
        event.event.message.chat_type !== "p2p" ||
        event.header.app_id !== account
      )
        return;
      const m = event.event.message;
      const body = JSON.parse(m.content);
      const files: Files = [];
      const parts = m.message_type === "post" ? body.content.flat() : [body];
      for (const part of parts) {
        const key = part.image_key ?? part.file_key;
        if (!key) continue;
        const kind = part.image_key ? "image" : "file";
        files.push(
          media(
            input.http,
            /^open\.feishu\.cn$/,
            () =>
              `https://open.feishu.cn/open-apis/im/v1/messages/${encodeURIComponent(
                m.message_id,
              )}/resources/${encodeURIComponent(key)}?type=${kind}`,
            part.file_name ?? "",
            undefined,
            () => String(bot.http.config.headers!.Authorization),
          ),
        );
      }
      return {
        text: parts.map((p: { text?: string }) => p.text ?? "").join(""),
        files,
        route: { room: session.channelId! },
      };
    },
  };
  function reply(to: string, original?: string): Reply {
    async function post(
      msg_type: "text" | "file" | "image" | "interactive" | "post",
      body: object,
    ) {
      await bot.internal.im.message.create(
        { receive_id: original ?? to, msg_type, content: JSON.stringify(body) },
        { receive_id_type: original ? "chat_id" : "open_id" },
      );
    }
    return {
      available: () => true,
      async send(raw) {
        const text = feishuText(raw);
        const body = feishuPost(text);
        if (!body) return post("text", { text });
        try {
          await post("post", body);
        } catch (error) {
          if (!(error instanceof FeishuContentError)) throw error;
          await post("text", { text: feishuFallback(text) });
        }
      },
      card: (text, buttons) =>
        post("interactive", {
          elements: [
            { tag: "div", text: { tag: "plain_text", content: text } },
            {
              tag: "action",
              actions: buttons.map((b) => ({
                tag: "button",
                text: { tag: "plain_text", content: b.label },
                value: { _satori_type: "command", content: "eta", eta: b.data },
              })),
            },
          ],
        }),
      async file(file, caption) {
        const image = file.contentType.startsWith("image/");
        const form = image
          ? formFor(file, { image_type: "message" }, "image")
          : formFor(file, { file_type: "stream", file_name: file.name });
        const result = await bot.http.post<{
          data: { image_key?: string; file_key?: string };
        }>(image ? "/im/v1/images" : "/im/v1/files", form);
        await post(image ? "image" : "file", result.data);
        if (caption) await post("text", { text: feishuText(caption) });
      },
    };
  }
}

export function kookStream({
  onHello,
  press,
  input,
  ctx,
  account,
  secret,
}: Options): StreamDriver {
  const bot = new KookBot(
    ctx,
    KookBot.Config({ ...connection, token: secret }),
  );
  ctx.on("interaction/button", (session) => {
    if (session.isDirect && session.userId && session.channelId)
      press(session.userId, session.event.button?.id, session.channelId);
  });
  return {
    bot,
    bind: (to, _id, r) => reply(to, r.room),
    push: (to) => reply(to),
    // Satori drops type 4 before dispatch. Reuse its media decoder and preserve the attachment metadata.
    frame(event) {
      const packet = JSON.parse(event.data);
      // Satori starts login on every HELLO, including failures. Only pass a successful HELLO on.
      if (packet.s === 1) {
        const code = packet.d?.code;
        if (code === 40101 || code === 40102)
          throw new ChannelAuthError(
            "KOOK HELLO rejected authentication. Check the Bot Token.",
          );
        if (code === 40103) throw new KookConnectionError("expired");
        if (code !== 0) throw new KookConnectionError("hello");
        onHello();
      }
      if (
        packet.s === 0 &&
        packet.d?.type === 255 &&
        packet.d.extra?.type === "message_btn_click"
      ) {
        const body = packet.d.extra.body;
        if (
          body.channel_type !== "PERSON" ||
          !body.user_id ||
          packet.d.target_id !== account
        )
          return;
        body.author_id = body.user_id;
        return new MessageEvent("message", { data: JSON.stringify(packet) });
      }
      if (packet.s !== 0 || packet.d?.type !== 4) return event;
      packet.d.type = 2;
      return new MessageEvent("message", { data: JSON.stringify(packet) });
    },
    online() {
      if (!bot.selfId) throw new KookConnectionError("identity");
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
        ![1, 2, 4, 9].includes(event.type)
      )
        return;
      const a = event.extra.attachments;
      const route = { room: session.channelId! };
      if ([2, 4].includes(event.type))
        return {
          route,
          text: "",
          files: [
            media(
              input.http,
              /(^|\.)(kookapp\.cn|kookapp\.com|kaiheila\.cn)$/,
              () => a?.url ?? event.content,
              a?.name ?? "",
              a?.file_type?.includes("/") ? a.file_type : undefined,
              undefined,
              a?.size,
            ),
          ],
        };
      return {
        route,
        text:
          event.type === 9
            ? (event.extra.kmarkdown?.raw_content ?? event.content)
            : event.content,
      };
    },
  };
  function reply(to: string, original?: string): Reply {
    async function post(type: 1 | 2 | 4 | 9 | 10, content: string) {
      await bot.internal.createDirectMessage({
        ...(original ? { chat_code: original } : { target_id: to }),
        type,
        content,
      });
    }
    return {
      available: () => true,
      rich: (text) => post(9, text.replaceAll("(met)", "(met\\)")),
      send: (text) => post(1, text),
      card: (text, buttons) =>
        post(
          10,
          JSON.stringify([
            {
              type: "card",
              modules: [
                {
                  type: "section",
                  text: { type: "plain-text", content: text },
                },
                {
                  type: "action-group",
                  elements: buttons.map((b) => ({
                    type: "button",
                    click: "return-val",
                    value: b.data,
                    text: { type: "plain-text", content: b.label },
                  })),
                },
              ],
            },
          ]),
        ),
      async file(file, caption) {
        const result = await bot.http.post<{ data: { url: string } }>(
          "/asset/create",
          formFor(file),
        );
        await post(
          file.contentType.startsWith("image/") ? 2 : 4,
          result.data.url,
        );
        if (caption) await post(1, caption);
      },
    };
  }
}

export function dingStream({
  input,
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

  const pending = new Map<string, Files | string>();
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
    bind: (sender) => reply(sender),
    push: reply,
    frame(event, raw) {
      const frame = JSON.parse((event as MessageEvent).data);
      if (frame.type === "SYSTEM" && frame.headers.topic === "disconnect")
        throw new Error("Stream ended");
      if (frame.type === "CALLBACK") {
        const data = JSON.parse(frame.data);
        const corp = account.split(":")[1];
        if (
          data.msgtype === "audio" &&
          typeof data.content?.recognition === "string"
        ) {
          pending.set(data.msgId, data.content.recognition);
          if (pending.size > 256) pending.delete(pending.keys().next().value!);
          data.msgtype = "text";
          data.text = { content: " " };
          frame.data = JSON.stringify(data);
          event = new MessageEvent("message", { data: JSON.stringify(frame) });
        }
        if (
          frame.headers.topic !== "/v1.0/im/bot/messages/get" ||
          data.robotCode !== bot.config.appkey ||
          data.chatbotCorpId !== corp ||
          data.senderCorpId !== corp ||
          data.senderId === data.chatbotUserId ||
          data.conversationType !== "1" ||
          !(
            (data.msgtype === "text" &&
              typeof data.text?.content === "string") ||
            (["file", "picture"].includes(data.msgtype) &&
              data.content?.downloadCode)
          )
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
        if (data.msgtype !== "text") {
          const f = data.content;
          pending.set(data.msgId, [
            media(
              input.http,
              /(^|\.)(dingtalk\.com|dingtalkusercontent\.com|aliyuncs\.com|alicdn\.com)$/,
              () => bot.downloadFile(f.downloadCode),
              f.fileName ?? "",
              undefined,
              undefined,
              f.fileSize,
            ),
          ]);
          if (pending.size > 256) pending.delete(pending.keys().next().value!);
          // Avoid Satori's eager request for a signed download URL.
          frame.data = JSON.stringify({
            ...data,
            msgtype: "text",
            text: { content: " " },
          });
          return new MessageEvent("message", { data: JSON.stringify(frame) });
        }
      }
      return event;
    },
    parse(session, _sender, id) {
      const payload = pending.get(id);
      pending.delete(id);
      return {
        text:
          typeof payload === "string"
            ? payload
            : (session.elements ?? [])
                .map((element) => element.attrs.content)
                .join(""),
        route: {},
        transcript: typeof payload === "string",
        files: typeof payload === "string" ? undefined : payload,
      };
    },
  };
  function reply(senderId: string): Reply {
    async function post(msgKey: string, params: object) {
      const result = await bot.internal.batchSendOTO({
        robotCode: bot.config.appkey,
        userIds: [senderId],
        msgKey,
        msgParam: JSON.stringify(params),
      });
      if (!result.processQueryKey || result.invalidStaffIdList?.length)
        throw new Error("DingTalk rejected the recipient.");
    }
    return {
      available: () => true,
      rich: (text) =>
        post("sampleMarkdown", { title: "Eta", text: escapeMarkup(text) }),
      send: (content) => post("sampleText", { content }),
      async file(file, caption) {
        const image = file.contentType.startsWith("image/");
        const result = await bot.oldHttp.post<{ media_id: string }>(
          `/media/upload?${new URLSearchParams({
            access_token: bot.token,
            type: image ? "image" : "file",
          })}`,
          formFor(file, {}, "media"),
        );
        if (!result.media_id) throw new Error("DingTalk upload failed");
        if (image) await post("sampleImageMsg", { photoURL: result.media_id });
        else
          await post("sampleFile", {
            mediaId: result.media_id,
            fileName: file.name,
            fileType: file.name.split(".").pop(),
          });
        if (caption) await post("sampleText", { content: caption });
      },
    };
  }
}
