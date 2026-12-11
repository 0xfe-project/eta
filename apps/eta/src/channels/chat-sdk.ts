/**
 * Vercel Chat SDK (`chat`) bridge for eta channels.
 *
 * Adapts any `vercel/chat` `Adapter` (Slack, Teams, WeCom, Google Chat, WhatsApp, etc.)
 * into eta's `ChannelAdapter` contract with minimal glue:
 * - Inbound webhooks routed by `eta-host` at `/webhooks/channels/:channelId` flow into
 *   `chat.webhooks[adapterKey](request)` and enqueue normalized `ChannelEvent`s.
 * - `poll(cursor)` drains acknowledged events and returns the uncommitted suffix so
 *   `ChannelService` keeps its allowlist, cursor durability, commands, and reply routing.
 * - Outbound `send`, `sendFile`, `typing`, and `stopTyping` delegate straight to the
 *   underlying Chat SDK `Adapter` (`postMessage`, `openDM`, `startTyping`, `endTyping`).
 */
import type {
  ChannelButton,
  ChannelCallback,
  ChannelEvent,
  ChannelFile,
  ChannelImage,
  ChannelMessage,
} from "@eta/plugin-sdk";
import type {
  Adapter,
  Attachment,
  Lock,
  Logger,
  Message,
  QueueEntry,
  StateAdapter,
} from "chat";
import type { ChannelAdapter } from "./adapter";
import { Buffer } from "node:buffer";
import { Actions, Button, Card, CardText, Chat } from "chat";
import {
  ChannelFileUnavailableError,
  ChannelSenderNotReachableError,
} from "./adapter";

const DEFAULT_MAX_TEXT = 4_000;
const DEFAULT_POLL_WAIT_MS = 25_000;
const MAX_QUEUED_EVENTS = 1_000;

export interface ChatSdkAdapterOptions {
  /** Platform identifier (e.g. `"slack"`, `"teams"`, `"wecom"`). */
  platform: string;
  /** Display name shown to agents and users (e.g. `"Slack"`, `"WeCom"`). */
  name: string;
  /** Bot username passed to `new Chat({ userName })`. Defaults to `"eta"`. */
  userName?: string | undefined;
  /** Maximum characters per outbound text message. Defaults to 4000. */
  maxText?: number | undefined;
  /** Maximum bot command menu entries. Defaults to 0. */
  maxCommands?: number | undefined;
  /** Whether the platform supports interactive card buttons. Defaults to true. */
  buttons?: boolean | undefined;
  /** Whether the platform has a bot command menu. Defaults to false. */
  commandMenu?: boolean | undefined;
  /** Whether the platform supports group/server mentions (`guilds`). Defaults to true. */
  guilds?: boolean | undefined;
  /** Optional token validator/normalizer; defaults to trimmed non-empty string. */
  parseToken?: ((raw: string) => string) | undefined;
  /** Optional sender ID validator; defaults to trimmed non-whitespace ID. */
  parseSender?: ((raw: string) => string) | undefined;
  /** Optional platform-specific Markdown chunker. */
  pieces?: ChannelAdapter["pieces"];
  /**
   * Factory that constructs the Vercel Chat SDK `Adapter` for one channel account.
   * Receives the channel's sealed token/config and open options.
   */
  createAdapter: (input: {
    token: string;
    baseUrl?: string | undefined;
    guilds?: boolean | undefined;
    signal?: AbortSignal | undefined;
    warn: (message: string) => void;
  }) => Adapter | Promise<Adapter>;
  /** Optional custom `StateAdapter` factory; defaults to an in-memory `StateAdapter`. */
  createState?: (() => StateAdapter) | undefined;
  /** Maximum time a single `poll()` call waits for new events before returning empty. */
  pollWaitMs?: number | undefined;
}

interface CacheEntry {
  value: unknown;
  expiresAt?: number | undefined;
}

interface QueuedEvent {
  seq: number;
  event: ChannelEvent;
}

