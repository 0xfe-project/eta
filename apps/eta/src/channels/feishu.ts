/**
 * Feishu / Lark adapter: receives direct messages, group @-mentions and interactive card button
 * presses over the Open Platform WebSocket long-connection (`pbbp2.Frame`), and answers via REST.
 *
 * - No public webhook URL is required: `open` calls `POST /callback/ws/endpoint` with the app's
 *   `AppID` and `AppSecret`, connects to the returned WebSocket, heartbeats on the server's
 *   `PingInterval`, reassembles fragmented data frames, and ACKs every event frame within 3 s.
 * - Both Feishu (CN, `https://open.feishu.cn`) and Lark (Global, `https://open.larksuite.com`) are
 *   supported through `baseUrl`. Credentials are stored as `<app_id>:<app_secret>` in the sealed
 *   `token` slot and never repeated in errors or logs.
 * - Direct chats (`chat_type === "p2p"`) are always read; group chats (`chat_type === "group"`)
 *   are read only when `guilds` is on and the message mentions this bot (its `@_user_N` placeholder
 *   is stripped from the text). Bot messages (`sender_type !== "user"`) are ignored. Dual-delivery
 *   copies ("also send to group") with distinct `message_id`s are deduplicated by content fingerprint.
 * - Outbound messages are sent as Feishu interactive cards so Markdown renders cleanly and buttons
 *   sit directly beneath prompts. While an agent works, `typing` / `stopTyping` adds and removes a
 *   `"Typing"` reaction on the sender's latest message.
 * - When a user presses a button (`card.action.trigger`), `answer` sends the toast in the WebSocket
 *   ACK frame (with a 2.5 s safety ACK so Feishu never times out), and `clearButtons` PATCHes the
 *   card to remove the buttons while keeping the text.
 */
import type {
  ChannelButton,
  ChannelCallback,
  ChannelEvent,
  ChannelFile,
  ChannelHttp,
  ChannelImage,
  ChannelMessage,
  ChannelPoll,
} from "@eta/plugin-sdk";
import type { ChannelAdapter } from "./adapter";
import type { FeishuFrame, FeishuHeader } from "./feishu-pb";
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import {
  ChannelAuthError,
  ChannelConflictError,
  ChannelFileUnavailableError,
  ChannelRateLimitedError,
} from "./adapter";
import { splitFeishuMarkdown } from "./feishu-markdown";
import { decodeFrame, encodeFrame } from "./feishu-pb";

export const DEFAULT_FEISHU_BASE_URL = "https://open.feishu.cn";

const ALLOWED_HOSTS = ["feishu.cn", "larksuite.com"] as const;
/** App ID + App Secret separated by `:`, e.g. `cli_a1b2c3d4:secret`. */
const APP_ID_FORMAT = /^cli_[a-zA-Z0-9]+$/;
const APP_SECRET_FORMAT = /^[\x21-\x7E]{8,}$/;
const SENDER_FORMAT = /^ou_[a-zA-Z0-9]+$/;
const COMMAND_FORMAT = /^\/(\w{1,32})(?:\s([\s\S]*))?$/;

const METHOD_CONTROL = 0;
const METHOD_DATA = 1;

const DEFAULT_LONG_POLL_MS = 25_000;
const DEFAULT_PING_INTERVAL_MS = 120_000;
const DEFAULT_RECONNECT_DELAY_MS = 2_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;
const CARD_ACK_DEADLINE_MS = 2_500;
const MAX_RECONNECTS = 3;
/** Connections that drop this fast right after opening indicate another process holds the same bot. */
const SHORT_LIVED_CONFLICT_MS = 5_000;
const SHORT_LIVED_CONFLICT_THRESHOLD = 3;
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
const UPLOAD_TIMEOUT_MS = 5 * 60_000;
const REACTION_TIMEOUT_MS = 10_000;
const MAX_TEXT = 3_500;
const MAX_IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_FILE_UPLOAD_BYTES = 30 * 1024 * 1024;
const MAX_SEEN_IDS = 1_000;
const MAX_STORED_CARDS = 200;
const MAX_TRACKED_CHATS = 512;
const MAX_FRAGMENT_GROUPS = 64;
const MAX_FRAGMENTS_PER_MSG = 64;
const FRAGMENT_TTL_MS = 30_000;
const DUAL_DELIVERY_TTL_MS = 15_000;

/** Feishu error codes that mean the app credentials themselves are wrong or revoked. */
const AUTH_ERROR_CODES = new Set([10003, 10014, 20001, 20003, 99991671]);
/** Feishu error codes that mean the cached tenant_access_token expired and should be refreshed. */
const TOKEN_EXPIRED_CODES = new Set([99991663, 99991664]);
/** Feishu error codes that mean contact read scope is not granted (degrade gracefully). */
const PERMISSION_DENIED_CODES = new Set([99991672, 40003]);
const RATE_LIMIT_CODE = 99991400;

const IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
]);

