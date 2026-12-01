/**
 * The `notifications` plugin: what is worth saying outside the app.
 *
 * One target with one section: the notifications, one per conversation, with the count of what
 * waits under each. A client raises a banner for one it has not raised yet, and decides for itself
 * when the window is in front of the user.
 */
import type { InteractionView } from "@eta/client-contracts";
import type { Inbox } from "../inbox/inbox";
import { productPlugin, publish } from "../wire";
import { notificationsOf } from "./notifications";

export interface NotificationsPluginDeps {
  inbox: Inbox;
  /**
   * The questions the user may answer where they stand; the others are somebody else's to
   * answer, and a banner for them would only point at something that does not open.
   */
  visible?: ((interaction: InteractionView) => boolean) | undefined;
}

export function notificationsPlugin(
  deps: NotificationsPluginDeps,
  applied: () => void,
) {
  const { inbox } = deps;
  return productPlugin(
    "notifications",
    (ctx) => {
      const { wire } = ctx;
      const offs = [
        publish(wire, "notifications", {
          pending: () =>
            notificationsOf(
              inbox
                .list()
                .filter((interaction) => interaction.status === "pending")
                .filter((interaction) => deps.visible?.(interaction) ?? true),
            ),
        }),
      ];
      return () => {
        for (const off of offs.splice(0)) off();
      };
    },
    applied,
  );
}