/** Lightweight in-memory `StateAdapter` so `new Chat(...)` needs no external store. */
function createMemoryState(): StateAdapter {
  const values = new Map<string, CacheEntry>();
  const lists = new Map<string, { items: unknown[]; expiresAt?: number }>();
  const queues = new Map<string, QueueEntry[]>();
  const subscriptions = new Set<string>();
  const locks = new Map<string, Lock>();
  let lockSeq = 0;

  const isExpired = (expiresAt?: number): boolean =>
    expiresAt !== undefined && Date.now() >= expiresAt;

  return {
    async connect() {
      // In-memory state requires no connection.
    },
    async disconnect() {
      values.clear();
      lists.clear();
      queues.clear();
      subscriptions.clear();
      locks.clear();
    },
    async subscribe(threadId) {
      subscriptions.add(threadId);
    },
    async unsubscribe(threadId) {
      subscriptions.delete(threadId);
    },
    async isSubscribed(threadId) {
      return subscriptions.has(threadId);
    },
    async acquireLock(threadId, ttlMs) {
      const existing = locks.get(threadId);
      if (existing !== undefined && existing.expiresAt > Date.now())
        return null;
      const lock: Lock = {
        threadId,
        token: `lock-${++lockSeq}`,
        expiresAt: Date.now() + ttlMs,
      };
      locks.set(threadId, lock);
      return lock;
    },
    async releaseLock(lock) {
      const existing = locks.get(lock.threadId);
      if (existing?.token === lock.token) locks.delete(lock.threadId);
    },
    async extendLock(lock, ttlMs) {
      const existing = locks.get(lock.threadId);
      if (existing?.token !== lock.token || existing.expiresAt <= Date.now())
        return false;
      existing.expiresAt = Date.now() + ttlMs;
      return true;
    },
    async forceReleaseLock(threadId) {
      locks.delete(threadId);
    },
    async get<T = unknown>(key: string): Promise<T | null> {
      const entry = values.get(key);
      if (entry === undefined) return null;
      if (isExpired(entry.expiresAt)) {
        values.delete(key);
        return null;
      }
      return entry.value as T;
    },
    async set<T = unknown>(key: string, value: T, ttlMs?: number) {
      values.set(key, {
        value,
        expiresAt: ttlMs === undefined ? undefined : Date.now() + ttlMs,
      });
    },
    async setIfNotExists(key, value, ttlMs) {
      const existing = values.get(key);
      if (existing !== undefined && !isExpired(existing.expiresAt))
        return false;
      values.set(key, {
        value,
        expiresAt: ttlMs === undefined ? undefined : Date.now() + ttlMs,
      });
      return true;
    },
    async delete(key) {
      values.delete(key);
      lists.delete(key);
    },
    async appendToList(key, value, options) {
      let entry = lists.get(key);
      if (entry === undefined || isExpired(entry.expiresAt)) {
        entry = { items: [] };
        lists.set(key, entry);
      }
      entry.items.push(value);
      if (
        options?.maxLength !== undefined &&
        entry.items.length > options.maxLength
      )
        entry.items = entry.items.slice(-options.maxLength);
      if (options?.ttlMs !== undefined)
        entry.expiresAt = Date.now() + options.ttlMs;
    },
    async getList<T = unknown>(key: string): Promise<T[]> {
      const entry = lists.get(key);
      if (entry === undefined) return [];
      if (isExpired(entry.expiresAt)) {
        lists.delete(key);
        return [];
      }
      return [...(entry.items as T[])];
    },
    async enqueue(threadId, entry, maxSize) {
      let list = queues.get(threadId);
      if (list === undefined) {
        list = [];
        queues.set(threadId, list);
      }
      list.push(entry);
      if (list.length > maxSize) list.splice(0, list.length - maxSize);
      return list.length;
    },
    async dequeue(threadId) {
      const list = queues.get(threadId);
      if (list === undefined || list.length === 0) return null;
      return list.shift() ?? null;
    },
    async queueDepth(threadId) {
      return queues.get(threadId)?.length ?? 0;
    },
  };
}

function createChatLogger(warn: (message: string) => void): Logger {
  const logger: Logger = {
    child: () => logger,
    debug: () => undefined,
    info: () => undefined,
    warn: (message) => warn(message),
    error: (message) => warn(message),
  };
  return logger;
}

function defaultParseToken(raw: string): string {
  const token = raw.trim();
  if (token === "") throw new Error("Channel token cannot be empty");
  return token;
}

function defaultParseSender(raw: string): string {
  const id = raw.trim();
  if (id === "" || /[\s\p{Cc}]/u.test(id)) throw new Error("Invalid sender ID");
  return id;
}

function parseCommand(
  text: string,
): { name: string; args: string } | undefined {
  const trimmed = text.trim();
  const match = /^\/(\w{1,64})(?:@\S+)?(?:\s|$)/.exec(trimmed);
  if (!match) return undefined;
  return {
    name: match[1]!.toLowerCase(),
    args: trimmed.slice(match[0].length).trim(),
  };
}

