/**
 * System notifications: what is waiting for the user, said outside the app.
 *
 * `nsh` owns the platform bridge: it raises the browser's banner on web and the system's banner
 * on native platforms, and reports a press with the notification id.
 */
import type { NotificationPermission } from "nsh";
import { Notifications, signal, Storage } from "nsh";

/** The system's answer, including platforms that have no banner. */
export async function permission(): Promise<NotificationPermission> {
  return await Notifications.permission();
}

/**
 * Asks the system for its banners. A browser only answers when a person asked for it, so this
 * belongs where the user turns notifications on, never on load.
 */
export async function askPermission(): Promise<NotificationPermission> {
  return await Notifications.requestPermission();
}

/**
 * Raises one banner, if the system allows them. The notification id carries its conversation so
 * `onPress` can take the user to it, including when the press starts the app.
 */
export async function raise(
  id: string,
  title: string,
  body: string,
): Promise<boolean> {
  return await Notifications.show({ id, title, body, silent: true });
}

/**
 * When the user presses one of eta's notifications, call its destination. The id can be read when
 * the app was started by that press too; `nsh` keeps it for the first listener.
 */
export function onPress(listener: (id: string) => void): () => void {
  return Notifications.on("press", ({ id }) => listener(id));
}

const enabledKey = "eta.notifications.enabled";

/**
 * Whether the user wants to be told what waits: the switch in Settings › Notifications. It is
 * on unless the user turned it off; the quiet it asks for leaves the in-app surfaces untouched.
 */
export function createNotificationPreference() {
  const enabled = signal(true);
  let changed = false;
  void Storage.getItem(enabledKey)
    .then((value) => {
      if (!changed) enabled.set(value !== "false");
    })
    .catch(() => {});
  function changeEnabled(next: boolean) {
    changed = true;
    enabled.set(next);
    void Storage.setItem(enabledKey, String(next)).catch(() => {});
  }
  return { enabled, changeEnabled };
}
