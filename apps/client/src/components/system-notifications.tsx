/**
 * The system banner for what is waiting: raised when eta is not in front of the user.
 *
 * The host says what is worth saying, one notification per conversation; this raises a system
 * banner for a notification it has not raised yet, and stays quiet when eta is in front of the
 * user or when the user asked for quiet.
 */
import type { NotificationView } from "@eta/client-contracts";
import { cleanup, effect, lifecycle, signal } from "nsh";
import { uiText } from "../i18n";
import { follow, useHost } from "../services/host";
import { onPress, raise } from "../services/system-notifications";

const targetPrefix = "eta:waiting:";

export function SystemNotifications(props: {
  /** Captain's direct conversation id, which is not listed in `host.conversations()`. */
  captain?: () => string;
  /** Opens the conversation a notification is about, when its banner is pressed. */
  onOpen: (id: string) => void;
  /** Whether the user wants to be told what waits. */
  enabled: () => boolean;
}) {
  const host = useHost();
  follow(() => "notifications");
  /** The notifications already offered: one banner each, never twice. */
  const offered = new Set<string>();
  /** A notification press that can arrive before its conversation is in the list. */
  const pressed = signal("");
  cleanup(
    onPress((id) => {
      if (!id.startsWith(targetPrefix)) return;
      try {
        pressed.set(decodeURIComponent(id.slice(targetPrefix.length)));
      } catch {
        // An old or malformed notification has nowhere useful to go.
      }
    }),
  );
  effect(() => {
    const id = pressed();
    if (!id) return;
    if (
      id === props.captain?.() ||
      host.conversations().some((conversation) => conversation.id === id)
    ) {
      pressed.set("");
      props.onOpen(id);
    }
  });
  effect(() => {
    const notifications = host.list<NotificationView>(
      "notifications",
      "pending",
    );
    const foreground = lifecycle() === "active";
    for (const notification of notifications) {
      if (offered.has(notification.id)) continue;
      offered.add(notification.id);
      // Eta is in front of the user, or the user asked for quiet: nothing to say.
      if (foreground || !props.enabled()) continue;
      banner(notification);
    }
  });
  function banner(notification: NotificationView) {
    if (notification.conversationId === null) return;
    const name = notification.agentId
      ? (host.agent(notification.agentId)?.name ?? uiText("agent"))
      : uiText("agent");
    const body =
      notification.count > 1
        ? `${notification.excerpt} · ${uiText("moreQuestions", { count: notification.count - 1 })}`
        : notification.excerpt;
    const id = `${targetPrefix}${encodeURIComponent(notification.conversationId)}`;
    void raise(
      id,
      uiText("questionFromWithCount", { value1: name }),
      body,
    ).catch(() => {});
  }
  return null;
}