function toChannelImage(attachment: Attachment): ChannelImage {
  return {
    name: attachment.name ?? "image.png",
    contentType: attachment.mimeType ?? "image/png",
    download: async (maxBytes: number): Promise<Uint8Array> => {
      if (attachment.size !== undefined && attachment.size > maxBytes)
        throw new ChannelFileUnavailableError(
          `image exceeds ${maxBytes} byte limit`,
        );
      let bytes: Uint8Array;
      if (attachment.fetchData !== undefined) {
        const raw = await attachment.fetchData();
        bytes =
          raw instanceof Uint8Array
            ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
            : new Uint8Array(raw);
      } else if (attachment.data instanceof Uint8Array) {
        bytes = new Uint8Array(
          attachment.data.buffer,
          attachment.data.byteOffset,
          attachment.data.byteLength,
        );
      } else if (attachment.data instanceof Blob) {
        bytes = new Uint8Array(await attachment.data.arrayBuffer());
      } else {
        throw new ChannelFileUnavailableError(
          "image attachment has no downloadable content",
        );
      }
      if (bytes.byteLength > maxBytes)
        throw new ChannelFileUnavailableError(
          `image exceeds ${maxBytes} byte limit`,
        );
      return bytes;
    },
  };
}

function toCardMessage(
  text: string,
  buttons: readonly (readonly ChannelButton[])[],
) {
  return Card({
    children: [
      CardText(text),
      ...buttons
        .filter((row) => row.length > 0)
        .map((row) =>
          Actions(
            row.map((button) =>
              Button({
                id: button.data,
                label: button.label,
                value: button.data,
              }),
            ),
          ),
        ),
    ],
  });
}

