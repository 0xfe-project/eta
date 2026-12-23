import type { ShellContext } from "../../../extensions/types";
import type { Written } from "../../conversation/composer/undelivered";
import { agentsOf } from "../../../extensions/eager-lists";
import { translatorFor } from "../../../i18n/messages";
import { ordinaryAgents } from "../../kit/captain";
import { manageMessages } from "../messages";
import { newConversationView } from "./view";

/** The ops `/new` calls. */
export const NEW_CONVERSATION_OPS = [
  "places.capabilities",
  "places.search",
  "places.list",
  "places.resolve",
  "projects.create",
  "conversations.create",
] as const;

export function openNewConversation(
  ctx: ShellContext,
  path: string | undefined,
  message?: Written,
): void {
  if (ordinaryAgents(agentsOf(ctx.wire.store.getState())).length === 0) {
    ctx.notify(translatorFor(manageMessages, ctx.locale)("noAgents"), "error");
    return;
  }
  ctx.openLayer((handle) => newConversationView(ctx, handle, path, message));
}
