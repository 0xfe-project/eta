/**
 * Telegram adapter: reads a bot's direct text messages with the Bot API's `getUpdates` long poll,
 * so no public address is needed.
 *
 * - Only `message` updates are read (`allowed_updates`). Group and channel messages, edits, media,
 *   and messages from bots (this one included) are left out here, so the service never sees them.
 * - One bot token has one `getUpdates` reader; a second one gets 409.
 * - Errors never carry the request URL, which holds the token.
 */
import type {
  ChannelAdapter,
  ChannelHttp,
  ChannelMessage,
  ChannelPoll,
} from "./adapter";
import {
  ChannelAuthError,
  ChannelConflictError,
  ChannelRateLimitedError,
} from "./adapter";

const TELEGRAM_API = "https://api.telegram.org";
const DEFAULT_LONG_POLL_SECONDS = 30;
/** Time beyond the long poll that one request may take. */
const REQUEST_SLACK_MS = 15_000;
const TOKEN_FORMAT = /^\d+:[\w-]+$/;
const SENDER_FORMAT = /^\d+$/;

export interface TelegramOptions {
  /** Seconds Telegram holds an empty `getUpdates` open; 0 answers at once. */
  longPollSeconds?: number | undefined;
  /** Test only: another server in place of Telegram's. */
  apiBase?: string | undefined;
}

interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: {
    from?: TelegramUser;
    chat: { type: string };
    text?: string;
  };
}

interface TelegramReply {
  ok: boolean;
  result?: unknown;
  description?: string;
  error_code?: number;
  parameters?: { retry_after?: number };
}

export function createTelegramAdapter(
  options: TelegramOptions = {},
): ChannelAdapter {
  const longPollSeconds = options.longPollSeconds ?? DEFAULT_LONG_POLL_SECONDS;
  const api = options.apiBase ?? TELEGRAM_API;
  return {
    platform: "telegram",
    name: "Telegram",
    parseToken: (raw) => {
      const token = raw.trim();
      // The message never repeats the token.
      if (!TOKEN_FORMAT.test(token))
        throw new Error(
          "The token is not a Telegram bot token (expected 123456:ABC...)",
        );
      return token;
    },
    parseSender: (raw) => {
      const id = raw.trim();
      if (!SENDER_FORMAT.test(id))
        throw new Error(
          `Sender "${id}" is not a Telegram user id (digits only)`,
        );
      return id;
    },
    open: async ({ token, http }) => {
      const me = await call<TelegramUser>(http, api, token, "getMe", {});
      return {
        kind: "poll",
        baseline: async () => {
          // Offset -1 returns the newest update and forgets the older ones: the backlog is dropped.
          const updates = await call<TelegramUpdate[]>(
            http,
            api,
            token,
            "getUpdates",
            { offset: -1, timeout: 0, allowed_updates: ["message"] },
          );
          const last = updates.at(-1);
          // Offset 0 reads whatever waits, so "0" is a position too: nothing was waiting.
          return last === undefined ? "0" : String(last.update_id + 1);
        },
        poll: async (cursor): Promise<ChannelPoll> => {
          const updates = await call<TelegramUpdate[]>(
            http,
            api,
            token,
            "getUpdates",
            {
              offset: Number(cursor),
              timeout: longPollSeconds,
              allowed_updates: ["message"],
            },
            longPollSeconds * 1000 + REQUEST_SLACK_MS,
          );
          const messages: ChannelMessage[] = [];
          let next = cursor;
          for (const update of updates) {
            next = String(update.update_id + 1);
            const message = messageOf(update, me.id);
            if (message !== undefined) messages.push(message);
          }
          return { messages, cursor: next };
        },
      };
    },
  };
}

/** The message of an update, or undefined when it is not a direct text message a person sent. */
function messageOf(
  update: TelegramUpdate,
  botId: number,
): ChannelMessage | undefined {
  const message = update.message;
  if (message?.text === undefined || message.from === undefined)
    return undefined;
  if (message.chat.type !== "private") return undefined;
  if (message.from.is_bot === true || message.from.id === botId)
    return undefined;
  return {
    id: String(update.update_id),
    cursor: String(update.update_id + 1),
    senderId: String(message.from.id),
    senderName: nameOf(message.from),
    text: message.text,
  };
}

function nameOf(person: TelegramUser): string {
  const full = [person.first_name, person.last_name]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
  return full !== "" ? full : (person.username ?? "");
}

/** One Bot API call. Errors never carry the URL, which holds the token. */
async function call<T>(
  http: ChannelHttp,
  api: string,
  token: string,
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
): Promise<T> {
  const response = await http(`${api}/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  let reply: TelegramReply;
  try {
    reply = JSON.parse(response.text) as TelegramReply;
  } catch {
    throw new Error(
      `Telegram ${method} returned an unreadable response (HTTP ${response.status})`,
    );
  }
  if (reply.ok) return reply.result as T;
  const code = reply.error_code ?? response.status;
  if (code === 401)
    throw new ChannelAuthError(
      "Telegram rejected the bot token (401 Unauthorized); enter the token again",
    );
  if (code === 409)
    throw new ChannelConflictError(
      "Telegram says another process is reading this bot's messages (409 Conflict); stop it, or delete the bot's webhook",
    );
  if (code === 429)
    throw new ChannelRateLimitedError(
      (reply.parameters?.retry_after ?? 1) * 1000,
    );
  throw new Error(
    `Telegram ${method} failed (${code}): ${reply.description ?? "no description"}`,
  );
}
