import type { DirectPlatform } from "@eta/client-contracts";
import type {
  ChannelButton,
  ChannelEvent,
  ChannelFile,
  ChannelMessage,
  ChannelSession,
} from "./adapter";
import type { DirectInput } from "./direct";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { ChannelAuthError, ChannelSenderNotReachableError } from "./adapter";
import { media } from "./direct-files";
import { FeishuContentError } from "./direct-network";

export function escapeMarkup(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
export interface Contact {
  name?: string | undefined;
  avatar?: string | undefined;
}
export type Lookup = (sender: string) => Promise<Contact>;
const avatars: Partial<Record<DirectPlatform, RegExp>> = {
  feishu: /(^|\.)(?:feishu\.cn|feishucdn\.com|larksuite\.com|byteimg\.com)$/,
  kook: /(^|\.)(?:kookapp\.cn|kookapp\.com|kaiheila\.cn)$/,
  qq: /^q\.qlogo\.cn$/,
  slack: /(^|\.)slack-edge\.com$/,
  line: /(^|\.)(?:line-scdn\.net|line-apps\.com)$/,
  dingtalk: /(^|\.)(?:alicdn\.com|dingtalk\.com)$/,
};
export type Command = (
  id: string,
  sender: string,
  text: string,
  room?: string,
) => void;
export type Press = (
  sender: string,
  value: unknown,
  room?: string,
  thread?: string,
) => void;
export interface Route {
  actions?: {
    nonce: string;
    values: string[];
    expires: number;
    thread?: string;
  }[];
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
  typing?: (active: boolean) => Promise<void>;
  card?: (text: string, buttons: ChannelButton[]) => Promise<void>;
  file?: (file: ChannelFile, caption: string) => Promise<void | "consent">;
  available: () => boolean;
  rich?: (text: string) => Promise<void>;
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
  // Only routing identifiers, deadlines and reservations survive the connection.
  // The credential table seals each sender's history under the channel ID.
  const contacts = new Map<string, Contact>();
  let lookup: Lookup | undefined;
  function profiles(load?: Lookup) {
    lookup = load;
  }
  const histories = new Map<string, Map<string, Route>>();
  let bind: Bind;
  let push: ((sender: string) => Reply) | undefined;
  function connect(factory: Bind, proactive?: (sender: string) => Reply) {
    bind = factory;
    push = proactive;
    for (const [sender, value] of input.contextTokens?.saved ?? []) {
      if (input.allowed?.(sender))
        histories.set(sender, new Map(JSON.parse(value)));
    }
  }
  function save(sender: string) {
    input.contextTokens?.save(
      sender,
      JSON.stringify([...histories.get(sender)!]),
    );
  }
  function route(sender: string, id?: string) {
    if (!input.allowed?.(sender) || failure()) return;
    const history = histories.get(sender);
    if (id === undefined && (!history?.size || platform === "qq"))
      return push?.(sender);
    if (!history) return;
    // Unsolicited messages have no thread. Never guess between private rooms.
    if (
      id === undefined &&
      new Set(Array.from(history.values(), (r) => r.room)).size > 1
    )
      return;
    const key = id ?? Array.from(history.keys()).at(-1)!;
    const route = history.get(key);
    if (!route) return;
    const context =
      id !== undefined
        ? route
        : platform === "slack"
          ? { room: route.room! }
          : platform === "whatsapp"
            ? {
                expires: Math.max(
                  ...Array.from(history.values(), (r) => r.expires ?? 0),
                ),
              }
            : route;
    const reply = bind(sender, id ?? "", context, () => save(sender));
    if (reply.available()) return reply;
  }
  const queue: ChannelEvent[] = [];
  let menu: ChannelButton[] = [];
  const showMenu = new Set<string>();
  const recent: string[] = input.cursor ? JSON.parse(input.cursor) : [];
  const press: Press = (senderId, value, room, thread) => {
    if (
      !input.allowed?.(senderId) ||
      failure() ||
      typeof value !== "string" ||
      queue.length >= 256
    )
      return;
    const match = /^([a-f0-9-]{36})\.(\d+)$/.exec(value);
    const history = histories.get(senderId);
    if (!match || !history) return;
    for (const [id, r] of history) {
      const action = r.actions?.find((a) => a.nonce === match[1]);
      const data = action?.values[Number(match[2])];
      if (
        !data ||
        !action ||
        Date.now() >= action.expires ||
        (room !== undefined && room !== r.room) ||
        action.thread !== thread
      )
        continue;
      r.actions = r.actions!.filter((a) => a !== action);
      save(senderId);
      if (data === "/pending" || data === "/help") {
        queue.push({
          kind: "message",
          id: value,
          senderId,
          senderName: senderId,
          text: data,
          chat: id,
          command: { name: data.slice(1), args: "" },
          cursor: JSON.stringify(recent),
        });
        return;
      }
      queue.push({
        kind: "callback",
        id: value,
        senderId,
        data,
        callbackId: JSON.stringify([senderId, id]),
        messageRef: value,
        cursor: JSON.stringify(recent),
      });
      return;
    }
  };
  async function indicate(
    sender: string,
    chat: string | undefined,
    active: boolean,
  ) {
    try {
      await route(sender, chat)?.typing?.(active);
    } catch {
      throw new Error(`${spec.name} typing indicator unavailable`);
    }
  }
  function receive(
    id: string,
    senderId: string,
    text: string,
    senderName = senderId,
    context: Route,
    files?: ChannelMessage["files"],
    avatar?: string,
    transcript = false,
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
    const match = !transcript && /^\/(\w{1,32})(?:\s([\s\S]*))?$/.exec(typed);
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
      if (
        match &&
        (match[1] === "menu" ||
          ((platform === "line" || platform === "whatsapp") &&
            match[1] === "help"))
      ) {
        showMenu.add(id);
        if (showMenu.size > 256)
          showMenu.delete(showMenu.values().next().value!);
      }
      if (senderName !== senderId || avatar)
        contacts.set(senderId, {
          name: senderName === senderId ? undefined : senderName,
          avatar,
        });
      const history = histories.get(senderId) ?? new Map<string, Route>();
      histories.set(senderId, history);
      if (!history.has(id)) history.set(id, context);
      // Keep 256 recent references plus at most 256 older open tasks or decisions.
      // Retain the original object so expiry and passive reply counts never reset.
      if (history.size > 256) {
        const pinned = input.retainedChats?.(senderId);
        const older = Array.from(history.keys()).slice(0, -256);
        for (const key of older) {
          const actions = history.get(key)?.actions;
          if (
            !pinned?.has(key) &&
            !actions?.some(
              (a) =>
                a.expires > Date.now() &&
                a.values.some((v) => /^[dqo]:/.test(v)),
            )
          )
            history.delete(key);
        }
        if (history.size > 512)
          history.delete(older.find((k) => !pinned?.has(k)) ?? older[0]!);
      }
      save(senderId);
    }
    return true;
  }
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
        return await reply.file(file, caption);
      } catch {
        throw new Error(`${spec.name} could not deliver the attachment.`);
      }
    },
    async send(to, text, buttons, chat) {
      if (failure() || !input.allowed?.(to))
        throw new Error(`${spec.name} requires an allowed direct recipient.`);
      const reply = route(to, chat);
      if (!reply)
        throw new ChannelSenderNotReachableError(
          `${spec.name} needs a new direct message before replying.`,
        );
      try {
        const history = histories.get(to);
        const ref = history?.get(chat ?? Array.from(history.keys()).at(-1)!);
        const flat = chat && showMenu.delete(chat) ? menu : buttons?.flat();
        if (flat?.length && reply.card && ref) {
          const action = {
            nonce: crypto.randomUUID(),
            values: flat.map((b) => b.data),
            expires: Date.now() + 86400000,
            ...(platform === "slack" && chat && ref.thread
              ? { thread: ref.thread }
              : {}),
          };
          ref.actions = [
            ...(ref.actions ?? [])
              .filter((a) => a.expires > Date.now())
              .slice(-31),
            action,
          ];
          save(to);
          try {
            await reply.card(
              text,
              flat.map((b, i) => ({
                label: b.label,
                data: `${action.nonce}.${i}`,
              })),
            );
            return;
          } catch (error) {
            ref.actions = ref.actions.filter((a) => a !== action);
            save(to);
            if (error instanceof ChannelAuthError) throw error;
            if (platform === "feishu" && !(error instanceof FeishuContentError))
              throw error;
          }
        }
        if (reply.rich && /\*\*[^*\n]+\*\*/.test(text)) {
          try {
            await reply.rich(text);
            return;
          } catch (error) {
            if (error instanceof ChannelAuthError) throw error;
          }
        }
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
    async profile(sender, limit) {
      if (!input.allowed?.(sender) || failure()) return {};
      const known = contacts.get(sender);
      let user: Contact | undefined;
      try {
        user = await lookup?.(sender);
      } catch {
        input.warn(
          `${spec.name} profile unavailable. Check profile permissions.`,
        );
      }
      const name = user?.name || known?.name;
      const avatar = user?.avatar || known?.avatar;
      const hosts = avatars[platform];
      if (!avatar || !hosts || !input.allowed?.(sender)) return { name };
      try {
        const image = await media(
          input.http,
          hosts,
          () => avatar,
          "avatar",
        )(limit);
        if (/^image\/(?:jpeg|png|gif|webp)$/.test(image.contentType))
          return { name, image };
      } catch {
        input.warn(`${spec.name} avatar unavailable.`);
      }
      return { name };
    },
    setCommands: async (commands) => {
      menu = commands
        .filter((c) => c.name === "help" || c.name === "pending")
        .map((c) => ({ label: `/${c.name}`, data: `/${c.name}` }));
    },
    ...(spec.typing
      ? {
          typing: (to: string, chat?: string) => indicate(to, chat, true),
          stopTyping: (to: string, chat?: string) => indicate(to, chat, false),
        }
      : {}),
    answer: async (ref, text) => {
      const [sender, id] = JSON.parse(ref);
      if (text) await routed.send(sender, text, undefined, id);
    },
    clearButtons: async () => {},
  };
  if (spec.outboundMedia === "none") delete routed.sendFile;
  const command: Command = (id, sender, text, room) => {
    if (!spec.sender.test(sender) || !/^\/\w{1,32}(?:\s|$)/.test(text)) return;
    receive(id, sender, text, sender, room ? { room } : {});
  };
  return { receive, session, routed, connect, press, profiles, command };
}
