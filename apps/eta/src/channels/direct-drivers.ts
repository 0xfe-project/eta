/**
 * Per-platform driver descriptors for Direct IM channels.
 *
 * Each {@link DirectPlatformDriver} declares all platform-specific policies (account normalization,
 * rich-message splitting, WebSocket egress/URL rules, HTTP auth/content error classification,
 * inbox routing/command normalization/avatar hosts, and connection error formatting) in one
 * exhaustive `Record<DirectPlatform, DirectPlatformDriver>`, eliminating scattered platform
 * switches across `direct.ts`, `direct-network.ts`, `direct-inbox.ts`, and `direct-runtime.ts`.
 */
import type { DirectPlatform } from "@eta/client-contracts";
import type { ChannelAdapter } from "./adapter";
import type { Route } from "./direct-inbox";
import { ChannelTimeoutError } from "./adapter";
import { feishuPieces } from "./feishu-markdown";

export type DirectInput = Parameters<ChannelAdapter["open"]>[0];

export type DirectConnectionStage =
  | "gateway"
  | "handshake"
  | "hello"
  | "identity"
  | "stream";

export class FeishuContentError extends Error {}

const feishuStages = {
  gateway: "gateway request",
  resolution: "gateway resolution",
  handshake: "WebSocket handshake",
  hello: "connection",
  identity: "bot identity",
  stream: "connection",
} as const;

