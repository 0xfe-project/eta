import type { Extension } from "../../extensions/types";
import { conversationCommands } from "./commands";
import { CONVERSATION_VIEW } from "./kind";
import { conversationMessages } from "./messages";
import { qualifiersSource, statusSource, titleSource } from "./tab-label";
import { ConversationView } from "./view";

const extension: Extension = {
  id: "conversation",
  messages: conversationMessages,
  commands: conversationCommands,
  views: [
    {
      kind: CONVERSATION_VIEW,
      create: (tab, ctx) => new ConversationView(tab, ctx),
      title: titleSource,
      status: statusSource,
      qualifiers: qualifiersSource,
    },
  ],
  activate: (ctx) => ctx.wire.subscribe("conversations"),
};

export default extension;
