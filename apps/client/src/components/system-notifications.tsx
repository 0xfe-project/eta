/**
 * System banners for waiting questions and Captain messages, raised when eta is not in front.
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
const captainPrefix = "eta:captain:";

/** Waiting bursts keep one banner; a changed Captain burst has new words worth replacing it. */
function fingerprint(notification: NotificationView): string {
  return notification.kind === "captain"
    ? `${notification.count}\u0000${notification.askedAt}\u0000${notification.excerpt}`
    : notification.id;
}

function notificationKey(notification: NotificationView): string {
  return `${notification.kind}:${notification.id}`;
}

export function SystemNotifications(props: {
  /** Captain's direct conversation id, which is not listed in `host.conversations()`. */
  captain?: () => string;
  /** Opens the conversation a notification is about, when its banner is pressed. */
  onOpen: (id: string) => void;
  /** Whether the user wants system notifications. */
  enabled: () => boolean;
}) {
  const host = useHost();
  follow(() => "notifications");
  /** The latest offered version of each notification, pruned as the host drops old bursts. */
  const offered = new Map<string, string>();
  /** A notification press that can arrive before its conversation is in the list. */
  const pressed = signal("");
  cleanup(
    onPress((id) => {
      const prefix = id.startsWith(captainPrefix)
        ? captainPrefix
        : id.startsWith(targetPrefix)
          ? targetPrefix
          : undefined;
      if (prefix === undefined) return;
      try {
        pressed.set(decodeURIComponent(id.slice(prefix.length)));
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
  // The first snapshot from a host is history: baseline it so opening eta does not replay old
  // Captain messages. A reconnect is different: the offered ids survive, even when a paused
  // connection is replaced with a new wire, so a new id is a message that arrived while away.
  let captainHost: string | undefined;
  let captainWire: object | undefined;
  let captainFresh = true;
  let captainBaseline = false;
  let heldSnapshot: unknown;
  effect(() => {
    const state = host.state();
    const hostOrigin = host.address()?.origin;
    const wire = host.subscriptionWire();
    const snapshot = state.targets.notifications;
    const hostChanged = hostOrigin !== captainHost;
    if (hostChanged) {
      captainHost = hostOrigin;
      offered.clear();
      captainFresh = true;
    }
    if (hostChanged || wire !== captainWire) {
      captainWire = wire;
      captainBaseline = false;
      heldSnapshot = snapshot;
    }
    const notifications = [
      ...host.list<NotificationView>("notifications", "pending"),
      ...host.list<NotificationView>("notifications", "captain"),
    ];
    const foreground = lifecycle() === "active";
    if (state.status === "open" && snapshot) {
      const present = new Set(notifications.map(notificationKey));
      for (const key of offered.keys())
        if (!present.has(key)) offered.delete(key);
    }
    if (state.status !== "open") {
      captainBaseline = false;
      heldSnapshot = snapshot;
    } else if (!captainBaseline && snapshot && snapshot !== heldSnapshot) {
      if (captainFresh) {
        for (const notification of notifications) {
          if (notification.kind === "captain")
            offered.set(
              notificationKey(notification),
              fingerprint(notification),
            );
        }
        captainFresh = false;
      }
      captainBaseline = true;
    }
    for (const notification of notifications) {
      if (notification.kind === "captain" && !captainBaseline) continue;
      const key = notificationKey(notification);
      const current = fingerprint(notification);
      if (offered.get(key) === current) continue;
      offered.set(key, current);
      // Eta is in front of the user, or the user asked for quiet: nothing to say.
      if (foreground || !props.enabled()) continue;
      banner(notification);
    }
  });
  function banner(notification: NotificationView) {
    if (notification.conversationId === null) return;
    if (notification.kind === "captain") {
      const name = host.conversation(notification.conversationId)?.name;
      const excerpt =
        notification.count > 1
          ? `${notification.excerpt} · ${uiText("moreQuestions", { count: notification.count - 1 })}`
          : notification.excerpt;
      const body = name ? `${name}: ${excerpt}` : excerpt;
      const id = `${captainPrefix}${encodeURIComponent(notification.conversationId)}`;
      void raise(id, uiText("captainMessage"), body).catch(() => {});
      return;
    }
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
