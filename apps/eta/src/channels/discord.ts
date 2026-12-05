/**
 * Discord adapter: reads a bot's direct messages and button presses from the Gateway, a WebSocket
 * Discord pushes events through, and talks back with the REST API.
 *
 * - REST cannot list direct messages, so the session keeps the Gateway open and queues what arrives.
 *   `poll` waits for the queue like a long poll, which lets the service's reader loop, its backoff and
 *   its read position serve this platform unchanged. The read position is the newest message or
 *   interaction id (a snowflake, so ids compare as numbers). The Gateway does not replay what came
 *   while no session was connected, so `baseline` has no backlog to drop.
 * - One intent is asked for: `DIRECT_MESSAGES`, a standard one. `MESSAGE_CONTENT` is privileged, but
 *   Discord gives a bot the content of the direct messages sent to it without it, so nothing has to
 *   be switched on in the Developer Portal. Guild messages are not asked for and, if one comes
 *   anyway, left out here, as anything from a bot (this one included).
 * - With `guilds` on, `GUILD_MESSAGES` and the privileged `MESSAGE_CONTENT` are asked for too, so the
 *   bot also reads the server channels it is in. Only a message that mentions the bot is read (the
 *   mention is cut from its text); the rest of a server's talk is left out before the allow list
 *   sees it. Its `chat` is the channel. The reply text, a command's reply, buttons, typing and an
 *   agent's files go to that channel; `mirror`, `post_in_group` and a new draft's prompt
 *   (`announce`) stay with the direct chat. A server's
 *   slash command and button press are read as in a direct chat. Discord closes the connection
 *   with 4014 while Message Content Intent is off in the Developer Portal: that is told as such,
 *   and the session ends (the service connects again after its backoff).
 * - The connection heartbeats, and resumes (same session, nothing missed) after a lost connection,
 *   a Reconnect or a missed heartbeat ack; a session Discord will not resume is identified again.
 *   Three tries in a row that never reach ready, a close code Discord marks as not to reconnect
 *   after, or a first connection that fails, end the session: the service opens a new one after its
 *   backoff. Code 4004 is a wrong token, which is the service's "enter the token again".
 * - A direct chat has a channel id of its own, not the user's id. The user's id is the sender id (it
 *   is what the allowlist holds); the channel is learned from what the user wrote, or opened with
 *   `POST /users/@me/channels` when the bot speaks first.
 * - A button is a legacy message component (`custom_id` carries the button's data). A press arrives as
 *   an interaction. `answer` answers it with callback type 7, which edits the message the button
 *   sits on to have no buttons (the host's HTTP client has no PATCH, so that is the way to take them
 *   off), and shows the toast as an ephemeral follow-up. Discord wants the first answer within 3
 *   seconds of the press; a press decided later keeps its buttons, and the service warns.
 * - The command menu is set on every connect with `PUT /applications/{id}/commands`, which replaces
 *   ALL the global commands of the application: a bot token that another program uses as well loses
 *   that program's commands. Each command is for direct chats only (`contexts: [1]`) and has one
 *   optional text box, where the words after the command go. A command typed as text (`/pending`)
 *   still reads as before. Picking one from the menu arrives as an interaction (type 2); the
 *   service answers it with a short note only the sender sees (callback type 4), because Discord
 *   wants an answer within 3 seconds, and the real reply goes as a message. A menu that cannot be
 *   set is warned about and the connection stays: the typed commands work without it.
 * - Errors this file makes never carry a request URL: an interaction's token is in its URL.
 */
import type {
  ChannelButton,
  ChannelCallback,
  ChannelCommand,
  ChannelEvent,
  ChannelHttp,
  ChannelImage,
  ChannelMessage,
  ChannelPoll,
} from "@eta/plugin-sdk";
import type { ChannelAdapter } from "./adapter";
import process from "node:process";
import {
  ChannelAuthError,
  ChannelFileUnavailableError,
  ChannelRateLimitedError,
} from "./adapter";

