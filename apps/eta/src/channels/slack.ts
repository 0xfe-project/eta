import type { SlackBot } from "@satorijs/adapter-slack";
import type { Reply } from "./direct-inbox";
import { ChannelAuthError } from "./adapter";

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
      thread_ts?: string;
      text: string;
    };
  };
}

// Slack's WsClient acknowledges envelopes and dispatches sessions, but drops the
// original event id, text and thread. Keep those only until message-created.
export function slackEvents(
  bot: Pick<SlackBot, "internal" | "config" | "selfId">,
  account: string,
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
    frame(raw: MessageEvent) {
      const frame: SlackFrame = JSON.parse(raw.data);
      if (frame.type === "hello" && frame.connection_info.app_id !== account)
        throw rejected();
      if (frame.type === "disconnect")
        throw new Error("Slack requested reconnect");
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
        event.subtype ||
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
          event: { ...event, blocks: event.blocks ?? [], thread_ts: event.ts },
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
      const reply: Reply = {
        available: () => true,
        async send(text) {
          await bot.internal.chatPostMessage(bot.config.botToken, {
            channel,
            text,
            mrkdwn: false,
            unfurl_links: false,
            unfurl_media: false,
            ...(event.thread_ts ? { thread_ts: event.thread_ts } : {}),
          });
        },
      };
      return { id, event, reply };
    },
  };
}
