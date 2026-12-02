/**
 * The `notifications` plugin: what is worth saying outside the app.
 *
 * Separate sections: waiting questions, and the latest live Captain burst per conversation. A client
 * raises a banner for one it has not raised yet, and decides for itself when its window is in front.
 */
import type { InteractionView } from "@eta/client-contracts";
import type { Inbox } from "../inbox/inbox";
import type { CaptainNotifications } from "./notifications";
import { productPlugin, publish } from "../wire";
import { notificationsOf } from "./notifications";

export interface NotificationsPluginDeps {
  inbox: Inbox;
  captain: CaptainNotifications;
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
          captain: () => deps.captain.current(),
        }),
      ];
      return () => {
        for (const off of offs.splice(0)) off();
      };
    },
    applied,
  );
}
