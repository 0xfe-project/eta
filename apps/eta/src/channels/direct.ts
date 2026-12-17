import type { DirectPlatform } from "@eta/client-contracts";
import type { ChannelAdapter } from "./adapter";
import {
  DIRECT_PLATFORMS,
  directPlatforms,
  SLACK_CREDENTIAL,
} from "@eta/client-contracts";
import { ChannelAuthError } from "./adapter";

export type DirectInput = Parameters<ChannelAdapter["open"]>[0];

export const directAdapters = directPlatforms.map(
  (platform: DirectPlatform): ChannelAdapter => {
    const spec = DIRECT_PLATFORMS[platform];
    return {
      platform,
      name: spec.name,
      maxText: spec.maxText,
      buttons: false,
      commandMenu: false,
      maxCommands: 100,
      parseAccount(raw) {
        const id = raw.trim();
        if (!spec.account.test(id))
          throw new Error(`${spec.name} requires a valid ${spec.accountLabel}`);
        return id;
      },
      parseToken(raw) {
        const token = raw.trim();
        if (platform === "slack" && !SLACK_CREDENTIAL.test(token))
          throw new Error(
            "Slack requires both an App Token (xapp-) and a Bot Token (xoxb-).",
          );
        if (!token || /\s/.test(token))
          throw new Error(`${spec.name} requires a valid ${spec.secretLabel}`);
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
          if (error instanceof ChannelAuthError) throw error;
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
