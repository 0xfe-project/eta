import type { DirectPlatform } from "@eta/client-contracts";
import type { ChannelAdapter } from "./adapter";
import { directPlatform, directPlatforms } from "@eta/client-contracts";
import { ChannelAuthError } from "./adapter";
import {
  DIRECT_DRIVERS,
  DirectConnectionError,
  directConnectionError,
  FeishuConnectionError,
  KookConnectionError,
} from "./direct-drivers";

export type { DirectInput } from "./direct-drivers";
export { directConnectionError, FeishuConnectionError, KookConnectionError };

export const directAdapters: ChannelAdapter[] = directPlatforms.map(
  (platform: DirectPlatform): ChannelAdapter => {
    const spec = directPlatform(platform);
    const driver = DIRECT_DRIVERS[platform];
    return {
      platform,
      name: spec.name,
      maxText: spec.maxText,
      pieces: driver.pieces,
      buttons: spec.buttons,
      commandMenu: spec.buttons,
      maxCommands: 100,
      parseAccount(raw) {
        const id = raw.trim();
        if (!spec.account.test(id))
          throw new Error(`${spec.name} requires a valid ${spec.accountLabel}`);
        return driver.normalizeAccount ? driver.normalizeAccount(id) : id;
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
            error instanceof DirectConnectionError ||
            driver.isSafeOpenError?.(error)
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
