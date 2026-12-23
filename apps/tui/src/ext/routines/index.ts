import type { Extension, SlashCommand } from "../../extensions/types";
import { routinesMessages } from "./messages";
import { routinesView } from "./view";

const routinesCommand: SlashCommand = {
  name: "routines",
  args: [],
  summary: {
    en: "See the automations, run one or switch it off",
    zh: "查看自动化，手动运行或停用",
  },
  examples: [
    {
      input: "/routines",
      summary: {
        en: "List the automations, failed ones first",
        zh: "列出自动化，失败的排在前面",
      },
    },
  ],
  requiredOps: ["routines.run", "routines.update"],
  run: (ctx) => {
    ctx.openLayer((handle) => routinesView(ctx, handle));
  },
};

const extension: Extension = {
  id: "routines",
  messages: routinesMessages,
  commands: [routinesCommand],
};

export default extension;