const STATIC_MESSAGE_PLACEHOLDERS: Record<string, string> = {
  audio: "[audio message]",
  sticker: "[sticker]",
  merge_forward: "[forwarded messages]",
  share_chat: "[shared group]",
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Minimal WebSocket shape the adapter needs; native Bun/Node WebSocket matches it. */
export interface FeishuSocket {
  binaryType?: string;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send: (data: Uint8Array) => void;
  close: (code?: number) => void;
}

export interface FeishuOptions {
  /** Test only: custom WebSocket constructor. */
  connect?: ((url: string) => FeishuSocket) | undefined;
  /** How long `poll` waits before returning an empty batch. */
  longPollMs?: number | undefined;
  /** Initial reconnect delay after a lost WebSocket. */
  reconnectDelayMs?: number | undefined;
  /** How long opening a WebSocket may take. */
  connectTimeoutMs?: number | undefined;
  /** Override ping interval in tests. */
  pingIntervalMs?: number | undefined;
  /** Override conflict detection short-lived window in tests. */
  shortLivedConflictMs?: number | undefined;
  /** Override interactive card ACK safety timer in tests. */
  cardAckDeadlineMs?: number | undefined;
}

interface FeishuCredentials {
  appId: string;
  appSecret: string;
}

interface FeishuApiEnvelope<T = unknown> {
  code?: number;
  msg?: string;
  data?: T;
  tenant_access_token?: string;
  expire?: number;
  bot?: { open_id?: string; app_name?: string };
}

interface WsEndpointData {
  URL?: string;
  ClientConfig?: {
    ReconnectCount?: number;
    ReconnectInterval?: number;
    ReconnectNonce?: number;
    PingInterval?: number;
  };
}

interface FeishuEventEnvelope {
  schema?: string;
  header?: {
    event_id?: string;
    event_type?: string;
    create_time?: string;
    token?: string;
  };
  event?: Record<string, unknown>;
}

interface FeishuMention {
  key?: string;
  id?: { open_id?: string; union_id?: string; user_id?: string };
  name?: string;
}

interface FeishuInboundMessage {
  message_id?: string;
  chat_id?: string;
  chat_type?: string;
  message_type?: string;
  content?: string;
  create_time?: string;
  mentions?: FeishuMention[];
}

interface FeishuCardActionEvent {
  operator?: { open_id?: string };
  token?: string;
  context?: { open_message_id?: string; open_chat_id?: string };
  action?: { value?: Record<string, unknown>; tag?: string };
}

interface ContactUser {
  name?: string;
  avatar?: { avatar_72?: string; avatar_240?: string };
}

interface PendingCardAck {
  timer: ReturnType<typeof setTimeout>;
  sendAck: (toast?: string) => void;
}

class FeishuApiError extends Error {
  readonly code: number;

  constructor(message: string, code: number) {
    super(message);
    this.name = "FeishuApiError";
    this.code = code;
  }
}

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, limit: number) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}

function isAllowedHost(hostname: string): boolean {
  return ALLOWED_HOSTS.some(
    (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
  );
}

/** Validate and normalize the Feishu/Lark Open Platform origin. */
export function parseFeishuBaseUrl(raw: string | undefined): string {
  const text = raw?.trim() ?? "";
  if (text === "") return DEFAULT_FEISHU_BASE_URL;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("The gateway address is not a valid URL");
  }
  if (url.protocol !== "https:")
    throw new Error("The gateway address must use https");
  if (!isAllowedHost(url.hostname))
    throw new Error(
      "The gateway address must be under feishu.cn or larksuite.com",
    );
  if (url.username !== "" || url.password !== "")
    throw new Error("The gateway address must not contain credentials");
  if (url.search !== "" || url.hash !== "")
    throw new Error("The gateway address must not contain a query or fragment");
  return url.origin + url.pathname.replace(/\/+$/, "");
}

function parseCredentials(raw: string): FeishuCredentials {
  const trimmed = raw.trim();
  const sep = trimmed.indexOf(":");
  if (sep <= 0)
    throw new Error(
      "The token must be App ID and App Secret joined by a colon (cli_xxx:secret)",
    );
  const appId = trimmed.slice(0, sep).trim();
  const appSecret = trimmed.slice(sep + 1).trim();
  if (!APP_ID_FORMAT.test(appId) || !APP_SECRET_FORMAT.test(appSecret))
    throw new Error(
      "The token must be App ID and App Secret joined by a colon (cli_xxx:secret)",
    );
  return { appId, appSecret };
}

function parseJsonObject<T>(text: string, what: string): T {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== "object" || parsed === null)
      throw new Error("not an object");
    return parsed as T;
  } catch {
    throw new Error(`Feishu ${what}: response was not JSON`);
  }
}

function scrub(text: string, secret: string): string {
  return secret === "" ? text : text.replaceAll(secret, "***");
}

function headerOf(headers: readonly FeishuHeader[], key: string): string {
  for (const item of headers) {
    if (item.key === key) return item.value;
  }
  return "";
}

function toBytes(data: unknown): Uint8Array | undefined {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return undefined;
}

function buildCardJson(
  text: string,
  buttons?: readonly (readonly ChannelButton[])[],
): string {
  const elements: Record<string, unknown>[] = [
    { tag: "markdown", content: text },
  ];
  if (buttons !== undefined && buttons.length > 0) {
    for (const row of buttons) {
      if (row.length === 0) continue;
      elements.push({
        tag: "action",
        actions: row.map((button, index) => ({
          tag: "button",
          text: { tag: "plain_text", content: button.label.slice(0, 60) },
          type: index === 0 ? "primary" : "default",
          value: { data: button.data },
        })),
      });
    }
  }
  return JSON.stringify({ config: { wide_screen_mode: true }, elements });
}

function encodeMultipart(
  fields: readonly {
    name: string;
    value: string | Uint8Array;
    filename?: string;
    contentType?: string;
  }[],
): { contentType: string; body: Uint8Array } {
  const boundary = `----etaFeishu${randomBytes(12).toString("hex")}`;
  const chunks: Uint8Array[] = [];
  for (const field of fields) {
    const disposition =
      field.filename === undefined
        ? `Content-Disposition: form-data; name="${field.name}"`
        : `Content-Disposition: form-data; name="${field.name}"; filename="${field.filename.replaceAll(/["\r\n]/g, "_")}"`;
    const typeLine =
      field.contentType === undefined
        ? ""
        : `\r\nContent-Type: ${field.contentType}`;
    chunks.push(
      textEncoder.encode(`--${boundary}\r\n${disposition}${typeLine}\r\n\r\n`),
      typeof field.value === "string"
        ? textEncoder.encode(field.value)
        : field.value,
      textEncoder.encode("\r\n"),
    );
  }
  chunks.push(textEncoder.encode(`--${boundary}--\r\n`));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  };
}

function feishuFileType(filename: string, contentType: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf" || contentType === "application/pdf") return "pdf";
  if (ext === "doc" || ext === "docx") return "doc";
  if (ext === "xls" || ext === "xlsx") return "xls";
  if (ext === "ppt" || ext === "pptx") return "ppt";
  if (ext === "mp4" || contentType === "video/mp4") return "mp4";
  if (ext === "opus" || contentType === "audio/opus") return "opus";
  return "stream";
}

function guessImageContentType(
  bytes: Uint8Array,
  header: string | null,
): string {
  const clean = header?.split(";")[0]?.trim().toLowerCase();
  if (clean !== undefined && IMAGE_MIME_TYPES.has(clean)) return clean;
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50)
    return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8)
    return "image/jpeg";
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49)
    return "image/gif";
  if (
    bytes.length >= 12 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return "image/webp";
  return "image/png";
}

