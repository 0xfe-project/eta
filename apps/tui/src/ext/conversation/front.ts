import type { ShellContext, SlashCommand } from "../../extensions/types";
import { commandUsage } from "../../extensions/usage";
import { translatorFor } from "../../i18n/messages";
import { CONVERSATION_VIEW } from "./kind";
import { conversationMessages } from "./messages";

export const texts = (ctx: ShellContext) =>
  translatorFor(conversationMessages, ctx.locale);

export function usageError(ctx: ShellContext, command: SlashCommand): void {
  ctx.notify(texts(ctx)("usage", { usage: commandUsage(command) }), "error");
}

export function frontConversation(ctx: ShellContext): string | undefined {
  const tab = ctx.activeTab;
  if (tab?.kind === CONVERSATION_VIEW) return tab.id;
  ctx.notify(texts(ctx)("openFirst"), "error");
  return undefined;
}
