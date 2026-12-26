import type { ConnectionController, WireClient } from "../../connection/types";
import type { Extension } from "../../extensions/types";
import { conversationCommands } from "./commands";
import { withdrawUnsent } from "./composer/upload";
import { inheritFeeds } from "./feed/store";
import { CONVERSATION_VIEW } from "./kind";
import { conversationMessages } from "./messages";
import { qualifiersSource, statusSource, titleSource } from "./tab-label";
import { ConversationView } from "./view";

const lastWires = new WeakMap<ConnectionController, WireClient>();

function carryOver(connection: ConnectionController, wire: WireClient): void {
  const before = lastWires.get(connection);
  if (before !== undefined && before !== wire) inheritFeeds(before, wire);
  lastWires.set(connection, wire);
}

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
  activate: (ctx) => {
    carryOver(ctx.connection, ctx.wire);
    const { wire } = ctx;
    const unsubscribe = wire.subscribe("conversations");
    const unwatch = ctx.connection.subscribe(() => {
      if (ctx.connection.getState().phase.name !== "stopped") return;
      withdrawUnsent(wire, ctx.drafts.close());
    });
    return () => {
      unwatch();
      unsubscribe();
    };
  },
};

export default extension;