function safeNetworkReason(error: unknown): string | undefined {
  const event =
    typeof error === "object" && error
      ? (error as { error?: unknown; message?: unknown })
      : undefined;
  const messageOf = (value: unknown) =>
    typeof value === "object" && value && "message" in value
      ? (value as { message?: unknown }).message
      : undefined;
  const messages = [
    messageOf(event?.error),
    event?.message,
    messageOf(error),
    error instanceof Error ? error.message : undefined,
  ].filter(
    (message): message is string =>
      typeof message === "string" && Boolean(message),
  );
  const unique = [...new Set(messages)];
  if (!unique.length) return undefined;
  const reason = unique
    .join(" ")
    .replace(/\b(?:https?|wss?):\/\/[^\s<>"\x27]+/gi, "[address]")
    .replace(
      /(?:authorization|access[_-]?token|access[_-]?key|app[_-]?secret|tenant[_-]?access[_-]?token|token|secret|signature|sig|ticket)\s*[:=]\s*(?:(?:Basic|Bearer)\s+)?[^,\s}]+/gi,
      "[credential redacted]",
    )
    .replace(/\b(?:Bearer|Basic)\s+\S+/gi, "[credential redacted]")
    .replace(
      /"(?:token|access[_-]?key|access[_-]?token|secret|signature|sig|ticket)"\s*:\s*"[^"]*"/gi,
      "[credential redacted]",
    )
    .replace(/[?&][a-z][\w.-]*=[^\s&]+/gi, "[query redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return reason ? reason.slice(0, 240) : undefined;
}

export class DirectConnectionError extends Error {
  constructor(platform: string, stage: string, cause?: unknown) {
    const reason = safeNetworkReason(cause);
    super(
      `${platform} ${stage}${reason ? `: ${reason}` : ". Check network access."}`,
    );
    this.name = "DirectConnectionError";
  }
}

export function directConnectionError(
  platform: string,
  stage: string,
  cause?: unknown,
) {
  return new DirectConnectionError(platform, stage, cause);
}

export class FeishuConnectionError extends Error {
  constructor(stage: keyof typeof feishuStages, cause?: unknown) {
    const reason = safeNetworkReason(cause);
    super(`Feishu ${feishuStages[stage]} failed${reason ? `: ${reason}` : ""}`);
    this.name = "FeishuConnectionError";
  }
}

// Only fixed, local diagnostics may cross the adapter boundary. Never expose a gateway URL or SDK error.
const kookFailures = {
  gateway: "gateway request failed. Check HTTPS access and WebSocket mode.",
  address: "gateway address rejected. Report this stage without the URL.",
  host: "gateway host not supported. Report this stage without the URL.",
  port: "gateway port not supported. Report this stage without the URL.",
  resolution: "gateway resolution failed. Check DNS and network policy.",
  handshake: "WebSocket handshake failed. Check TLS and proxy settings.",
  hello: "HELLO failed. Check the WebSocket connection and retry.",
  expired: "HELLO expired. Reconnecting with a fresh gateway.",
  identity: "Bot ID lookup failed. Check access to the KOOK API.",
  stream: "connection interrupted. Check WebSocket access.",
};

export class KookConnectionError extends Error {
  constructor(stage: keyof typeof kookFailures, timeout = false) {
    super(`KOOK ${kookFailures[stage]}${timeout ? " Timed out." : ""}`);
  }
}

interface DirectHttpResponseData {
  access_token?: string;
  error?: unknown;
  code?: number;
  msg?: string;
  ok?: boolean;
}

interface DirectHttpPolicy {
  readonly host: (host: string, input: DirectInput) => boolean;
  readonly emptyOnMissing?: (path: string) => boolean;
  readonly putPath?: (path: string) => string;
  readonly failed?: (data: DirectHttpResponseData) => boolean;
  readonly denied?: (
    status: number,
    data: DirectHttpResponseData,
    host: string,
    path: string,
  ) => boolean;
  readonly authErrorMessage?: (path: string) => string | undefined;
  readonly classifyResponseError?: (
    status: number,
    data: DirectHttpResponseData,
  ) => Error | undefined;
}

interface DirectWsPolicy {
  readonly host: (host: string) => boolean;
  readonly rejectHash?: boolean;
  readonly skipAddressPin?: boolean;
  readonly invalidUrlError?: (url: URL | null) => Error;
  readonly resolutionError?: (cause: unknown) => Error;
}

interface DirectInboxPolicy {
  readonly avatarHosts?: RegExp;
  readonly alwaysPushUnsolicited?: boolean;
  readonly unsolicitedContext?: (
    route: Route,
    history: ReadonlyMap<string, Route>,
  ) => Route;
  readonly normalizeCommandText?: (text: string) => string;
  readonly menuCommands?: readonly string[];
  readonly threadScopedActions?: boolean;
  readonly fallbackToTextOnCardError?: (error: unknown) => boolean;
}

interface DirectPlatformDriver {
  readonly pieces?: ChannelAdapter["pieces"];
  readonly normalizeAccount?: (id: string) => string;
  readonly ws?: DirectWsPolicy;
  readonly http?: DirectHttpPolicy;
  readonly inbox?: DirectInboxPolicy;
  readonly helloTimeoutMs?: number;
  readonly formatConnectionError?: (
    stage: DirectConnectionStage,
    error: unknown,
    specName: string,
  ) => Error;
  readonly isSafeOpenError?: (error: unknown) => boolean;
}

const forbidden = (status: number) => status === 403;
const feishuHost = (host: string) => host.endsWith(".feishu.cn");
const kookApiHost = (host: string) => host.endsWith(".kookapp.cn");
const kookStreamHost = (host: string) =>
  kookApiHost(host) || host === "nws.kaiheila.cn";

const SLACK_DENIED_ERRORS = new Set([
  "invalid_auth",
  "not_authed",
  "token_revoked",
  "token_expired",
  "missing_scope",
  "account_inactive",
  "not_allowed_token_type",
  "socket_mode_disabled",
]);

const feishuDriver: DirectPlatformDriver = {
  pieces: feishuPieces,
  ws: {
    host: feishuHost,
    skipAddressPin: true,
    resolutionError: (cause) => new FeishuConnectionError("resolution", cause),
  },
  http: {
    host: feishuHost,
    denied: (_status, data) => data.code === 10003,
    // Only a definite content rejection allows a second send in another format.
    classifyResponseError: (status, data) =>
      status === 400 &&
      (data.code === 230025 ||
        data.code === 230099 ||
        data.code === 230054 ||
        (data.code === 230001 && /content/i.test(data.msg ?? "")))
        ? new FeishuContentError("Feishu rejected the message content.")
        : undefined,
  },
  inbox: {
    avatarHosts:
      /(^|\.)(?:feishu\.cn|feishucdn\.com|larksuite\.com|byteimg\.com)$/,
    fallbackToTextOnCardError: (error) => error instanceof FeishuContentError,
  },
  formatConnectionError: (stage, error) =>
    new FeishuConnectionError(stage, error),
  isSafeOpenError: (error) => error instanceof FeishuConnectionError,
};

const kookDriver: DirectPlatformDriver = {
  ws: {
    // KOOK also returns this legacy hostname for WSS. It is not a REST endpoint.
    host: kookStreamHost,
    rejectHash: true,
    invalidUrlError: (url) => {
      if (url && !kookStreamHost(url.hostname))
        return new KookConnectionError("host");
      if (url?.port) return new KookConnectionError("port");
      return new KookConnectionError("address");
    },
    resolutionError: () => new KookConnectionError("resolution"),
  },
  http: {
    host: kookApiHost,
    authErrorMessage: (path) =>
      path.startsWith("/gateway/")
        ? "KOOK gateway rejected authentication. Check Bot Token access."
        : path === "/user/me"
          ? "KOOK Bot ID lookup rejected authentication. Check Bot Token access."
          : undefined,
  },
  inbox: {
    avatarHosts: /(^|\.)(?:kookapp\.cn|kookapp\.com|kaiheila\.cn)$/,
  },
  // KOOK requires a HELLO within six seconds of opening the socket.
  helloTimeoutMs: 6000,
  formatConnectionError: (stage, error) =>
    new KookConnectionError(stage, error instanceof ChannelTimeoutError),
  isSafeOpenError: (error) => error instanceof KookConnectionError,
};

const qqDriver: DirectPlatformDriver = {
  ws: {
    host: (host) => host === "api.bot.qq.com" || host === "api.sgroup.qq.com",
  },
  http: {
    host: (host) => host === "api.bot.qq.com" || host === "bots.qq.com",
    denied: (status, data, host) =>
      forbidden(status) ||
      (host === "bots.qq.com" &&
        status < 500 &&
        status !== 429 &&
        !data.access_token),
  },
  inbox: {
    avatarHosts: /^q\.qlogo\.cn$/,
    alwaysPushUnsolicited: true,
  },
};

const slackDriver: DirectPlatformDriver = {
  ws: {
    host: (host) =>
      /^(?:wss(?:-\d+)?|wss-primary|wss-backup)\.slack\.com$/.test(host),
  },
  http: {
    host: (host) => host === "slack.com",
    failed: (data) => !data.ok,
    denied: (_status, data) =>
      typeof data.error === "string" && SLACK_DENIED_ERRORS.has(data.error),
  },
  inbox: {
    avatarHosts: /(^|\.)slack-edge\.com$/,
    unsolicitedContext: (route) => ({ room: route.room! }),
    // Slack consumes slash commands before they reach message.im.
    normalizeCommandText: (text) => text.trim().replace(/^!/, "/"),
    threadScopedActions: true,
  },
};

const wecomDriver: DirectPlatformDriver = {
  ws: {
    host: (host) => host === "openws.work.weixin.qq.com",
  },
};

const dingtalkDriver: DirectPlatformDriver = {
  ws: {
    host: (host) =>
      host === "wss-open-connection.dingtalk.com" ||
      host === "wss-open-connection.dingtalk.com.cn",
  },
  http: {
    host: (host) => host === "api.dingtalk.com" || host === "oapi.dingtalk.com",
    // A malformed card or unsupported media format is not an authentication failure.
    denied: (status, _data, _host, path) =>
      forbidden(status) || (status === 400 && path.endsWith("/accessToken")),
  },
  inbox: {
    avatarHosts: /(^|\.)(?:alicdn\.com|dingtalk\.com)$/,
  },
};

const matrixDriver: DirectPlatformDriver = {
  http: {
    // New accounts have no m.direct event until they mark the first private room.
    emptyOnMissing: (path) => path.endsWith("/account_data/m.direct"),
    // Satori 4.4 seeds transaction IDs in [0,1000]. Avoid reuse across restarts.
    putPath: (path) =>
      path.replace(
        /\/send\/m\.room\.message\/\d+$/,
        `/send/m.room.message/${crypto.randomUUID()}`,
      ),
    host: (host, input) => host === input.accountId!.split(":")[1],
    denied: forbidden,
  },
};

const lineDriver: DirectPlatformDriver = {
  http: {
    host: (host) => host === "api.line.me",
    denied: forbidden,
  },
  inbox: {
    avatarHosts: /(^|\.)(?:line-scdn\.net|line-apps\.com)$/,
    menuCommands: ["menu", "help"],
  },
};

const whatsappDriver: DirectPlatformDriver = {
  http: {
    host: (host) => host === "graph.facebook.com",
    // A malformed card or unsupported media format is not an authentication failure.
    denied: (status, data, _host, path) =>
      forbidden(status) ||
      (status === 400 &&
        (path.endsWith("/phone_numbers") ||
          (typeof data.error === "object" &&
            data.error !== null &&
            (data.error as { code?: unknown }).code === 190))),
  },
  inbox: {
    unsolicitedContext: (_route, history) => ({
      expires: Math.max(...Array.from(history.values(), (r) => r.expires ?? 0)),
    }),
    menuCommands: ["menu", "help"],
  },
};

const teamsDriver: DirectPlatformDriver = {
  normalizeAccount: (id) => id.toLowerCase(),
};

/** Exhaustive per-platform driver table; TypeScript enforces every {@link DirectPlatform} key. */
export const DIRECT_DRIVERS: Record<DirectPlatform, DirectPlatformDriver> = {
  feishu: feishuDriver,
  kook: kookDriver,
  qq: qqDriver,
  slack: slackDriver,
  wecom: wecomDriver,
  dingtalk: dingtalkDriver,
  matrix: matrixDriver,
  line: lineDriver,
  whatsapp: whatsappDriver,
  teams: teamsDriver,
};
