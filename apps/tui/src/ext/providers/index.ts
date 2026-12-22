import type { Extension, SlashCommand } from "../../extensions/types";
import { providersMessages } from "./messages";
import { providersView } from "./panel";

const providersCommand: SlashCommand = {
  name: "providers",
  args: [],
  summary: {
    en: "See and connect the model gateway's subscription accounts and API keys",
    zh: "查看与连接模型网关的订阅账号和 API key",
  },
  examples: [
    {
      input: "/providers",
      summary: {
        en: "Connect a Codex, Grok or Google AI Studio account",
        zh: "连接 Codex、Grok 或 Google AI Studio 账号",
      },
    },
  ],
  requiredOps: [],
  run: (ctx) => {
    ctx.openLayer((handle) => providersView(ctx, handle));
  },
};

const extension: Extension = {
  id: "providers",
  messages: providersMessages,
  commands: [providersCommand],
};

export default extension;