function createTokenClient(
  baseUrl: string,
  credentials: FeishuCredentials,
  http: ChannelHttp,
) {
  let cached: { token: string; expiresAt: number } | undefined;
  let inflight: Promise<string> | undefined;

  const fetchToken = async (): Promise<string> => {
    const response = await http(
      `${baseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          app_id: credentials.appId,
          app_secret: credentials.appSecret,
        }),
      },
    );
    if (response.status === 401 || response.status === 403)
      throw new ChannelAuthError("Feishu rejected the App ID or App Secret");
    if (response.status === 429) throw new ChannelRateLimitedError(5_000);
    const body = parseJsonObject<FeishuApiEnvelope>(
      response.text,
      "tenant_access_token",
    );
    if (body.code !== 0 || typeof body.tenant_access_token !== "string") {
      const code = body.code ?? response.status;
      if (AUTH_ERROR_CODES.has(code))
        throw new ChannelAuthError("Feishu rejected the App ID or App Secret");
      throw new FeishuApiError(
        scrub(
          `Feishu tenant_access_token failed (code ${code}: ${body.msg ?? "unknown error"})`,
          credentials.appSecret,
        ),
        code,
      );
    }
    const expireSec =
      typeof body.expire === "number" && body.expire > 0 ? body.expire : 7_200;
    cached = {
      token: body.tenant_access_token,
      expiresAt: Date.now() + expireSec * 1_000,
    };
    return cached.token;
  };

  const getToken = async (failedToken?: string): Promise<string> => {
    if (
      cached !== undefined &&
      cached.token !== failedToken &&
      Date.now() + TOKEN_REFRESH_MARGIN_MS < cached.expiresAt
    )
      return cached.token;
    if (inflight === undefined) {
      inflight = fetchToken().finally(() => {
        inflight = undefined;
      });
    }
    return await inflight;
  };

  const request = async <T>(
    what: string,
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    init?: {
      headers?: Record<string, string>;
      body?: string | Uint8Array;
      timeoutMs?: number;
      maxBytes?: number;
      raw?: boolean;
    },
  ): Promise<{ data?: T; bytes: Uint8Array; headers: Headers }> => {
    let attempt = 0;
    let failedToken: string | undefined;
    while (true) {
      const accessToken = await getToken(failedToken);
      const response = await http(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...init?.headers,
        },
        body: init?.body,
        timeoutMs: init?.timeoutMs,
        maxBytes: init?.maxBytes,
      });
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get("retry-after") ?? "5");
        throw new ChannelRateLimitedError(
          (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 5) *
            1_000,
        );
      }
      if (init?.raw === true && response.status >= 200 && response.status < 300)
        return { bytes: response.bytes, headers: response.headers };
      if (response.status === 401 && attempt === 0) {
        if (cached?.token === accessToken) cached = undefined;
        failedToken = accessToken;
        attempt += 1;
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        throw new FeishuApiError(
          `Feishu ${what} refused (HTTP ${response.status})`,
          response.status,
        );
      }
      const envelope = parseJsonObject<FeishuApiEnvelope<T>>(
        response.text,
        what,
      );
      const code =
        envelope.code ?? (response.status < 300 ? 0 : response.status);
      if (code === 0) {
        return {
          data: (envelope.data ?? envelope) as T,
          bytes: response.bytes,
          headers: response.headers,
        };
      }
      if (TOKEN_EXPIRED_CODES.has(code) && attempt === 0) {
        if (cached?.token === accessToken) cached = undefined;
        failedToken = accessToken;
        attempt += 1;
        continue;
      }
      if (AUTH_ERROR_CODES.has(code))
        throw new ChannelAuthError("Feishu rejected the App ID or App Secret");
      if (code === RATE_LIMIT_CODE) throw new ChannelRateLimitedError(5_000);
      throw new FeishuApiError(
        scrub(
          `Feishu ${what} failed (code ${code}: ${envelope.msg ?? "unknown error"})`,
          credentials.appSecret,
        ),
        code,
      );
    }
  };

  return { request };
}

type TokenClient = ReturnType<typeof createTokenClient>;

/**
 * Coalesce parallel `avatar` + `displayName` calls made with the same per-lookup `http` handle into
 * a single `tenant_access_token` fetch and a single Contact API request; released on GC.
 */
function createContactLookup() {
  const inflightByHttp = new WeakMap<
    ChannelHttp,
    Map<string, Promise<ContactUser | undefined>>
  >();

  return (
    http: ChannelHttp,
    token: string,
    baseUrl: string | undefined,
    senderId: string,
  ): Promise<ContactUser | undefined> => {
    const credentials = parseCredentials(token);
    const base = parseFeishuBaseUrl(baseUrl);
    let byKey = inflightByHttp.get(http);
    if (byKey === undefined) {
      byKey = new Map();
      inflightByHttp.set(http, byKey);
    }
    const key = `${base}\0${credentials.appId}\0${senderId}`;
    let pending = byKey.get(key);
    if (pending === undefined) {
      const api = createTokenClient(base, credentials, http);
      pending = api
        .request<{ user?: ContactUser }>(
          "contact lookup",
          "GET",
          `/open-apis/contact/v3/users/${encodeURIComponent(senderId)}?user_id_type=open_id`,
        )
        .then((res) => res.data?.user)
        .catch((error: unknown) => {
          if (
            error instanceof FeishuApiError &&
            (PERMISSION_DENIED_CODES.has(error.code) || error.code === 403)
          )
            return undefined;
          throw error;
        });
      byKey.set(key, pending);
    }
    return pending;
  };
}

async function fetchWsEndpoint(
  baseUrl: string,
  credentials: FeishuCredentials,
  http: ChannelHttp,
  validateHost: boolean,
): Promise<{ url: string; serviceId: number; pingIntervalMs: number }> {
  const response = await http(`${baseUrl}/callback/ws/endpoint`, {
    method: "POST",
    headers: { "Content-Type": "application/json", locale: "zh" },
    body: JSON.stringify({
      AppID: credentials.appId,
      AppSecret: credentials.appSecret,
    }),
  });
  if (response.status === 401 || response.status === 403)
    throw new ChannelAuthError("Feishu rejected the App ID or App Secret");
  if (response.status === 429) throw new ChannelRateLimitedError(5_000);
  const envelope = parseJsonObject<FeishuApiEnvelope<WsEndpointData>>(
    response.text,
    "ws endpoint",
  );
  if (envelope.code !== 0 || typeof envelope.data?.URL !== "string") {
    const code = envelope.code ?? response.status;
    if (AUTH_ERROR_CODES.has(code) || code === 1 || code === 1000040343)
      throw new ChannelAuthError("Feishu rejected the App ID or App Secret");
    throw new FeishuApiError(
      scrub(
        `Feishu ws endpoint failed (code ${code}: ${envelope.msg ?? "unknown error"})`,
        credentials.appSecret,
      ),
      code,
    );
  }
  const wsUrl = new URL(envelope.data.URL);
  if (
    validateHost &&
    (wsUrl.protocol !== "wss:" || !isAllowedHost(wsUrl.hostname))
  )
    throw new Error(
      "Feishu returned a WebSocket address outside feishu.cn and larksuite.com",
    );
  const serviceId = Number(wsUrl.searchParams.get("service_id") ?? "0") || 0;
  const pingSec = envelope.data.ClientConfig?.PingInterval;
  const pingIntervalMs =
    typeof pingSec === "number" && pingSec > 0
      ? pingSec * 1_000
      : DEFAULT_PING_INTERVAL_MS;
  return { url: wsUrl.toString(), serviceId, pingIntervalMs };
}

function createFragmentReassembler() {
  const groups = new Map<
    string,
    {
      sum: number;
      received: number;
      parts: (Uint8Array | undefined)[];
      at: number;
    }
  >();

  return (frame: FeishuFrame): Uint8Array | undefined => {
    const payload = frame.payload ?? new Uint8Array(0);
    const sum = Number(headerOf(frame.headers, "sum") || "1");
    const seq = Number(headerOf(frame.headers, "seq") || "0");
    const msgId = headerOf(frame.headers, "message_id");
    if (!Number.isInteger(sum) || !Number.isInteger(seq)) return undefined;
    if (sum <= 1 || msgId === "") return payload;
    if (sum > MAX_FRAGMENTS_PER_MSG || seq < 0 || seq >= sum) return undefined;

    const now = Date.now();
    // Map preserves insertion order; stop at the first live entry (amortized O(1)).
    for (const [k, entry] of groups) {
      if (now - entry.at <= FRAGMENT_TTL_MS) break;
      groups.delete(k);
    }

    let group = groups.get(msgId);
    if (group === undefined) {
      if (groups.size >= MAX_FRAGMENT_GROUPS)
        groups.delete(groups.keys().next().value!);
      group = {
        sum,
        received: 0,
        parts: Array.from<Uint8Array | undefined>({ length: sum }).fill(
          undefined,
        ),
        at: now,
      };
      groups.set(msgId, group);
    }
    if (seq < group.sum && group.parts[seq] === undefined) {
      group.parts[seq] = payload;
      group.received += 1;
    }
    if (group.received === group.sum) {
      groups.delete(msgId);
      return Buffer.concat(group.parts as Uint8Array[]);
    }
    return undefined;
  };
}

/** Suppress Feishu's "also send to group" dual delivery carrying distinct `message_id`s. */
function createDualDeliveryFilter() {
  const fingerprints = new Map<string, number>();

  return (senderId: string, raw: FeishuInboundMessage | undefined): boolean => {
    if (
      raw?.chat_id === undefined ||
      raw.create_time === undefined ||
      raw.message_type === undefined ||
      raw.content === undefined
    )
      return true;
    const now = Date.now();
    for (const [k, at] of fingerprints) {
      if (now - at <= DUAL_DELIVERY_TTL_MS) break;
      fingerprints.delete(k);
    }
    const fp = `${senderId}\0${raw.chat_id}\0${raw.create_time}\0${raw.message_type}\0${raw.content}`;
    if (fingerprints.has(fp)) return false;
    setBounded(fingerprints, fp, now, MAX_SEEN_IDS);
    return true;
  };
}

function createTypingTracker(api: TokenClient, isClosed: () => boolean) {
  const latestInbound = new Map<string, string>();
  const activeReactions = new Map<
    string,
    { messageId: string; reactionId: string }
  >();
  const generation = new Map<string, number>();
  const inflight = new Map<string, string>();

  const keyOf = (to: string, chat?: string | undefined) =>
    chat !== undefined ? `chat:${chat}` : `dm:${to}`;

  const deleteReaction = (messageId: string, reactionId: string) =>
    api.request(
      "remove typing reaction",
      "DELETE",
      `/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(reactionId)}`,
      { timeoutMs: REACTION_TIMEOUT_MS },
    );

  return {
    recordInbound: (to: string, chat: string | undefined, messageId: string) =>
      setBounded(latestInbound, keyOf(to, chat), messageId, MAX_TRACKED_CHATS),
    start: async (to: string, chat?: string | undefined): Promise<void> => {
      const key = keyOf(to, chat);
      const messageId = latestInbound.get(key);
      if (messageId === undefined) return;
      const existing = activeReactions.get(key);
      if (existing !== undefined && existing.messageId === messageId) return;
      if (existing !== undefined) {
        activeReactions.delete(key);
        await deleteReaction(existing.messageId, existing.reactionId).catch(
          () => {},
        );
      }
      if (inflight.get(key) === messageId) return;
      const gen = (generation.get(key) ?? 0) + 1;
      setBounded(generation, key, gen, MAX_TRACKED_CHATS);
      inflight.set(key, messageId);
      try {
        const res = await api.request<{ reaction_id?: string }>(
          "typing reaction",
          "POST",
          `/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/reactions`,
          {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reaction_type: { emoji_type: "Typing" } }),
            timeoutMs: REACTION_TIMEOUT_MS,
          },
        );
        const reactionId = res.data?.reaction_id;
        if (!reactionId) return;
        if (isClosed() || generation.get(key) !== gen) {
          await deleteReaction(messageId, reactionId).catch(() => {});
          return;
        }
        setBounded(
          activeReactions,
          key,
          { messageId, reactionId },
          MAX_TRACKED_CHATS,
        );
      } finally {
        if (inflight.get(key) === messageId) inflight.delete(key);
      }
    },
    stop: async (to: string, chat?: string | undefined): Promise<void> => {
      const key = keyOf(to, chat);
      setBounded(
        generation,
        key,
        (generation.get(key) ?? 0) + 1,
        MAX_TRACKED_CHATS,
      );
      const active = activeReactions.get(key);
      if (active === undefined) return;
      activeReactions.delete(key);
      await deleteReaction(active.messageId, active.reactionId);
    },
  };
}

function extractPostContent(
  parsed: Record<string, unknown>,
  makeImage: (imageKey: string) => ChannelImage,
): { text: string; images: ChannelImage[] } {
  const localized =
    (parsed.zh_cn as Record<string, unknown> | undefined) ??
    (parsed.en_us as Record<string, unknown> | undefined) ??
    parsed;
  const lines: string[] = [];
  const images: ChannelImage[] = [];
  if (typeof localized.title === "string" && localized.title.trim() !== "")
    lines.push(localized.title.trim());
  const content = localized.content;
  if (Array.isArray(content)) {
    for (const paragraph of content) {
      if (!Array.isArray(paragraph)) continue;
      let line = "";
      for (const node of paragraph) {
        if (typeof node !== "object" || node === null) continue;
        const item = node as Record<string, unknown>;
        if (item.tag === "text" && typeof item.text === "string")
          line += item.text;
        else if (item.tag === "a" && typeof item.text === "string")
          line +=
            typeof item.href === "string" && item.href !== ""
              ? `[${item.text}](${item.href})`
              : item.text;
        else if (item.tag === "at" && typeof item.user_name === "string")
          line += `@${item.user_name}`;
        else if (item.tag === "img" && typeof item.image_key === "string")
          images.push(makeImage(item.image_key));
      }
      if (line.trim() !== "") lines.push(line);
    }
  }
  return { text: lines.join("\n").trim(), images };
}

function extractInteractiveText(parsed: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof parsed.title === "string" && parsed.title.trim() !== "")
    parts.push(parsed.title.trim());
  const elements = parsed.elements;
  if (Array.isArray(elements)) {
    for (const row of elements) {
      const items = Array.isArray(row) ? row : [row];
      for (const item of items) {
        if (typeof item !== "object" || item === null) continue;
        const node = item as Record<string, unknown>;
        if (typeof node.text === "string" && node.text.trim() !== "")
          parts.push(node.text.trim());
        else if (typeof node.content === "string" && node.content.trim() !== "")
          parts.push(node.content.trim());
      }
    }
  }
  return parts.join("\n").trim();
}

function stripBotMentions(
  text: string,
  mentions: readonly FeishuMention[] | undefined,
  botOpenId: string | undefined,
): string {
  if (!mentions || !botOpenId) return text.trim();
  let result = text;
  for (const mention of mentions) {
    if (mention.id?.open_id === botOpenId && mention.key)
      result = result.replaceAll(mention.key, "");
  }
  return result.trim();
}

function parseContentJson(raw: string | undefined): Record<string, unknown> {
  if (typeof raw !== "string" || raw.trim() === "") return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return { text: raw };
  }
}

function parseInboundMessage(
  event: Record<string, unknown>,
  botOpenId: string | undefined,
  guilds: boolean,
  nextSeq: () => string,
  downloadResource: (
    messageId: string,
    fileKey: string,
    maxBytes: number,
  ) => Promise<{ bytes: Uint8Array; contentType: string }>,
): { message: ChannelMessage; rawMessageId: string } | undefined {
  const sender = event.sender as
    | { sender_id?: { open_id?: string }; sender_type?: string }
    | undefined;
  if (sender?.sender_type !== undefined && sender.sender_type !== "user")
    return undefined;
  const senderId = sender?.sender_id?.open_id;
  if (typeof senderId !== "string" || !SENDER_FORMAT.test(senderId))
    return undefined;

  const message = event.message as FeishuInboundMessage | undefined;
  const messageId = message?.message_id;
  const msgType = message?.message_type;
  if (!messageId || !msgType) return undefined;

  const isGroup = message.chat_type === "group";
  if (isGroup) {
    if (!guilds) return undefined;
    const mentioned =
      botOpenId !== undefined &&
      (message.mentions ?? []).some((m) => m.id?.open_id === botOpenId);
    if (!mentioned) return undefined;
  } else if (message.chat_type !== "p2p") {
    return undefined;
  }

  const makeImage = (imageKey: string): ChannelImage => ({
    name: `${imageKey}.png`,
    contentType: "image/png",
    download: async (maxBytes) =>
      (await downloadResource(messageId, imageKey, maxBytes)).bytes,
  });

  let text = "";
  let images: ChannelImage[] | undefined;
  const staticPlaceholder = STATIC_MESSAGE_PLACEHOLDERS[msgType];
  if (staticPlaceholder !== undefined) {
    text = staticPlaceholder;
  } else {
    const parsed = parseContentJson(message.content);
    switch (msgType) {
      case "text":
        text =
          typeof parsed.text === "string"
            ? stripBotMentions(parsed.text, message.mentions, botOpenId)
            : "";
        break;
      case "post": {
        const post = extractPostContent(parsed, makeImage);
        text = stripBotMentions(post.text, message.mentions, botOpenId);
        if (post.images.length > 0) images = post.images;
        break;
      }
      case "image":
        if (typeof parsed.image_key === "string")
          images = [makeImage(parsed.image_key)];
        break;
      case "file":
        text = `[file: ${typeof parsed.file_name === "string" ? parsed.file_name : "file"}]`;
        break;
      case "media":
        text = `[media: ${typeof parsed.file_name === "string" ? parsed.file_name : "video"}]`;
        break;
      case "interactive":
        text = extractInteractiveText(parsed) || "[interactive card]";
        break;
      default:
        return undefined;
    }
  }

  if (text === "" && (images === undefined || images.length === 0))
    return undefined;

  const commandMatch = COMMAND_FORMAT.exec(text);
  const command =
    commandMatch === null
      ? undefined
      : {
          name: commandMatch[1]!.toLowerCase(),
          args: (commandMatch[2] ?? "").trim(),
        };

  const seq = nextSeq();
  return {
    rawMessageId: messageId,
    message: {
      kind: "message",
      id: seq,
      cursor: seq,
      senderId,
      senderName: senderId,
      text,
      ...(images !== undefined ? { images } : {}),
      ...(command !== undefined ? { command } : {}),
      ...(isGroup && typeof message.chat_id === "string"
        ? { chat: message.chat_id }
        : {}),
    },
  };
}

export function createFeishuAdapter(
  options: FeishuOptions = {},
): ChannelAdapter {
  const longPollMs = options.longPollMs ?? DEFAULT_LONG_POLL_MS;
  const shortLivedConflictMs =
    options.shortLivedConflictMs ?? SHORT_LIVED_CONFLICT_MS;
  const cardAckDeadlineMs = options.cardAckDeadlineMs ?? CARD_ACK_DEADLINE_MS;
  const connect =
    options.connect ??
    ((url: string) => new WebSocket(url) as unknown as FeishuSocket);
  const validateWsHost = options.connect === undefined;
  const lookupContact = createContactLookup();

  return {
    platform: "feishu",
    name: "Feishu",
    maxText: MAX_TEXT,
    pieces: splitFeishuMarkdown,
    maxCommands: 100,
    buttons: true,
    commandMenu: false,
    guilds: true,
    parseBaseUrl: parseFeishuBaseUrl,
    parseToken: (raw) => {
      const { appId, appSecret } = parseCredentials(raw);
      return `${appId}:${appSecret}`;
    },
    parseSender: (raw) => {
      const id = raw.trim();
      if (!SENDER_FORMAT.test(id))
        throw new Error(
          `Sender "${id}" is not a Feishu open_id (starts with ou_)`,
        );
      return id;
    },
    displayName: async ({ token, baseUrl, http, senderId }) => {
      const user = await lookupContact(http, token, baseUrl, senderId);
      const name = user?.name?.trim();
      return name || undefined;
    },
    avatar: async ({ token, baseUrl, http, senderId, maxBytes }) => {
      const user = await lookupContact(http, token, baseUrl, senderId);
      const avatarUrl = user?.avatar?.avatar_72 ?? user?.avatar?.avatar_240;
      if (!avatarUrl) return undefined;
      const response = await http(avatarUrl, { method: "GET", maxBytes });
      if (response.status !== 200)
        throw new Error(
          `Feishu avatar download failed (HTTP ${response.status})`,
        );
      return {
        contentType: guessImageContentType(
          response.bytes,
          response.headers.get("content-type"),
        ),
        bytes: response.bytes,
      };
    },
    open: async ({ token, baseUrl, guilds = false, http, warn }) => {
      const credentials = parseCredentials(token);
      const base = parseFeishuBaseUrl(baseUrl);
      const api = createTokenClient(base, credentials, http);

      // Verify credentials and resolve bot's own open_id for group @-mention matching.
      const botInfo = await api.request<{ bot?: { open_id?: string } }>(
        "bot info",
        "GET",
        "/open-apis/bot/v3/info",
      );
      const botOpenId = botInfo.data?.bot?.open_id;

      const queue: ChannelEvent[] = [];
      const seen = new Set<string>();
      const cardTexts = new Map<string, string>();
      const pendingAcks = new Map<string, PendingCardAck>();
      const reassemble = createFragmentReassembler();
      const allowDualDelivery = createDualDeliveryFilter();

      let closed = false;
      let seqCounter = 0;
      let failure: Error | undefined;
      let wake: (() => void) | undefined;

      const typing = createTypingTracker(api, () => closed);
      const nextSeq = () => String((seqCounter += 1));
      const markSeen = (key: string): boolean => {
        if (seen.has(key)) return false;
        seen.add(key);
        if (seen.size > MAX_SEEN_IDS) seen.delete(seen.values().next().value!);
        return true;
      };
      const push = (event: ChannelEvent) => {
        queue.push(event);
        wake?.();
      };
      const failSession = (err: Error) => {
        failure = err;
        wake?.();
      };

      const downloadResource = async (
        messageId: string,
        fileKey: string,
        maxBytes: number,
      ): Promise<{ bytes: Uint8Array; contentType: string }> => {
        try {
          const res = await api.request(
            "image download",
            "GET",
            `/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/resources/${encodeURIComponent(fileKey)}?type=image`,
            { maxBytes, raw: true },
          );
          return {
            bytes: res.bytes,
            contentType: guessImageContentType(
              res.bytes,
              res.headers.get("content-type"),
            ),
          };
        } catch (error) {
          if (error instanceof ChannelFileUnavailableError) throw error;
          if (
            error instanceof FeishuApiError &&
            (error.code === 404 || error.code === 403 || error.code === 234001)
          )
            throw new ChannelFileUnavailableError(
              "image not saved: Feishu did not return the image",
            );
          throw error;
        }
      };

      let socket: FeishuSocket | undefined;
      let pingTimer: ReturnType<typeof setInterval> | undefined;
      let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
      let currentServiceId = 0;
      let currentPingMs = options.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
      let consecutiveFailures = 0;
      let shortLivedDrops = 0;
      let awaitingPong = false;

      const clearTimers = () => {
        if (pingTimer !== undefined) {
          clearInterval(pingTimer);
          pingTimer = undefined;
        }
        if (reconnectTimer !== undefined) {
          clearTimeout(reconnectTimer);
          reconnectTimer = undefined;
        }
      };

      const sendControlPing = () => {
        if (socket === undefined) return;
        if (awaitingPong) {
          warn("[feishu] heartbeat pong missed; reconnecting");
          socket.close(4000);
          return;
        }
        awaitingPong = true;
        try {
          socket.send(
            encodeFrame({
              seqId: 0n,
              logId: 0n,
              service: currentServiceId,
              method: METHOD_CONTROL,
              headers: [{ key: "type", value: "ping" }],
            }),
          );
        } catch {
          socket.close(4000);
        }
      };

      const startHeartbeat = () => {
        if (pingTimer !== undefined) clearInterval(pingTimer);
        awaitingPong = false;
        pingTimer = setInterval(sendControlPing, currentPingMs);
      };

      const sendDataAck = (
        sock: FeishuSocket,
        frame: FeishuFrame,
        body: Record<string, unknown>,
        startedAt: number,
      ) => {
        const headers = frame.headers.filter((h) => h.key !== "biz_rt");
        headers.push({ key: "biz_rt", value: String(Date.now() - startedAt) });
        try {
          sock.send(
            encodeFrame({
              seqId: frame.seqId,
              logId: frame.logId,
              service: frame.service,
              method: METHOD_DATA,
              headers,
              payloadEncoding: frame.payloadEncoding,
              payloadType: frame.payloadType,
              payload: textEncoder.encode(JSON.stringify(body)),
              logIdNew: frame.logIdNew,
            }),
          );
        } catch {
          // Connection already closing; reconnect loop handles it.
        }
      };

      const handleDataFrame = (sock: FeishuSocket, frame: FeishuFrame) => {
        const startedAt = Date.now();
        const combined = reassemble(frame);
        if (combined === undefined) return;

        const frameType = headerOf(frame.headers, "type");
        let envelope: FeishuEventEnvelope;
        try {
          envelope = JSON.parse(
            textDecoder.decode(combined),
          ) as FeishuEventEnvelope;
        } catch {
          sendDataAck(sock, frame, { code: 200 }, startedAt);
          return;
        }

        const eventId =
          envelope.header?.event_id ?? headerOf(frame.headers, "message_id");
        const eventType = envelope.header?.event_type ?? "";

        if (frameType === "card" || eventType === "card.action.trigger") {
          const actionEvent = (envelope.event ??
            envelope) as FeishuCardActionEvent;
          const senderId = actionEvent.operator?.open_id;
          const messageRef = actionEvent.context?.open_message_id ?? "";
          const data =
            typeof actionEvent.action?.value?.data === "string"
              ? actionEvent.action.value.data
              : "";
          if (
            typeof senderId !== "string" ||
            !SENDER_FORMAT.test(senderId) ||
            data === ""
          ) {
            sendDataAck(sock, frame, { code: 200 }, startedAt);
            return;
          }
          if (eventId !== "" && !markSeen(`card:${eventId}`)) {
            sendDataAck(sock, frame, { code: 200 }, startedAt);
            return;
          }
          const callbackId = `cb:${nextSeq()}`;
          let settled = false;
          const sendAck = (toast?: string) => {
            if (settled) return;
            settled = true;
            const entry = pendingAcks.get(callbackId);
            if (entry !== undefined) {
              clearTimeout(entry.timer);
              pendingAcks.delete(callbackId);
            }
            const ackBody: Record<string, unknown> = { code: 200 };
            if (toast !== undefined && toast !== "") {
              ackBody.data = Buffer.from(
                JSON.stringify({ toast: { type: "info", content: toast } }),
              ).toString("base64");
            }
            sendDataAck(sock, frame, ackBody, startedAt);
          };
          const timer = setTimeout(sendAck, cardAckDeadlineMs);
          pendingAcks.set(callbackId, { timer, sendAck });

          const seq = nextSeq();
          const cb: ChannelCallback = {
            kind: "callback",
            id: seq,
            cursor: seq,
            senderId,
            callbackId,
            data,
            messageRef,
          };
          push(cb);
          return;
        }

        // Standard event frame: ACK immediately so Feishu does not retry.
        sendDataAck(sock, frame, { code: 200 }, startedAt);

        if (eventType !== "im.message.receive_v1" || !envelope.event) return;
        const rawMsg = envelope.event.message as
          | FeishuInboundMessage
          | undefined;
        const rawSender = (
          envelope.event.sender as
            | { sender_id?: { open_id?: string } }
            | undefined
        )?.sender_id?.open_id;
        const dedupKey = rawMsg?.message_id ?? eventId;
        if (dedupKey !== "" && !markSeen(`msg:${dedupKey}`)) return;
        if (
          typeof rawSender === "string" &&
          !allowDualDelivery(rawSender, rawMsg)
        )
          return;

        const parsed = parseInboundMessage(
          envelope.event,
          botOpenId,
          guilds,
          nextSeq,
          downloadResource,
        );
        if (parsed !== undefined) {
          typing.recordInbound(
            parsed.message.senderId,
            parsed.message.chat,
            parsed.rawMessageId,
          );
          push(parsed.message);
        }
      };

      const openSocket = async (): Promise<void> => {
        const endpoint = await fetchWsEndpoint(
          base,
          credentials,
          http,
          validateWsHost,
        );
        currentServiceId = endpoint.serviceId;
        if (options.pingIntervalMs === undefined)
          currentPingMs = endpoint.pingIntervalMs;

        await new Promise<void>((resolve, reject) => {
          let opened = false;
          let openedAt = 0;
          const sock = connect(endpoint.url);
          sock.binaryType = "arraybuffer";
          socket = sock;

          const connectTimeout = setTimeout(() => {
            if (opened) return;
            sock.close(4001);
            reject(new Error("Feishu WebSocket connection timed out"));
          }, options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);

          sock.onopen = () => {
            opened = true;
            openedAt = Date.now();
            consecutiveFailures = 0;
            clearTimeout(connectTimeout);
            startHeartbeat();
            resolve();
          };

          sock.onmessage = (event) => {
            const bytes = toBytes(event.data);
            if (bytes === undefined || bytes.length === 0) return;
            let frame: FeishuFrame;
            try {
              frame = decodeFrame(bytes);
            } catch {
              warn("[feishu] dropped malformed protobuf frame");
              return;
            }
            if (frame.method === METHOD_CONTROL) {
              if (headerOf(frame.headers, "type") === "pong") {
                awaitingPong = false;
                if (
                  options.pingIntervalMs === undefined &&
                  frame.payload &&
                  frame.payload.length > 0
                ) {
                  try {
                    const cfg = JSON.parse(
                      textDecoder.decode(frame.payload),
                    ) as { PingInterval?: number };
                    if (
                      typeof cfg.PingInterval === "number" &&
                      cfg.PingInterval > 0 &&
                      cfg.PingInterval * 1_000 !== currentPingMs
                    ) {
                      currentPingMs = cfg.PingInterval * 1_000;
                      startHeartbeat();
                    }
                  } catch {
                    // Ignore non-JSON pong payload.
                  }
                }
              }
              return;
            }
            if (frame.method === METHOD_DATA) handleDataFrame(sock, frame);
          };

          sock.onerror = () => {
            if (!opened) {
              clearTimeout(connectTimeout);
              reject(new Error("Feishu WebSocket error before open"));
            }
          };

          sock.onclose = (closeEvent) => {
            clearTimeout(connectTimeout);
            if (socket === sock) socket = undefined;
            clearTimers();
            if (!opened) {
              reject(
                new Error(
                  `Feishu WebSocket closed before open (code ${closeEvent.code})`,
                ),
              );
              return;
            }
            if (closed) return;
            const livedMs = Date.now() - openedAt;
            if (
              closeEvent.code === 4009 ||
              (shortLivedConflictMs > 0 && livedMs < shortLivedConflictMs)
            ) {
              shortLivedDrops += 1;
              if (
                closeEvent.code === 4009 ||
                shortLivedDrops >= SHORT_LIVED_CONFLICT_THRESHOLD
              ) {
                failSession(
                  new ChannelConflictError(
                    "Another client is using this Feishu bot credential",
                  ),
                );
                return;
              }
            } else {
              shortLivedDrops = 0;
            }
            reconnect();
          };
        });
      };

      function reconnect(): void {
        if (closed) return;
        consecutiveFailures += 1;
        if (consecutiveFailures > MAX_RECONNECTS) {
          failSession(
            new Error(
              `Feishu WebSocket disconnected after ${MAX_RECONNECTS} reconnect attempts`,
            ),
          );
          return;
        }
        const delay =
          (options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS) *
          2 ** (consecutiveFailures - 1);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = undefined;
          if (closed) return;
          openSocket().catch((error: unknown) => {
            if (
              error instanceof ChannelAuthError ||
              error instanceof ChannelConflictError
            ) {
              failSession(error);
              return;
            }
            reconnect();
          });
        }, delay);
      }

      await openSocket();

      const sendRawMessage = async (
        to: string,
        msgType: string,
        content: string,
        chat?: string | undefined,
      ): Promise<string | undefined> => {
        const receiveIdType = chat !== undefined ? "chat_id" : "open_id";
        const res = await api.request<{ message_id?: string }>(
          "send message",
          "POST",
          `/open-apis/im/v1/messages?receive_id_type=${receiveIdType}`,
          {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              receive_id: chat ?? to,
              msg_type: msgType,
              content,
            }),
          },
        );
        return res.data?.message_id;
      };

      return {
        kind: "poll",
        close: () => {
          closed = true;
          clearTimers();
          for (const pending of pendingAcks.values()) {
            clearTimeout(pending.timer);
          }
          pendingAcks.clear();
          socket?.close(1000);
          socket = undefined;
          wake?.();
        },
        baseline: async () => "0",
        poll: async (cursor): Promise<ChannelPoll> => {
          if (queue.length === 0 && failure === undefined && !closed) {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(done, longPollMs);
              function done(): void {
                clearTimeout(timer);
                wake = undefined;
                resolve();
              }
              wake = done;
            });
          }
          if (queue.length === 0 && failure !== undefined) throw failure;
          const after = Number(cursor || "0");
          const events = queue
            .splice(0)
            .filter((event) => Number(event.id) > after);
          let next = after;
          for (const event of events) {
            const id = Number(event.id);
            if (id > next) next = id;
          }
          return { events, cursor: String(next) };
        },
        setCommands: async () => {
          // Feishu bots do not expose a dynamic command-menu registration API.
        },
        send: async (to, text, buttons, chat) => {
          const messageId = await sendRawMessage(
            to,
            "interactive",
            buildCardJson(text, buttons),
            chat,
          );
          if (
            messageId !== undefined &&
            buttons !== undefined &&
            buttons.length > 0
          )
            setBounded(cardTexts, messageId, text, MAX_STORED_CARDS);
        },
        answer: async (callbackId, text) => {
          pendingAcks.get(callbackId)?.sendAck(text);
        },
        clearButtons: async (_to, messageRef) => {
          if (messageRef === "") return;
          const originalText = cardTexts.get(messageRef);
          if (originalText === undefined) return;
          cardTexts.delete(messageRef);
          await api.request(
            "clear buttons",
            "PATCH",
            `/open-apis/im/v1/messages/${encodeURIComponent(messageRef)}`,
            {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ content: buildCardJson(originalText) }),
            },
          );
        },
        typing: (to, chat) => typing.start(to, chat),
        stopTyping: (to, chat) => typing.stop(to, chat),
        sendFile: async (to, file: ChannelFile, caption, chat) => {
          const isImage = IMAGE_MIME_TYPES.has(file.contentType.toLowerCase());
          const limit = isImage
            ? MAX_IMAGE_UPLOAD_BYTES
            : MAX_FILE_UPLOAD_BYTES;
          if (file.bytes.length > limit)
            throw new Error(
              `File "${file.name}" is over Feishu's ${limit / (1024 * 1024)} MB limit`,
            );
          if (isImage) {
            const form = encodeMultipart([
              { name: "image_type", value: "message" },
              {
                name: "image",
                value: file.bytes,
                filename: file.name,
                contentType: file.contentType,
              },
            ]);
            const uploaded = await api.request<{ image_key?: string }>(
              "image upload",
              "POST",
              "/open-apis/im/v1/images",
              {
                headers: { "Content-Type": form.contentType },
                body: form.body,
                timeoutMs: UPLOAD_TIMEOUT_MS,
              },
            );
            if (!uploaded.data?.image_key)
              throw new Error("Feishu image upload returned no image_key");
            await sendRawMessage(
              to,
              "image",
              JSON.stringify({ image_key: uploaded.data.image_key }),
              chat,
            );
          } else {
            const form = encodeMultipart([
              {
                name: "file_type",
                value: feishuFileType(file.name, file.contentType),
              },
              { name: "file_name", value: file.name },
              {
                name: "file",
                value: file.bytes,
                filename: file.name,
                contentType: file.contentType,
              },
            ]);
            const uploaded = await api.request<{ file_key?: string }>(
              "file upload",
              "POST",
              "/open-apis/im/v1/files",
              {
                headers: { "Content-Type": form.contentType },
                body: form.body,
                timeoutMs: UPLOAD_TIMEOUT_MS,
              },
            );
            if (!uploaded.data?.file_key)
              throw new Error("Feishu file upload returned no file_key");
            await sendRawMessage(
              to,
              "file",
              JSON.stringify({ file_key: uploaded.data.file_key }),
              chat,
            );
          }
          if (caption.trim() !== "")
            await sendRawMessage(
              to,
              "interactive",
              buildCardJson(caption.trim()),
              chat,
            );
        },
      };
    },
  };
}
