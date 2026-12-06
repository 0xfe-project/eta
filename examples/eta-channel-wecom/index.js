import manifest from "./package.json" with { type: "json" };
import { openWeCom, parseSender } from "./session.js";

/** @type {import("@eta/plugin-sdk").Plugin<import("@eta/plugin-sdk").ChannelPluginContext>} */
const plugin = {
  name: manifest.name,
  inject: ["channelAdapters"],
  apply(ctx) {
    ctx.effect(() =>
      ctx.channelAdapters.register({
        apiVersion: 1,
        fields: [
          { key: "botId", label: "Bot ID" },
          { key: "secret", label: "Long-connection secret", secret: true },
          {
            key: "allowedGroups",
            label: "Allowed group chat IDs (comma-separated, or none)",
          },
        ],
        adapter: {
          platform: manifest.name,
          name: "WeCom (企业微信)",
          guilds: true,
          // Markdown has a 20,480 UTF-8 byte limit. Even four-byte characters fit.
          maxText: 5120,
          maxCommands: 0,
          buttons: false,
          commandMenu: false,
          parseSender,
          open: (input) => openWeCom(input),
        },
      }),
    );
  },
};

export default plugin;
