/**
 * Shared system desktop notification bindings (`PLAT-01`).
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

export const SYSTEM_NOTIFICATION_TARGET_PREFIX = "eta:waiting:";
export const SYSTEM_NOTIFICATION_CAPTAIN_PREFIX = "eta:captain:";

/** Extracts the encoded target conversation ID from a notification identifier. */
export function parseNotificationTarget(id: string): string | undefined {
  const prefix = [
    SYSTEM_NOTIFICATION_TARGET_PREFIX,
    SYSTEM_NOTIFICATION_CAPTAIN_PREFIX,
  ].find((p) => id.startsWith(p));
  if (prefix === undefined) return undefined;
  try {
    return decodeURIComponent(id.slice(prefix.length));
  } catch {
    // An old or malformed notification has nowhere useful to go.
    return undefined;
  }
}

/**
 * Subscribes to host `notifications` targets and raises desktop banners when backgrounded
 * and enabled, forwarding banner presses to `onOpen(conversationId)`.
 */
export function bindSystemNotifications(props: {
  /** Captain's direct conversation id, which is not listed in `host.conversations()`. */
  captain?: () => string;
  /** Opens the conversation a notification is about, when its banner is pressed. */
  onOpen: (id: string) => void;
  /** Whether the user wants to be told what waits. */
  enabled: () => boolean;
}): void {
  const host = useHost();
  follow(() => "notifications");
  /** The notifications already offered: one banner each, never twice. */
  const offered = new Set<string>();
  /** A notification press that can arrive before its conversation is in the list. */
  const pressed = signal("");
  cleanup(
    onPress((id) => {
      const target = parseNotificationTarget(id);
      if (target !== undefined) pressed.set(target);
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
  // Captain's latest reply. What the first snapshot from a host holds is history, not news: it is
  // only marked as seen. A reconnect to the same host keeps what was seen, so a reply that came
  // while the wire was down still gets its banner.
  const seenCaptain = new Set<string>();
  let captainOrigin: string | undefined;
  let baselined = false;
  effect(() => {
    // Another host starts from an empty state, so its first snapshot is its history.
    const origin = host.address()?.origin;
    if (origin !== captainOrigin) {
      captainOrigin = origin;
      baselined = false;
      seenCaptain.clear();
    }
    if (host.state().targets.notifications === undefined) return;
    const foreground = lifecycle() === "active";
    for (const notification of host.list<NotificationView>(
      "notifications",
      "captain",
    )) {
      if (seenCaptain.has(notification.id)) continue;
      seenCaptain.add(notification.id);
      if (!baselined || foreground || !props.enabled()) continue;
      captainBanner(notification);
    }
    baselined = true;
  });
  function captainBanner(notification: NotificationView) {
    if (notification.conversationId === null) return;
    const id = `${SYSTEM_NOTIFICATION_CAPTAIN_PREFIX}${encodeURIComponent(notification.conversationId)}`;
    void raise(id, uiText("captainMessage"), notification.excerpt).catch(
      () => {},
    );
  }
  function banner(notification: NotificationView) {
    if (notification.conversationId === null) return;
    const name = notification.agentId
      ? (host.agent(notification.agentId)?.name ?? uiText("agent"))
      : uiText("agent");
    const body =
      notification.count > 1
        ? `${notification.excerpt} · ${uiText("moreQuestions", { count: notification.count - 1 })}`
        : notification.excerpt;
    const id = `${SYSTEM_NOTIFICATION_TARGET_PREFIX}${encodeURIComponent(notification.conversationId)}`;
    void raise(
      id,
      uiText("questionFromWithCount", { value1: name }),
      body,
    ).catch(() => {});
  }
}
