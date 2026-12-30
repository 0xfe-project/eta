import type { DirectPlatform } from "@eta/client-contracts";
import type { ChannelAdapter } from "./adapter";
import { directPlatform, directPlatforms } from "@eta/client-contracts";
import { ChannelAuthError } from "./adapter";
import { feishuPieces } from "./feishu-markdown";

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

class DirectConnectionError extends Error {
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

export type DirectInput = Parameters<ChannelAdapter["open"]>[0];

export const directAdapters = directPlatforms.map(
  (platform: DirectPlatform): ChannelAdapter => {
    const spec = directPlatform(platform);
    return {
      platform,
      name: spec.name,
      maxText: spec.maxText,
      pieces: platform === "feishu" ? feishuPieces : undefined,
      buttons: spec.buttons,
      commandMenu: spec.buttons,
      maxCommands: 100,
      parseAccount(raw) {
        const id = raw.trim();
        if (!spec.account.test(id))
          throw new Error(`${spec.name} requires a valid ${spec.accountLabel}`);
        return platform === "teams" ? id.toLowerCase() : id;
      },
      parseToken(raw) {
        const token = raw.trim();
        if (
          !token ||
          /\s/.test(token) ||
          (spec.credential && !spec.credential.test(token))
        ) {
          const labels = [spec.appLabel, spec.verifyLabel, spec.secretLabel]
            .filter(Boolean)
            .join(", ");
          throw new Error(`${spec.name} requires valid ${labels}`);
        }
        return token;
      },
      parseSender(raw) {
        const id = raw.trim();
        if (!spec.sender.test(id))
          throw new Error(`Invalid ${spec.name} sender ID`);
        return id;
      },
      async open(input) {
        try {
          const { openDirect } = await import("./direct-runtime");
          return await openDirect(platform, input);
        } catch (error) {
          if (
            error instanceof ChannelAuthError ||
            error instanceof KookConnectionError ||
            error instanceof FeishuConnectionError ||
            error instanceof DirectConnectionError
          )
            throw error;
          throw new Error(
            `${
              spec.name
            } connection failed. Check network and bot permissions.`,
          );
        }
      },
    };
  },
);
