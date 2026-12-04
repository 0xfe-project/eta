import type { ChannelPlatformDescriptor } from "@eta/client-contracts";

export const officeChat = {
  id: "sample.office",
  label: "Office Chat",
  guilds: true,
  fields: [
    { key: "account", label: "Bot ID" },
    { key: "secret", label: "Bot secret", secret: true },
  ],
} as const satisfies ChannelPlatformDescriptor;
