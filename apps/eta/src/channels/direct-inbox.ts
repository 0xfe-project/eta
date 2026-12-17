import type { DirectPlatform } from "@eta/client-contracts";
import type { ChannelFile, ChannelMessage, ChannelSession } from "./adapter";
import type { DirectInput } from "./direct";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { ChannelAuthError, ChannelSenderNotReachableError } from "./adapter";

export interface Route {
  room?: string;
  thread?: string;
  endpoint?: string;
  expires?: number;
  count?: number;
}
export type Bind = (
  sender: string,
  id: string,
  route: Route,
  save: () => void,
) => Reply;
export interface Reply {
  file?: (file: ChannelFile, caption: string) => Promise<void>;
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
  let bind: Bind;
  let push: ((sender: string) => Reply) | undefined;
  function connect(factory: Bind, proactive?: (sender: string) => Reply) {
    bind = factory;
    push = proactive;
  }
  function route(sender: string, id?: string) {
    const entry =
      id === undefined
        ? Array.from(replies.values())
            .reverse()
            .find((item) => item.sender === sender)
        : replies.get(id);
    if (entry?.sender === sender && entry.reply.available()) return entry.reply;
    if (id === undefined && !entry) return push?.(sender);
  }
  const queue: ChannelMessage[] = [];
  const recent: string[] = input.cursor ? JSON.parse(input.cursor) : [];
  function receive(
    id: string,
    senderId: string,
    text: string,
    senderName = senderId,
    context: Route,
    files?: ChannelMessage["files"],
  ) {
    if (!id || typeof id !== "string" || failure()) return;
    if (typeof text !== "string" || (!text.trim() && !files?.length)) return;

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
      chat: id,
      files,
      text,
      ...(match && !files?.length
        ? {
            command: {
              name: match[1]!.toLowerCase(),
              args: (match[2] ?? "").trim(),
            },
          }
        : {}),
    });
    if (input.allowed?.(senderId)) {
      const reply = bind(senderId, id, context, () => {});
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
  const routed: Pick<ChannelSession, "send" | "canReach" | "sendFile"> = {
    canReach: (to) => !failure() && !!route(to),
    async sendFile(to, file, caption, chat) {
      if (failure() || !input.allowed?.(to))
        throw new Error("Direct recipient unavailable");
      const reply = route(to, chat);
      if (!reply?.file)
        throw new ChannelSenderNotReachableError(
          `${spec.name} cannot deliver this file.`,
        );
      try {
        await reply.file(file, caption);
      } catch {
        throw new Error(`${spec.name} could not deliver the attachment.`);
      }
    },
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
  if (platform === "line") delete routed.sendFile;
  return { receive, session, routed, connect };
}
