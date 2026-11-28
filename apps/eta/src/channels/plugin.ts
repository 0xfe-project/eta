/**
 * The `channels` plugin: the register of chat-platform accounts whose direct messages are written
 * into a conversation, and what to do with them.
 *
 * The list is eager (a client draws its channels from `hello`). The rules and the readers are not
 * here (`service.ts`): this file is the surface in front of them.
 */
import type { ChannelPlatform } from "@eta/client-contracts";
import type { ChannelService } from "./service";
import { Args, productPlugin, publish } from "../wire";

export interface ChannelsDeps {
  service: ChannelService;
}

export function channelsPlugin(deps: ChannelsDeps, applied: () => void) {
  const { service } = deps;
  return productPlugin(
    "channels",
    (ctx) => {
      const { wire } = ctx;
      service.start();

      const offs = [
        publish(
          wire,
          "channels",
          { list: () => service.list() },
          { eager: true },
        ),

        wire.handle("channels", "add", async (call) => {
          const args = new Args(call);
          const conversationId = args.nullableString("conversationId");
          return {
            result: {
              channel: await service.add({
                platform: args.string("platform") as ChannelPlatform,
                name: args.string("name"),
                token: args.string("token"),
                allowedSenders: args.strings("allowedSenders"),
                conversationId: conversationId ?? null,
                enabled: args.optionalBoolean("enabled") ?? false,
              }),
            },
          };
        }),

        wire.handle("channels", "update", async (call) => {
          const args = new Args(call);
          const name = args.optionalString("name");
          const token = args.optionalString("token");
          const allowedSenders = args.optionalStrings("allowedSenders");
          const conversationId = args.nullableString("conversationId");
          return {
            result: {
              channel: await service.update(args.string("channelId"), {
                name,
                token,
                allowedSenders,
                conversationId,
              }),
            },
          };
        }),

        wire.handle("channels", "remove", (call) => {
          const id = new Args(call).string("channelId");
          service.remove(id);
          return { result: { channelId: id } };
        }),

        wire.handle("channels", "setEnabled", async (call) => {
          const args = new Args(call);
          const enabled = args.optionalBoolean("enabled");
          if (enabled === undefined)
            throw new Error("channels.setEnabled needs enabled");
          return {
            result: {
              channel: await service.setEnabled(
                args.string("channelId"),
                enabled,
              ),
            },
          };
        }),
      ];
      return async () => {
        for (const off of offs.splice(0)) off();
        await service.stop();
      };
    },
    applied,
  );
}
