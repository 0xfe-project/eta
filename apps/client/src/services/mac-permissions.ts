/**
 * The macOS privacy settings the desktop app runs into: what macOS says of each, checked without
 * raising a system prompt, and the page of System Settings where the user changes them.
 *
 * Checking is not requesting. Notifications are read from macOS; the folders and the local
 * network have no status macOS gives out without a prompt, so they read as not used yet.
 *
 * They are the app's own, Eta.app on this Mac. The host it starts runs under its answers; a host
 * it did not start, or one on another machine, answers to its own.
 */
import type { NotificationPermission } from "nsh";
import { effect, lifecycle, openUrl, platform, signal, untracked } from "nsh";
import {
  askPermission as askNotifications,
  permission as notificationPermission,
} from "./system-notifications";

export type MacPermission =
  | "notifications"
  | "desktop"
  | "documents"
  | "downloads"
  | "localNetwork";

/** The app runs as the macOS desktop app, whose settings these are. */
export const onMac = platform.os === "macos";

/** Every one the app runs into, in the order they are shown. */
export const macPermissions: readonly MacPermission[] = [
  "notifications",
  "desktop",
  "documents",
  "downloads",
  "localNetwork",
];

/**
 * What macOS says of one for this app. `notUsed`: Eta has not used it, so macOS has not asked
 * yet. `unknown`: macOS does not say (notifications to an unsigned build, the local network).
 */
export type PermissionState =
  | "granted"
  | "denied"
  | "notDetermined"
  | "notUsed"
  | "unknown";

/** What a check read of one. */
export interface PermissionReading {
  state: PermissionState;
}

const fromNotifications: Record<NotificationPermission, PermissionState> = {
  granted: "granted",
  denied: "denied",
  default: "notDetermined",
  unavailable: "unknown",
};

/** Checks one without raising a system prompt. */
async function readPermission(name: MacPermission): Promise<PermissionReading> {
  // macOS says nothing of the local network to an app, even after it asked.
  if (name === "localNetwork") return { state: "unknown" };
  if (name !== "notifications") return { state: "notUsed" };
  try {
    return { state: fromNotifications[await notificationPermission()] };
  } catch {
    return { state: "unknown" };
  }
}

const privacy = "x-apple.systempreferences:com.apple.preference.security";
const filesAndFolders = `${privacy}?Privacy_FilesAndFolders`;

/** Where the user turns each on or off. The local network has no page to link to: it is listed
 * in Privacy & Security. */
const settingsPages: Record<MacPermission, string> = {
  notifications: "x-apple.systempreferences:com.apple.preference.notifications",
  desktop: filesAndFolders,
  documents: filesAndFolders,
  downloads: filesAndFolders,
  localNetwork: privacy,
};

/** Whether the app can raise macOS's prompt for it, on the user's press. */
export function requestable(name: MacPermission): boolean {
  return name === "notifications";
}

/** Raises macOS's prompt for one, on the user's press; resolves once macOS answered. macOS asks
 * only once: after an answer the user changes it in System Settings. */
export async function requestPermission(name: MacPermission): Promise<void> {
  if (name === "notifications") await askNotifications();
}

/** Opens Privacy & Security in System Settings, where every one is listed; resolves with whether
 * macOS opened it. */
export async function openPrivacySettings(): Promise<boolean> {
  return (await openUrl(privacy)).opened;
}

/** Opens its page in System Settings; resolves with whether macOS opened it. */
export async function openPermissionSettings(
  name: MacPermission,
): Promise<boolean> {
  return (await openUrl(settingsPages[name])).opened;
}

/**
 * What macOS says of each, checked when made and again each time the app comes back to the
 * front: the user changes them in System Settings, outside the app. `undefined` until the first
 * check answers.
 */
export function createPermissionReading() {
  const readings = signal<Partial<Record<MacPermission, PermissionReading>>>(
    {},
  );
  const checking = signal(false);
  let round = 0;
  async function check() {
    const mine = ++round;
    checking.set(true);
    const read = await Promise.all(
      macPermissions.map(
        async (name) => [name, await readPermission(name)] as const,
      ),
    );
    // A later check started meanwhile: it says what is true now.
    if (mine !== round) return;
    readings.set(Object.fromEntries(read));
    checking.set(false);
  }
  let active = untracked(lifecycle) === "active";
  effect(() => {
    const now = lifecycle() === "active";
    if (now && !active) untracked(() => void check());
    active = now;
  });
  void check();
  return {
    reading: (name: MacPermission) => readings()[name],
    checking,
    check,
  };
}
