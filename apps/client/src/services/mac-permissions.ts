/**
 * The macOS privacy settings the desktop app runs into: what macOS says of each, read without
 * asking the user, and the page of System Settings where the user changes it.
 *
 * They are the app's own, Eta.app on this Mac. The host it starts runs under its answers; a host
 * it did not start, or one on another machine, answers to its own.
 */
import type { NotificationPermission } from "nsh";
import { effect, lifecycle, openUrl, signal, untracked } from "nsh";
import { permission as notificationPermission } from "./system-notifications";

type MacPermission =
  | "notifications"
  | "desktop"
  | "documents"
  | "downloads"
  | "localNetwork";

/** Every one the app runs into, in the order they are shown. */
export const macPermissions: readonly MacPermission[] = [
  "notifications",
  "desktop",
  "documents",
  "downloads",
  "localNetwork",
];

/**
 * What macOS says of one for this app. `unknown`: macOS tells no app (the local network), reading
 * it would raise the system's prompt (a folder), or this build cannot have it.
 */
type PermissionState = "granted" | "denied" | "notDetermined" | "unknown";

const fromNotifications: Record<NotificationPermission, PermissionState> = {
  granted: "granted",
  denied: "denied",
  default: "notDetermined",
  unavailable: "unknown",
};

/** Reads one without raising a system prompt. */
async function readPermission(name: MacPermission): Promise<PermissionState> {
  if (name !== "notifications") return "unknown";
  try {
    return fromNotifications[await notificationPermission()];
  } catch {
    return "unknown";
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

/** Opens its page in System Settings; resolves with whether macOS opened it. */
export async function openPermissionSettings(
  name: MacPermission,
): Promise<boolean> {
  return (await openUrl(settingsPages[name])).opened;
}

/**
 * What macOS says of each, read when made and again each time the app comes back to the front:
 * the user changes them in System Settings, outside the app. `undefined` until the first answer.
 */
export function createPermissionReading() {
  const states = signal<Partial<Record<MacPermission, PermissionState>>>({});
  let round = 0;
  async function refresh() {
    const mine = ++round;
    const read = await Promise.all(
      macPermissions.map(
        async (name) => [name, await readPermission(name)] as const,
      ),
    );
    // A later reading started meanwhile: it says what is true now.
    if (mine === round) states.set(Object.fromEntries(read));
  }
  let active = untracked(lifecycle) === "active";
  effect(() => {
    const now = lifecycle() === "active";
    if (now && !active) untracked(() => void refresh());
    active = now;
  });
  void refresh();
  return { state: (name: MacPermission) => states()[name] };
}