function parseCursor(cursor: string | null | undefined): number {
  if (cursor === null || cursor === undefined || cursor === "") return 0;
  const parsed = Number.parseInt(cursor, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

/**
 * Wrap any Vercel Chat SDK (`chat`) `Adapter` into an eta `ChannelAdapter`.
 *
 * Adding a Chat SDK platform only requires supplying a thin declarative config and
 * `createAdapter` factory — webhook routing, event buffering, cursor tracking,
 * allowlist enforcement, cards/buttons, and replies are handled automatically.
 */
export function createChatSdkAdapter(
  options: ChatSdkAdapterOptions,
): ChannelAdapter {
  const pollWaitMs = options.pollWaitMs ?? DEFAULT_POLL_WAIT_MS;
  return {
    platform: options.platform,
    name: options.name,
    maxText: options.maxText ?? DEFAULT_MAX_TEXT,
    maxCommands: options.maxCommands ?? 0,
    buttons: options.buttons ?? true,
    commandMenu: options.commandMenu ?? false,
    guilds: options.guilds ?? true,
    pieces: options.pieces,
    parseToken: options.parseToken ?? defaultParseToken,
    parseSender: options.parseSender ?? defaultParseSender,
    async open(input) {
      const sdkAdapter = await options.createAdapter({
        token: input.token,
        baseUrl: input.baseUrl,
        guilds: input.guilds,
        signal: input.signal,
        warn: input.warn,
      });
      const adapterKey = sdkAdapter.name || options.platform;
      const state = options.createState?.() ?? createMemoryState();
      const chat = new Chat({
        userName: options.userName ?? "eta",
        adapters: { [adapterKey]: sdkAdapter },
        state,
        logger: createChatLogger(input.warn),
      });

      let seq = parseCursor(input.cursor);
      const queue: QueuedEvent[] = [];
      const dmThreads = new Map<string, string>();
      let closed = false;
      let wake: (() => void) | undefined;

      const notify = (): void => {
        const fn = wake;
        wake = undefined;
        fn?.();
      };

      const enqueue = (build: (cursor: string) => ChannelEvent): void => {
        if (closed) return;
        const nextSeq = ++seq;
        queue.push({ seq: nextSeq, event: build(String(nextSeq)) });
        if (queue.length > MAX_QUEUED_EVENTS)
          queue.splice(0, queue.length - MAX_QUEUED_EVENTS);
        notify();
      };

      const recordMessage = (
        threadId: string,
        isDM: boolean,
        message: Message,
      ): void => {
        if (message.author.isMe) return;
        const senderId = message.author.userId;
        const senderName =
          message.author.fullName || message.author.userName || senderId;
        if (isDM) dmThreads.set(senderId, threadId);
        const text = message.text ?? "";
        const images = message.attachments
          .filter((item) => item.type === "image")
          .map(toChannelImage);
        const command = parseCommand(text);
        enqueue(
          (cursor): ChannelMessage => ({
            kind: "message",
            id: message.id,
            cursor,
            senderId,
            senderName,
            text,
            ...(images.length > 0 ? { images } : {}),
            ...(command === undefined ? {} : { command }),
            ...(isDM ? {} : { chat: threadId }),
          }),
        );
      };

      chat.onDirectMessage(async (thread, message) => {
        recordMessage(thread.id, true, message);
      });

      chat.onNewMention(async (thread, message) => {
        if (thread.isDM) {
          recordMessage(thread.id, true, message);
          return;
        }
        if (input.guilds) recordMessage(thread.id, false, message);
      });

      chat.onAction(async (event) => {
        if (event.user.isMe) return;
        const isDM = event.thread?.isDM ?? false;
        if (isDM) dmThreads.set(event.user.userId, event.threadId);
        enqueue(
          (cursor): ChannelCallback => ({
            kind: "callback",
            id: `${event.messageId}:${event.actionId}:${cursor}`,
            cursor,
            senderId: event.user.userId,
            ...(isDM ? {} : { chat: event.threadId }),
            callbackId: event.actionId,
            data: event.value ?? event.actionId,
            messageRef: event.messageId,
          }),
        );
      });

      await chat.initialize();

      const resolveThreadId = async (
        to: string,
        chatThreadId?: string,
      ): Promise<string> => {
        if (chatThreadId !== undefined) return chatThreadId;
        const known = dmThreads.get(to);
        if (known !== undefined) return known;
        if (sdkAdapter.openDM !== undefined) {
          const opened = await sdkAdapter.openDM(to);
          dmThreads.set(to, opened);
          return opened;
        }
        throw new ChannelSenderNotReachableError(
          `No direct-message thread is open for ${to} yet`,
        );
      };

      const waitForEvents = async (): Promise<void> => {
        if (closed || input.signal?.aborted) return;
        await new Promise<void>((resolve) => {
          let settled = false;
          let timer: ReturnType<typeof setTimeout> | undefined;
          const done = (): void => {
            if (settled) return;
            settled = true;
            if (timer !== undefined) clearTimeout(timer);
            input.signal?.removeEventListener("abort", done);
            if (wake === done) wake = undefined;
            resolve();
          };
          wake = done;
          timer = setTimeout(done, pollWaitMs);
          input.signal?.addEventListener("abort", done, { once: true });
        });
      };

      return {
        kind: "poll",
        async baseline() {
          queue.length = 0;
          return String(seq);
        },
        async poll(cursor) {
          const acked = parseCursor(cursor);
          while (queue.length > 0 && queue[0]!.seq <= acked) queue.shift();
          if (queue.length === 0 && !closed && !input.signal?.aborted)
            await waitForEvents();
          const pending = queue.filter((item) => item.seq > acked);
          const nextCursor =
            pending.length > 0
              ? String(pending.at(-1)!.seq)
              : String(Math.max(acked, seq));
          return {
            events: pending.map((item) => item.event),
            cursor: nextCursor,
          };
        },
        async webhook(request) {
          const pending: Promise<unknown>[] = [];
          const webhookFn = chat.webhooks[adapterKey];
          if (webhookFn === undefined)
            return new Response("Adapter webhook not available", {
              status: 404,
            });
          const response = await webhookFn(request, {
            waitUntil: (task) => {
              pending.push(task);
            },
          });
          if (pending.length > 0) await Promise.allSettled(pending);
          return response;
        },
        async send(to, text, buttons, chatThreadId) {
          const threadId = await resolveThreadId(to, chatThreadId);
          if (buttons !== undefined && buttons.length > 0) {
            await sdkAdapter.postMessage(
              threadId,
              toCardMessage(text, buttons),
            );
            return;
          }
          await sdkAdapter.postMessage(threadId, { markdown: text });
        },
        async sendFile(to, file: ChannelFile, caption, chatThreadId) {
          const threadId = await resolveThreadId(to, chatThreadId);
          await sdkAdapter.postMessage(threadId, {
            markdown: caption || file.name,
            files: [
              {
                data: Buffer.from(file.bytes),
                filename: file.name,
                mimeType: file.contentType,
              },
            ],
          });
        },
        async typing(to, chatThreadId) {
          const threadId =
            chatThreadId ??
            dmThreads.get(to) ??
            (sdkAdapter.openDM ? await sdkAdapter.openDM(to) : undefined);
          if (threadId === undefined) return;
          if (chatThreadId === undefined) dmThreads.set(to, threadId);
          await sdkAdapter.startTyping(threadId);
        },
        async stopTyping(to, chatThreadId) {
          if (sdkAdapter.endTyping === undefined) return;
          const threadId = chatThreadId ?? dmThreads.get(to);
          if (threadId === undefined) return;
          await sdkAdapter.endTyping(threadId);
        },
        canReach(to) {
          return sdkAdapter.openDM !== undefined || dmThreads.has(to);
        },
        async setCommands() {
          // Chat SDK adapters manage slash commands outside the poll session.
        },
        async answer() {
          // Chat SDK action webhooks acknowledge interactions in their HTTP response.
        },
        async clearButtons() {
          // Card updates are platform-specific; keep default no-op.
        },
        close() {
          if (closed) return;
          closed = true;
          notify();
          void chat.shutdown().catch(() => undefined);
        },
      };
    },
  };
}
