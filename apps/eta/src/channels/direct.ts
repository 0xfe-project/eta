import type { DirectPlatform } from "@eta/client-contracts";
import type { ChannelAdapter } from "./adapter";
import { directPlatform, directPlatforms } from "@eta/client-contracts";
import { ChannelAuthError } from "./adapter";
import { feishuPieces } from "./feishu-markdown";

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
            error instanceof KookConnectionError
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