const API = "https://discord.com/api/v10";
const CDN = "https://cdn.discordapp.com";
const USER_AGENT = "DiscordBot (https://github.com/0xfe-project/eta, 1)";
/** Where Discord's Gateway lives: the address it gives is not followed anywhere else. */
const GATEWAY_HOST = /^(?:[\w-]+\.)*discord\.gg$/;
/** What Discord allows a command to be called (lowercase, 1 to 32 characters), from its documentation. */
const COMMAND_NAME = /^[-_\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u;
/** The longest description of a command or its option. */
const MAX_COMMAND_DESCRIPTION = 100;
/** Starts the callback id of a menu command, to tell it from a button's: the two are answered differently. */
const COMMAND_CALLBACK = "command:";
/** `DIRECT_MESSAGES`. */
const DIRECT_MESSAGES = 1 << 12;
/** `GUILD_MESSAGES`: with `guilds` on. */
const GUILD_MESSAGES = 1 << 9;
/** `MESSAGE_CONTENT`, privileged: with `guilds` on; it must be switched on in the Developer Portal. */
const MESSAGE_CONTENT = 1 << 15;
/** The `contexts` of a command: 0 is a server, 1 a direct chat with the bot. */
const GUILD_CONTEXT = 0;
const BOT_DM_CONTEXT = 1;
const DEFAULT_LONG_POLL_MS = 25_000;
const DEFAULT_RECONNECT_DELAY_MS = 1_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;
/** Tries in a row to connect again that may fail before the session is given up. */
const MAX_RECONNECTS = 3;
/** The deadline of one "typing" mark: it lasts 10 seconds, so a late one is worth nothing. */
const TYPING_TIMEOUT_MS = 10_000;
/** An upload takes longer than the usual request. */
const UPLOAD_TIMEOUT_MS = 5 * 60_000;
/** The most characters one message holds. */
const MAX_TEXT = 2000;
/** The most a request that sends a file may hold. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_LABEL = 80;
/** A message holds 5 rows of at most 5 buttons. */
const MAX_ROWS = 5;
const MAX_PER_ROW = 5;
/** Three parts, base64url, joined by dots: the id of the bot, a time, a signature. */
const TOKEN_FORMAT = /^[\w-]{15,}\.[\w-]{4,}\.[\w-]{20,}$/;
/** A snowflake. */
const SENDER_FORMAT = /^\d{17,20}$/;
/** `/name` and what follows it. */
const COMMAND_FORMAT = /^\/(\w{1,32})(?:\s([\s\S]*))?$/;

const OP_DISPATCH = 0;
const OP_HEARTBEAT = 1;
const OP_IDENTIFY = 2;
const OP_RESUME = 6;
const OP_RECONNECT = 7;
const OP_INVALID_SESSION = 9;
const OP_HELLO = 10;
const OP_HEARTBEAT_ACK = 11;
/** Close codes after which connecting again cannot help, and what each means (4004 is told apart). */
const FATAL_CLOSES = new Map([
  [4010, "invalid shard"],
  [4011, "sharding required"],
  [4012, "invalid API version"],
  [4013, "invalid intents"],
  [4014, "disallowed intents"],
]);

/** What the adapter needs of a WebSocket; the one Bun has is one (see `connect`). */
export interface DiscordSocket {
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  send: (data: string) => void;
  close: (code?: number) => void;
}

export interface DiscordOptions {
  /** Test only: another way to open the Gateway's WebSocket. */
  connect?: ((url: string) => DiscordSocket) | undefined;
  /** How long `poll` waits for an event before it answers with none. */
  longPollMs?: number | undefined;
  /** The wait before connecting again after a lost connection. */
  reconnectDelayMs?: number | undefined;
  /** How long a new connection may take to be ready. */
  connectTimeoutMs?: number | undefined;
}

interface DiscordUser {
  id: string;
  username?: string;
  global_name?: string | null;
  avatar?: string | null;
  bot?: boolean;
}

interface DiscordMessage {
  id: string;
  channel_id: string;
  guild_id?: string;
  /** 0 is a message, 19 a reply; the rest are what Discord itself writes (a pin, a join). */
  type?: number;
  content?: string;
  author: DiscordUser;
  /** The users the message mentions (a reply to the bot's message counts). */
  mentions?: { id: string }[];
  /** In a server: what the author is called there (the `user` is the message's `author`). */
  member?: { nick?: string | null };
  attachments?: {
    filename: string;
    content_type?: string;
    size?: number;
    url: string;
  }[];
}

interface DiscordInteraction {
  id: string;
  token: string;
  /** 2 is a command from the menu, 3 a press of a message component. */
  type: number;
  channel_id?: string;
  guild_id?: string;
  user?: DiscordUser;
  member?: { user?: DiscordUser; nick?: string | null };
  data?: {
    custom_id?: string;
    name?: string;
    options?: { name: string; type: number; value?: unknown }[];
  };
  message?: { id: string };
}

interface Payload {
  op: number;
  d?: unknown;
  s?: number | null;
  t?: string | null;
}

interface DiscordReady {
  session_id: string;
  resume_gateway_url: string;
  user: { id: string };
  application: { id: string };
}

/** A REST answer that says no (the part of `call` that is not a wrong token or a rate limit). */
class DiscordApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "DiscordApiError";
    this.status = status;
  }
}

