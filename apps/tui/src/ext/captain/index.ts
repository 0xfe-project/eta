import type { CaptainResults } from "@eta/client-contracts";
import type { Extension, SlashCommand } from "../../extensions/types";
import { CONVERSATION_VIEW } from "../conversation/kind";
import { callErrorText } from "../kit/errors";
import { watchUser } from "../kit/watch-user";
import { captainMessages } from "./messages";

const captainCommand: SlashCommand = {
  name: "captain",
  args: [],
  summary: {
    en: "Open your conversation with Captain",
    zh: "打开和 Captain 的对话",
  },
  examples: [
    {
      input: "/captain",
      summary: { en: "Talk with Captain", zh: "和 Captain 对话" },
    },
  ],
  requiredOps: ["captain.direct"],
  run: async (ctx) => {
    const userMoved = watchUser(ctx);
    try {
      const { conversationId } = await ctx.wire.call<CaptainResults["direct"]>(
        "captain",
        "direct",
        {},
      );
      if (userMoved()) ctx.notify(ctx.messages(captainMessages)("ready"));
      else ctx.openTab({ kind: CONVERSATION_VIEW, id: conversationId });
    } catch (error) {
      userMoved();
      ctx.notify(
        ctx.messages(captainMessages)("failed", {
          error: callErrorText(error, ctx.locale),
        }),
        "error",
      );
    }
  },
};

const extension: Extension = {
  id: "captain",
  messages: captainMessages,
  commands: [captainCommand],
};

export default extension;
