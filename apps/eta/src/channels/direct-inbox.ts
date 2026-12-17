import type { DirectPlatform } from "@eta/client-contracts";
import type { ChannelMessage, ChannelSession } from "./adapter";
import type { DirectInput } from "./direct";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { ChannelAuthError, ChannelSenderNotReachableError } from "./adapter";

export interface Reply {
  available: () => boolean;
  send: (text: string) => Promise<void>;
}
/** The cursor is committed by ChannelService after each event, including denied senders. */
export function directInbox(
  platform: DirectPlatform,
  input: DirectInput,
  failure: () => Error | undefined,
  fail: (error?: unknown) => void,
) {
  const spec = DIRECT_PLATFORMS[platform];
  // The public reference is the message ID. Only this reader knows its reply context.
  const replies = new Map<string, { sender: string; reply: Reply }>();
  function route(sender: string, id?: string) {
    const entry =
      id === undefined
        ? Array.from(replies.values())
            .reverse()
            .find((item) => item.sender === sender)
        : replies.get(id);
    if (entry?.sender === sender && entry.reply.available()) return entry.reply;
  }
  const queue: ChannelMessage[] = [];
  const recent: string[] = input.cursor ? JSON.parse(input.cursor) : [];
  function receive(
    id: string,
    senderId: string,
    text: string,
    senderName = senderId,
    reply?: Reply,
  ) {
    if (!id || typeof id !== "string" || failure()) return;
    if (typeof text !== "string" || !text.trim()) return;

    if (recent.includes(id)) return;
    if (queue.length >= 256) {
      fail();
      return;
    }
    recent.push(id);
    if (recent.length > 128) recent.shift();

    // Slack consumes slash commands before they reach message.im.
    const typed =
      platform === "slack" ? text.trim().replace(/^!/, "/") : text.trim();
    const match = /^\/(\w{1,32})(?:\s([\s\S]*))?$/.exec(typed);
    queue.push({
      kind: "message",
      id,
      cursor: JSON.stringify(recent),
      senderId,
      senderName,
      ...(reply ? { chat: id } : {}),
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
    if (reply && input.allowed?.(senderId)) {
      replies.set(id, { sender: senderId, reply });
      if (replies.size > 256) replies.delete(replies.keys().next().value!);
    }
    return true;
  }
  const session: Omit<ChannelSession, "send"> = {
    kind: "poll",
    baseline: async () => "[]",
    poll: async (cursor) => {
      if (!queue.length) {
        const error = failure();
        if (error) throw error;
      }
      const events = queue.splice(0);
      return { events, cursor: events.at(-1)?.cursor ?? cursor };
    },
    setCommands: async () => {},
    answer: async () => {},
    clearButtons: async () => {},
  };
  const routed: Pick<ChannelSession, "send" | "canReach"> = {
    canReach: (to) => !failure() && !!route(to),
    async send(to, text, buttons, chat) {
      if (failure() || buttons?.length || !input.allowed?.(to))
        throw new Error(`${spec.name} requires an allowed direct recipient.`);
      const reply = route(to, chat);
      if (!reply)
        throw new ChannelSenderNotReachableError(
          `${spec.name} needs a new direct message before replying.`,
        );
      try {
        await reply.send(text);
      } catch (error) {
        if (error instanceof ChannelSenderNotReachableError) throw error;
        if (error instanceof ChannelAuthError) {
          fail(error);
          throw error;
        }
        throw new Error(
          `${spec.name} could not send the message. Check bot permissions.`,
        );
      }
    },
  };
  return { receive, session, routed };
}
