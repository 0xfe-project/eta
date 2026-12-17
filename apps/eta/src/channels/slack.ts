import type { SlackBot } from "@satorijs/adapter-slack";
import type { DirectInput } from "./direct";
import type { Command, Press, Reply, Route } from "./direct-inbox";
import { ChannelAuthError } from "./adapter";
import { media, mediaUrl } from "./direct-files";

interface SlackFrame {
  type: string;
  connection_info: { app_id: string };
  envelope_id?: string;
  payload: {
    type: string;
    api_app_id: string;
    team_id: string;
    event_id: string;
    event: {
      type: string;
      subtype?: string;
      bot_id?: string;
      user: string;
      channel_type: string;
      channel: string;
      ts: string;
      blocks?: unknown[];
      files?: {
        name: string;
        mimetype: string;
        size: number;
        url_private: string;
        url_private_download?: string;
      }[];
      thread_ts?: string;
      text: string;
    };
  };
}

// Slack's WsClient acknowledges envelopes and dispatches sessions, but drops the
// original event id, text and thread. Keep those only until message-created.
export function slackEvents(
  bot: Pick<SlackBot, "internal" | "config" | "selfId" | "request">,
  account: string,
  input: DirectInput,
  press: Press,
  command: Command,
) {
  const pending = new Map<string, SlackFrame["payload"]>();
  const rejected = () =>
    new ChannelAuthError("Slack tokens must belong to the configured App ID.");
  const authTest = bot.internal.authTest.bind(bot.internal);
  let team: string;
  bot.internal.authTest = async (token) => {
    const auth = await authTest(token);
    if (!auth.bot_id || !auth.user_id || !auth.team_id) throw rejected();
    const info = await bot.internal.botsInfo(token, { bot: auth.bot_id });
    if (info.bot?.app_id !== account) throw rejected();
    team = auth.team_id;
    return auth;
  };
  return {
    frame(raw: MessageEvent, socket: WebSocket) {
      const frame: SlackFrame = JSON.parse(raw.data);
      if (frame.type === "hello" && frame.connection_info.app_id !== account)
        throw rejected();
      if (frame.type === "disconnect")
        throw new Error("Slack requested reconnect");
      if (frame.type === "slash_commands") {
        socket.send(JSON.stringify({ envelope_id: frame.envelope_id }));
        const p = frame.payload as typeof frame.payload & {
          command: string;
          channel_id: string;
          user_id: string;
          text: string;
        };
        if (
          frame.envelope_id &&
          p.command === "/eta" &&
          p.team_id === team &&
          p.api_app_id === account &&
          /^D[A-Z0-9]+$/.test(p.channel_id)
        )
          command(
            frame.envelope_id,
            p.user_id,
            `/${p.text.trim() || "menu"}`,
            p.channel_id,
          );
        return;
      }
      if (frame.type === "interactive") {
        socket.send(JSON.stringify({ envelope_id: frame.envelope_id }));
        const p = frame.payload as typeof frame.payload & {
          team: { id: string };
          channel: { id: string };
          message: { thread_ts?: string };
          user: { id: string };
          actions?: { value: string }[];
        };
        if (
          p.type === "block_actions" &&
          p.api_app_id === account &&
          p.team?.id === team &&
          /^D[A-Z0-9]+$/.test(p.channel?.id)
        )
          press(
            p.user.id,
            p.actions?.[0]?.value,
            p.channel.id,
            p.message?.thread_ts,
          );
        return;
      }
      if (frame.type !== "events_api") return raw;
      const { type, api_app_id, team_id, event } = frame.payload;
      if (
        type !== "event_callback" ||
        api_app_id !== account ||
        team_id !== team ||
        event.type !== "message" ||
        event.channel_type !== "im" ||
        !/^D[A-Z0-9]+$/.test(event.channel) ||
        event.bot_id ||
        (event.subtype && event.subtype !== "file_share") ||
        event.user === bot.selfId ||
        !event.ts
      ) {
        // Let WsClient acknowledge even an ignored envelope, without fetching its thread.
        frame.payload.event = { ...event, type: "ignored" };
      } else {
        if (!pending.has(`${event.channel}:${event.ts}`))
          pending.set(`${event.channel}:${event.ts}`, frame.payload);
        if (pending.size > 256) pending.delete(pending.keys().next().value!);
        // Satori expects blocks and looks up a quoted message if thread_ts is set.
        frame.payload = {
          ...frame.payload,
          event: {
            ...event,
            subtype: undefined,
            files: [],
            blocks: event.blocks ?? [],
            thread_ts: event.ts,
          },
        };
      }
      return new MessageEvent("message", { data: JSON.stringify(frame) });
    },
    take(channel: string, ts: string) {
      const key = `${channel}:${ts}`;
      const payload = pending.get(key);
      pending.delete(key);
      if (!payload) return;
      const { event, event_id: id } = payload;
      return {
        id,
        event,
        route: {
          room: channel,
          ...(event.thread_ts ? { thread: event.thread_ts } : {}),
        },
        files: event.files?.map((f) =>
          media(
            input.http,
            /^files\.slack\.com$/,
            () => f.url_private_download ?? f.url_private,
            f.name,
            f.mimetype,
            () => `Bearer ${bot.config.botToken}`,
            f.size,
          ),
        ),
      };
    },
    bind(_sender: string, _id: string, route: Route): Reply {
      const channel = route.room!;
      const thread = route.thread ? { thread_ts: route.thread } : {};
      const auth = `Bearer ${bot.config.botToken}`;
      return {
        available: () => true,
        async card(text, buttons) {
          const payload = {
            channel,
            text,
            ...thread,
            mrkdwn: false,
            blocks: [
              { type: "section", text: { type: "plain_text", text } },
              {
                type: "actions",
                elements: buttons.map((b) => ({
                  type: "button",
                  action_id: b.data,
                  value: b.data,
                  text: { type: "plain_text", text: b.label },
                })),
              },
            ],
          };
          await bot.internal.chatPostMessage(bot.config.botToken, {
            ...payload,
            blocks: JSON.stringify(payload.blocks),
          });
        },
        async rich(text) {
          const markup = text
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replace(/\*\*([^*\n]+)\*\*/g, "*$1*");
          await bot.internal.chatPostMessage(bot.config.botToken, {
            channel,
            text: markup,
            mrkdwn: true,
            unfurl_links: false,
            unfurl_media: false,
            ...thread,
          });
        },
        async send(text) {
          await bot.internal.chatPostMessage(bot.config.botToken, {
            channel,
            text,
            mrkdwn: false,
            unfurl_links: false,
            unfurl_media: false,
            ...thread,
          });
        },
        async file(file, caption) {
          const dm = channel.startsWith("D")
            ? channel
            : (
                await bot.request<{ channel: { id: string } }>(
                  "POST",
                  "/conversations.open",
                  { users: channel },
                )
              ).channel.id;
          if (!/^D[A-Z0-9]+$/.test(dm))
            throw new Error("Expected a private Slack channel");
          const data = await input.http(
            "https://slack.com/api/files.getUploadURLExternal",
            {
              method: "POST",
              headers: {
                Authorization: auth,
                "Content-Type": "application/x-www-form-urlencoded",
              },
              body: new URLSearchParams({
                filename: file.name,
                length: String(file.bytes.length),
              }).toString(),
            },
          );
          const upload = JSON.parse(data.text);
          if (!upload.ok || !upload.file_id)
            throw new Error("Slack upload unavailable");
          const bytes = await input.http(
            mediaUrl(upload.upload_url, /^files\.slack\.com$/),
            {
              method: "POST",
              headers: { "Content-Type": "application/octet-stream" },
              body: file.bytes,
            },
          );
          if (bytes.status !== 200) throw new Error("Slack upload failed");
          const result = await input.http(
            "https://slack.com/api/files.completeUploadExternal",
            {
              method: "POST",
              headers: {
                Authorization: auth,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                files: [{ id: upload.file_id, title: file.name }],
                channel_id: dm,
                initial_comment: caption,
                ...thread,
              }),
            },
          );
          if (!JSON.parse(result.text).ok)
            throw new Error("Slack share failed");
        },
      };
    },
  };
}