export function createDiscordAdapter(
  options: DiscordOptions = {},
): ChannelAdapter {
  const longPollMs = options.longPollMs ?? DEFAULT_LONG_POLL_MS;
  const connect =
    options.connect ??
    ((url: string) => new WebSocket(url) as unknown as DiscordSocket);
  return {
    platform: "discord",
    name: "Discord",
    maxText: MAX_TEXT,
    // The most global chat input commands an application has.
    maxCommands: 100,
    parseToken: (raw) => {
      const token = raw.trim();
      // The message never repeats the token.
      if (!TOKEN_FORMAT.test(token))
        throw new Error(
          "The token is not a Discord bot token (the Bot page of the application: three parts joined by dots)",
        );
      return token;
    },
    parseSender: (raw) => {
      const id = raw.trim();
      if (!SENDER_FORMAT.test(id))
        throw new Error(
          `Sender "${id}" is not a Discord user id (17 to 20 digits)`,
        );
      return id;
    },
    // A user whose avatar is not set has the default one, which is not a picture of them.
    avatar: async ({ token, http, senderId, maxBytes }) => {
      const user = await userOf(http, token, senderId);
      if (user?.avatar === undefined || user.avatar === null) return undefined;
      const response = await http(
        `${CDN}/avatars/${senderId}/${user.avatar}.png?size=64`,
        { method: "GET", maxBytes },
      );
      if (response.status !== 200)
        throw new Error(
          `Discord avatar download failed (HTTP ${response.status})`,
        );
      return { contentType: "image/png", bytes: response.bytes };
    },
    displayName: async ({ token, http, senderId }) => {
      const user = await userOf(http, token, senderId);
      const name = user?.global_name ?? user?.username;
      return name === undefined || name === "" ? undefined : name;
    },
    guilds: true,
    open: async ({ token, http, warn, guilds = false }) => {
      const lookup = await call<{ url: string }>(
        http,
        token,
        "Gateway lookup",
        "GET",
        "/gateway/bot",
      );
      const queue: ChannelEvent[] = [];
      /** The direct chat of each user the bot has met in this session. */
      const chats = new Map<string, string>();
      let failure: Error | undefined;
      let wake: (() => void) | undefined;
      let closed = false;
      const push = (event: ChannelEvent, channelId: string | undefined) => {
        if (channelId !== undefined) chats.set(event.senderId, channelId);
        queue.push(event);
        wake?.();
      };
      const gateway = await startGateway({
        token,
        url: gatewayUrl(lookup.url),
        connect,
        reconnectDelayMs:
          options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS,
        connectTimeoutMs:
          options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
        guilds,
        dispatch: (type, data, botId) => {
          // A server channel is not a direct chat: it is never what `chatOf` finds for the user.
          if (type === "MESSAGE_CREATE") {
            const message = data as DiscordMessage;
            const event = messageOf(message, http, guilds ? botId : undefined);
            if (event !== undefined)
              push(
                event,
                message.guild_id === undefined ? message.channel_id : undefined,
              );
          } else if (type === "INTERACTION_CREATE") {
            const press = data as DiscordInteraction;
            const event =
              press.type === 2
                ? commandOf(press, guilds)
                : pressOf(press, guilds);
            if (event !== undefined)
              push(
                event,
                press.guild_id === undefined ? press.channel_id : undefined,
              );
          }
        },
        failed: (error) => {
          failure = error;
          wake?.();
        },
        warn,
      });
      const chatOf = async (userId: string): Promise<string> => {
        const known = chats.get(userId);
        if (known !== undefined) return known;
        const chat = await call<{ id: string }>(
          http,
          token,
          "opening a direct chat",
          "POST",
          "/users/@me/channels",
          { recipient_id: userId },
        );
        chats.set(userId, chat.id);
        return chat.id;
      };
      return {
        kind: "poll",
        close: () => {
          closed = true;
          gateway.close();
          wake?.();
        },
        baseline: async () => "0",
        poll: async (cursor): Promise<ChannelPoll> => {
          if (queue.length === 0 && failure === undefined && !closed)
            await new Promise<void>((resolve) => {
              const timer = setTimeout(done, longPollMs);
              function done(): void {
                clearTimeout(timer);
                wake = undefined;
                resolve();
              }
              wake = done;
            });
          // What arrived before the failure is read first; the failure comes with the next poll.
          if (queue.length === 0 && failure !== undefined) throw failure;
          const events = queue
            .splice(0)
            .filter((event) => BigInt(event.id) > BigInt(cursor));
          let next = BigInt(cursor);
          for (const event of events)
            if (BigInt(event.cursor) > next) next = BigInt(event.cursor);
          return { events, cursor: String(next) };
        },
        setCommands: async (commands) => {
          try {
            await call<unknown>(
              http,
              token,
              "command menu",
              "PUT",
              `/applications/${gateway.applicationId}/commands`,
              menuOf(commands, warn, guilds),
            );
          } catch (error) {
            // A wrong token is the channel's error; anything else leaves the chat working without the menu.
            if (error instanceof ChannelAuthError) throw error;
            warn(
              `The command menu was not set: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        },
        send: async (to, text, buttons, chat) => {
          const channelId = chat ?? (await chatOf(to));
          const components =
            buttons === undefined || buttons.length === 0
              ? []
              : componentsOf(buttons);
          await call<unknown>(
            http,
            token,
            "send message",
            "POST",
            `/channels/${channelId}/messages`,
            {
              content: text,
              allowed_mentions: { parse: [] },
              ...(components.length === 0 ? {} : { components }),
            },
          );
        },
        sendFile: async (to, file, caption, chat) => {
          const size = file.bytes.byteLength;
          if (size > MAX_UPLOAD_BYTES)
            throw new Error(
              `${Math.ceil(size / (1024 * 1024))} MB is over the ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB Discord takes in one request`,
            );
          const channelId = chat ?? (await chatOf(to));
          const form = new FormData();
          form.append(
            "payload_json",
            JSON.stringify({
              ...(caption === "" ? {} : { content: caption }),
              allowed_mentions: { parse: [] },
            }),
          );
          form.append(
            "files[0]",
            new Blob([file.bytes], { type: file.contentType }),
            file.name,
          );
          await call<unknown>(
            http,
            token,
            "send file",
            "POST",
            `/channels/${channelId}/messages`,
            form,
            UPLOAD_TIMEOUT_MS,
          );
        },
        // The interaction is answered here, the ephemeral note after it. Neither needs the bot token.
        answer: async (callbackId, text, canRespond) => {
          const command = callbackId.startsWith(COMMAND_CALLBACK);
          const [id, interactionToken] = callbackId
            .slice(command ? COMMAND_CALLBACK.length : 0)
            .split("/") as [string, string];
          if (command) {
            // A note only the sender sees, in place of the "thinking" the menu command would show.
            await call<unknown>(
              http,
              undefined,
              "interaction response",
              "POST",
              `/interactions/${id}/${interactionToken}/callback`,
              { type: 4, data: { content: text ?? "", flags: 64 } },
            );
            return;
          }
          await call<unknown>(
            http,
            undefined,
            "interaction response",
            "POST",
            `/interactions/${id}/${interactionToken}/callback`,
            { type: 7, data: { components: [] } },
          );
          if (text === undefined || text === "" || !canRespond()) return;
          await call<unknown>(
            http,
            undefined,
            "interaction note",
            "POST",
            `/webhooks/${gateway.applicationId}/${interactionToken}`,
            { content: text, flags: 64 },
          );
        },
        // The buttons went with `answer` (callback type 7); there is no other way to edit the message here.
        clearButtons: async () => {},
        // The mark lasts 10 seconds, so there is nothing to take away.
        typing: async (to, chat) => {
          const channelId = chat ?? (await chatOf(to));
          await call<unknown>(
            http,
            token,
            "typing mark",
            "POST",
            `/channels/${channelId}/typing`,
            undefined,
            TYPING_TIMEOUT_MS,
          );
        },
      };
    },
  };
}

/** Where Discord says its Gateway is, as the address to connect to: `wss`, under discord.gg. */
function gatewayUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Discord gave a Gateway address that is not a URL");
  }
  if (url.protocol !== "wss:" || !GATEWAY_HOST.test(url.hostname))
    throw new Error(
      "Discord gave a Gateway address that is not wss:// under discord.gg. It was not used.",
    );
  return url.origin;
}

interface GatewayInput {
  token: string;
  url: string;
  connect: (url: string) => DiscordSocket;
  reconnectDelayMs: number;
  connectTimeoutMs: number;
  /** The channel's `guilds` switch: the intents asked for, and what a 4014 means. */
  guilds: boolean;
  /** `botId` is the bot's own user id, from READY. */
  dispatch: (type: string, data: unknown, botId: string) => void;
  /** The connection is lost for good; the session says so at its next poll. */
  failed: (error: Error) => void;
  warn: (message: string) => void;
}

/**
 * Connects, identifies and keeps the connection (heartbeats, resumes). Resolves when Discord says
 * ready; rejects when that does not happen. A loss after that goes to `failed` once it cannot be mended.
 */
function startGateway(
  input: GatewayInput,
): Promise<{ close: () => void; applicationId: string }> {
  let socket: DiscordSocket | undefined;
  let seq: number | null = null;
  let sessionId: string | undefined;
  let resumeUrl: string | undefined;
  let applicationId = "";
  let userId = "";
  let beat: ReturnType<typeof setInterval> | undefined;
  let first: ReturnType<typeof setTimeout> | undefined;
  let acked = true;
  let attempts = 0;
  let stopped = false;
  let pending:
    | { settle: () => void; reject: (error: Error) => void }
    | undefined;

  const say = (op: number, d: unknown): void => {
    socket?.send(JSON.stringify({ op, d }));
  };
  const stopBeat = (): void => {
    clearTimeout(first);
    clearInterval(beat);
  };
  const stop = (): void => {
    stopped = true;
    stopBeat();
    // 1000 ends the session, so the bot shows offline.
    socket?.close(1000);
  };
  const fail = (error: Error): void => {
    stop();
    const waiting = pending;
    pending = undefined;
    if (waiting === undefined) input.failed(error);
    else waiting.reject(error);
  };
  const heartbeat = (): void => {
    // No ack since the last one: the connection is dead. Closing it, not with 1000, resumes.
    if (!acked) {
      socket?.close(4000);
      return;
    }
    acked = false;
    say(OP_HEARTBEAT, seq);
  };

  const connectTo = (url: string): void => {
    const ws = input.connect(`${url}/?v=10&encoding=json`);
    socket = ws;
    /** This connection reached ready (or was resumed). */
    let heard = false;
    ws.onmessage = (event) => {
      if (ws !== socket || stopped) return;
      let payload: Payload;
      try {
        payload = JSON.parse(String(event.data)) as Payload;
      } catch {
        fail(new Error("Discord Gateway sent a message that is not JSON"));
        return;
      }
      if (payload.s !== undefined && payload.s !== null) seq = payload.s;
      switch (payload.op) {
        case OP_HELLO: {
          const { heartbeat_interval: interval } = payload.d as {
            heartbeat_interval: number;
          };
          acked = true;
          first = setTimeout(() => {
            heartbeat();
            beat = setInterval(heartbeat, interval);
          }, interval * Math.random());
          if (sessionId === undefined)
            say(OP_IDENTIFY, {
              token: input.token,
              intents: input.guilds
                ? DIRECT_MESSAGES | GUILD_MESSAGES | MESSAGE_CONTENT
                : DIRECT_MESSAGES,
              properties: {
                os: process.platform,
                browser: "eta",
                device: "eta",
              },
            });
          else
            say(OP_RESUME, {
              token: input.token,
              session_id: sessionId,
              seq,
            });
          return;
        }
        case OP_HEARTBEAT:
          heartbeat();
          return;
        case OP_HEARTBEAT_ACK:
          acked = true;
          return;
        case OP_RECONNECT:
          ws.close(4000);
          return;
        case OP_INVALID_SESSION:
          // It cannot be resumed: the next connection identifies again.
          if (payload.d !== true) {
            sessionId = undefined;
            seq = null;
          }
          if (pending !== undefined)
            fail(new Error("Discord Gateway did not accept the session"));
          else ws.close(4000);
          return;
        case OP_DISPATCH:
          if (payload.t === "READY") {
            const ready = payload.d as DiscordReady;
            try {
              resumeUrl = gatewayUrl(ready.resume_gateway_url);
            } catch (error) {
              fail(error as Error);
              return;
            }
            sessionId = ready.session_id;
            applicationId = ready.application.id;
            userId = ready.user.id;
            heard = true;
            attempts = 0;
            const waiting = pending;
            pending = undefined;
            waiting?.settle();
          } else if (payload.t === "RESUMED") {
            heard = true;
            attempts = 0;
          } else if (payload.t !== null && payload.t !== undefined) {
            input.dispatch(payload.t, payload.d, userId);
          }
      }
    };
    ws.onclose = (event) => {
      if (ws !== socket || stopped) return;
      stopBeat();
      const { code } = event;
      if (code === 4004) {
        fail(
          new ChannelAuthError(
            "Discord rejected the bot token (Gateway close 4004); enter the token again",
          ),
        );
        return;
      }
      if (code === 4014 && input.guilds) {
        fail(
          new Error(
            "Discord closed the Gateway connection (4014, disallowed intents): answering in server channels needs Message Content Intent. Switch it on under Bot > Privileged Gateway Intents of the application in the Discord Developer Portal, or turn the server channels off for this channel",
          ),
        );
        return;
      }
      const fatal = FATAL_CLOSES.get(code);
      if (fatal !== undefined) {
        fail(
          new Error(
            `Discord closed the Gateway connection (${code}, ${fatal}) and says not to connect again`,
          ),
        );
        return;
      }
      if (pending !== undefined) {
        fail(
          new Error(
            `Discord Gateway closed before it was ready (code ${code})`,
          ),
        );
        return;
      }
      attempts = heard ? 1 : attempts + 1;
      if (attempts > MAX_RECONNECTS) {
        fail(new Error(`Discord Gateway connection lost (code ${code})`));
        return;
      }
      input.warn(`Discord Gateway closed (code ${code}); connecting again`);
      setTimeout(() => {
        if (!stopped)
          connectTo(
            sessionId === undefined || resumeUrl === undefined
              ? input.url
              : resumeUrl,
          );
      }, input.reconnectDelayMs);
    };
  };

  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => fail(new Error("Discord Gateway was not ready in time")),
      input.connectTimeoutMs,
    );
    pending = {
      settle: () => {
        clearTimeout(timer);
        resolve({ close: stop, applicationId });
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    };
    connectTo(input.url);
  });
}

function componentsOf(
  buttons: readonly (readonly ChannelButton[])[],
): unknown[] {
  const nonEmpty = buttons.filter((row) => row.length > 0);
  if (nonEmpty.length === 0) return [];
  const rows =
    nonEmpty.length <= MAX_ROWS &&
    nonEmpty.every((row) => row.length <= MAX_PER_ROW)
      ? nonEmpty
      : packRows(nonEmpty.flat());
  return rows.map((row) => ({
    type: 1,
    components: row.map((button) => ({
      type: 2,
      // Secondary: grey, no colour that says which choice is the right one.
      style: 2,
      label: button.label.slice(0, MAX_LABEL),
      custom_id: button.data,
    })),
  }));
}

/**
 * Repack buttons into at most `MAX_ROWS` rows of at most `MAX_PER_ROW` buttons each, keeping the
 * order and using the fewest buttons per row so labels stay readable.
 */
function packRows(buttons: readonly ChannelButton[]): ChannelButton[][] {
  if (buttons.length > MAX_ROWS * MAX_PER_ROW)
    throw new Error(
      `Discord holds at most ${MAX_ROWS} rows of ${MAX_PER_ROW} buttons under a message`,
    );
  const perRow = Math.ceil(buttons.length / MAX_ROWS);
  const rows: ChannelButton[][] = [];
  for (let at = 0; at < buttons.length; at += perRow)
    rows.push(buttons.slice(at, at + perRow));
  return rows;
}

/**
 * What a message is to a channel, or undefined when it is not a text or picture a person sent in a
 * direct chat, or (with `botId`, the bot's own id, given: the server channels are on) in a server
 * channel with the bot mentioned.
 */
function messageOf(
  message: DiscordMessage,
  http: ChannelHttp,
  botId: string | undefined,
): ChannelMessage | undefined {
  const server = message.guild_id !== undefined;
  if (server && botId === undefined) return undefined;
  if (message.author.bot === true) return undefined;
  if (message.type !== undefined && message.type !== 0 && message.type !== 19)
    return undefined;
  if (server && message.mentions?.some((user) => user.id === botId) !== true)
    return undefined;
  const images = (message.attachments ?? [])
    .filter((file) => file.content_type?.startsWith("image/") === true)
    .map(
      (file): ChannelImage => ({
        name: file.filename,
        contentType: file.content_type!,
        download: download(http, file.url, file.size),
      }),
    );
  const written = message.content ?? "";
  // The mention that called the bot is not part of what was said.
  const text =
    server && botId !== undefined
      ? written.replaceAll(new RegExp(`<@!?${botId}>`, "g"), "").trim()
      : written;
  if (text === "" && images.length === 0) return undefined;
  const command = COMMAND_FORMAT.exec(text);
  return {
    kind: "message",
    id: message.id,
    cursor: message.id,
    senderId: message.author.id,
    senderName:
      message.member?.nick ??
      message.author.global_name ??
      message.author.username ??
      message.author.id,
    text,
    ...(server ? { chat: message.channel_id } : {}),
    ...(images.length === 0 ? {} : { images }),
    ...(command === null
      ? {}
      : {
          command: {
            name: command[1]!.toLowerCase(),
            args: (command[2] ?? "").trim(),
          },
        }),
  };
}

/** What a menu command in a direct chat is to a channel: the same message as the typed `/command words`, which also asks to be answered. */
function commandOf(
  interaction: DiscordInteraction,
  guilds: boolean,
): ChannelMessage | undefined {
  if (interaction.type !== 2) return undefined;
  if (interaction.guild_id !== undefined && !guilds) return undefined;
  const user = interaction.user ?? interaction.member?.user;
  const name = interaction.data?.name;
  if (user === undefined || user.bot === true || name === undefined)
    return undefined;
  const words = interaction.data?.options?.find(
    (option) => option.name === "text",
  )?.value;
  const args = typeof words === "string" ? words.trim() : "";
  return {
    kind: "message",
    id: interaction.id,
    cursor: interaction.id,
    senderId: user.id,
    senderName:
      interaction.member?.nick ?? user.global_name ?? user.username ?? user.id,
    ...(interaction.guild_id === undefined
      ? {}
      : { chat: interaction.channel_id }),
    text: `/${name}${args === "" ? "" : ` ${args}`}`,
    command: { name: name.toLowerCase(), args },
    callbackId: `${COMMAND_CALLBACK}${interaction.id}/${interaction.token}`,
  };
}

/** The body of the menu Discord is given: the commands it takes, each for direct chats and with one optional text box. */
function menuOf(
  commands: readonly ChannelCommand[],
  warn: (message: string) => void,
  guilds: boolean,
): object[] {
  const seen = new Set<string>();
  const menu: object[] = [];
  for (const command of commands) {
    const name = command.name.toLowerCase();
    if (!COMMAND_NAME.test(name)) {
      warn(
        `Discord takes no command named "${command.name}" in its menu; typed as text it still works`,
      );
      continue;
    }
    if (seen.has(name)) continue;
    seen.add(name);
    const description = (command.description || name).slice(
      0,
      MAX_COMMAND_DESCRIPTION,
    );
    menu.push({
      name,
      description,
      type: 1,
      // Direct chats with the bot, and the servers too when the channel answers there.
      contexts: guilds ? [GUILD_CONTEXT, BOT_DM_CONTEXT] : [BOT_DM_CONTEXT],
      options: [{ type: 3, name: "text", description, required: false }],
    });
  }
  return menu;
}

/** The press of a button in a direct chat (or a server channel, when `guilds` is on), or undefined when the interaction is anything else. */
function pressOf(
  press: DiscordInteraction,
  guilds: boolean,
): ChannelCallback | undefined {
  if (press.type !== 3) return undefined;
  if (press.guild_id !== undefined && (!guilds || !press.channel_id))
    return undefined;
  const user = press.user ?? press.member?.user;
  const data = press.data?.custom_id;
  if (user === undefined || user.bot === true) return undefined;
  if (data === undefined || press.message === undefined) return undefined;
  return {
    kind: "callback",
    id: press.id,
    cursor: press.id,
    senderId: user.id,
    ...(press.guild_id === undefined ? {} : { chat: press.channel_id }),
    // What `answer` needs: the interaction and its token.
    callbackId: `${press.id}/${press.token}`,
    data,
    messageRef: press.message.id,
  };
}

/** `download` of one picture: the attachment's address, which holds no token. The messages it throws hold no URL. */
function download(
  http: ChannelHttp,
  url: string,
  size: number | undefined,
): (maxBytes: number) => Promise<Uint8Array> {
  return async (maxBytes) => {
    const tooLarge = new ChannelFileUnavailableError(
      `image not saved: over the ${Math.floor(maxBytes / (1024 * 1024))} MB the host keeps`,
    );
    if (size !== undefined && size > maxBytes) throw tooLarge;
    const response = await http(url, { method: "GET", maxBytes });
    if (response.status >= 400 && response.status < 500)
      throw new ChannelFileUnavailableError(
        "image not saved: Discord would not give the file",
      );
    if (response.status !== 200)
      throw new Error(`Discord file download failed (HTTP ${response.status})`);
    if (response.bytes.byteLength > maxBytes) throw tooLarge;
    if (response.bytes.byteLength === 0)
      throw new ChannelFileUnavailableError(
        "image not saved: Discord sent an empty file",
      );
    return response.bytes;
  };
}

/** A user by id; undefined when Discord has none. */
async function userOf(
  http: ChannelHttp,
  token: string,
  id: string,
): Promise<DiscordUser | undefined> {
  try {
    return await call<DiscordUser>(
      http,
      token,
      "user lookup",
      "GET",
      `/users/${id}`,
    );
  } catch (error) {
    if (error instanceof DiscordApiError && error.status === 404)
      return undefined;
    throw error;
  }
}

/** A form as the request sends it: its bytes, and the `content-type` that holds their boundary. */
async function multipart(
  form: FormData,
): Promise<{ headers: Record<string, string>; body: Uint8Array }> {
  const request = new Request("http://form.invalid", {
    method: "POST",
    body: form,
  });
  return {
    headers: { "content-type": request.headers.get("content-type")! },
    body: new Uint8Array(await request.arrayBuffer()),
  };
}

/**
 * One REST call. A `token` of undefined sends none (an interaction's own token is what lets it
 * through). `what` names the call in an error, which never carries the path.
 */
async function call<T>(
  http: ChannelHttp,
  token: string | undefined,
  what: string,
  method: "GET" | "POST" | "PUT",
  path: string,
  params?: Record<string, unknown> | unknown[] | FormData,
  timeoutMs?: number,
): Promise<T> {
  const request: {
    headers: Record<string, string>;
    body: string | Uint8Array | undefined;
  } =
    params === undefined
      ? { headers: {}, body: undefined }
      : params instanceof FormData
        ? await multipart(params)
        : {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(params),
          };
  const response = await http(`${API}${path}`, {
    method,
    headers: {
      "user-agent": USER_AGENT,
      ...(token === undefined ? {} : { authorization: `Bot ${token}` }),
      ...request.headers,
    },
    ...(request.body === undefined ? {} : { body: request.body }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  if (response.status >= 200 && response.status < 300) {
    if (response.text === "") return undefined as T;
    try {
      return JSON.parse(response.text) as T;
    } catch {
      throw new Error(
        `Discord ${what} returned an unreadable response (HTTP ${response.status})`,
      );
    }
  }
  let reply: { message?: string; code?: number; retry_after?: number } = {};
  try {
    reply = JSON.parse(response.text) as typeof reply;
  } catch {
    // An answer that is not JSON still has its status.
  }
  if (response.status === 401)
    throw new ChannelAuthError(
      "Discord rejected the bot token (401 Unauthorized); enter the token again",
    );
  if (response.status === 429)
    throw new ChannelRateLimitedError(
      (reply.retry_after ?? Number(response.headers.get("retry-after") ?? 1)) *
        1000,
    );
  throw new DiscordApiError(
    `Discord ${what} failed (HTTP ${response.status}${reply.code === undefined ? "" : `, code ${reply.code}`}): ${reply.message ?? "no description"}`,
    response.status,
  );
}
