/**
 * The macOS privacy settings the desktop app runs into: what macOS says of each, checked without
 * raising a system prompt, and the page of System Settings where the user changes them.
 *
 * Checking is not requesting. Notifications are read from macOS; the folders and the local
 * network have no status macOS gives out without a chance of its prompt, so their state is what
 * Eta saw the last time it used them, or when the user pressed Request for a folder. A check of its
 * own never reads a folder: macOS asks again whenever it has forgotten its answer (a reinstalled or
 * rebuilt app), and a prompt is the user's to start. The user's Check again reads the folders that
 * have an answer, to see a change made in System Settings.
 *
 * They are the app's own, Eta.app on this Mac. The host it starts runs under its answers; a host
 * it did not start, or one on another machine, answers to its own and is not recorded here.
 */
import type { NotificationPermission } from "nsh";
import { readdir } from "fs/promises";
import {
  effect,
  lifecycle,
  openUrl,
  platform,
  signal,
  Storage,
  untracked,
} from "nsh";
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

type Folder = "desktop" | "documents" | "downloads";
type Learned = Folder | "localNetwork";

const fromNotifications: Record<NotificationPermission, PermissionState> = {
  granted: "granted",
  denied: "denied",
  default: "notDetermined",
  unavailable: "unknown",
};

/** The folders by the name macOS gives them in the home folder. */
const folderNames: Record<Folder, string> = {
  desktop: "Desktop",
  documents: "Documents",
  downloads: "Downloads",
};

const isFolder = (name: MacPermission): name is Folder => name in folderNames;

/** The folder of `path` among those macOS guards, for a home folder `home`. */
function guardedFolder(path: string, home: string): Folder | undefined {
  const base = home.replace(/\/+$/, "");
  return (Object.keys(folderNames) as Folder[]).find((folder) => {
    const root = `${base}/${folderNames[folder]}`;
    return path === root || path.startsWith(`${root}/`);
  });
}

const seenKey = (name: Learned) => `eta.permissions.seen.${name}`;

/** Keeps what Eta saw when it used one: a read that worked, or one macOS refused. */
async function recordPermissionUse(
  name: Learned,
  state: "granted" | "denied",
): Promise<void> {
  const seen: PermissionReading = { state };
  await Storage.setItem(seenKey(name), JSON.stringify(seen));
}

/** Notes a folder Eta read through the host this app started, on this Mac. */
export function notePlaceRead(
  path: string,
  home: string,
  state: "granted" | "denied",
): void {
  const absolute =
    path === "~" || path.startsWith("~/") ? home + path.slice(1) : path;
  const folder = guardedFolder(absolute, home);
  if (folder) void recordPermissionUse(folder, state).catch(() => {});
}

/** Addresses macOS counts as the local network: private and link-local ones, and `.local`
 * names; loopback is not one. */
function onLocalNetwork(hostname: string): boolean {
  const name = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (name.endsWith(".local")) return true;
  if (/^(?:10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(name))
    return true;
  return /^(?:fe80|f[cd][0-9a-f]{2}):/.test(name);
}

/** Notes a host Eta reached: one on the local network shows macOS let the app through. */
export function noteHostReached(origin: string): void {
  if (!onMac) return;
  let hostname: string;
  try {
    hostname = new URL(origin).hostname;
  } catch {
    return;
  }
  if (onLocalNetwork(hostname))
    void recordPermissionUse("localNetwork", "granted").catch(() => {});
}

async function lastSeen(name: Learned): Promise<PermissionReading | undefined> {
  const stored = await Storage.getItem(seenKey(name)).catch(() => null);
  if (!stored) return undefined;
  try {
    return JSON.parse(stored) as PermissionReading;
  } catch {
    return undefined;
  }
}

/**
 * Lists a folder macOS has an answer for: it refuses with "Operation not permitted" (`EPERM`)
 * once the user turned it down. Any other failure (no such folder, one NSH does not reach) is
 * not macOS's answer and leaves what was seen as it was.
 */
async function listFolder(
  folder: Folder,
): Promise<"granted" | "denied" | undefined> {
  try {
    await readdir(`\${homeDir}/${folderNames[folder]}`);
    return "granted";
  } catch (error) {
    const refused =
      (error as { code?: string }).code === "EPERM" ||
      String(error).includes("Operation not permitted");
    return refused ? "denied" : undefined;
  }
}

/** Checks one without raising a system prompt. */
/** Checks one. `readFolders`: a folder with a recorded answer is read again, to see a change
 * made in System Settings; only the user's own Check again asks for it. */
async function readPermission(
  name: MacPermission,
  readFolders: boolean,
): Promise<PermissionReading> {
  if (name === "notifications") {
    try {
      return { state: fromNotifications[await notificationPermission()] };
    } catch {
      return { state: "unknown" };
    }
  }
  const seen = await lastSeen(name);
  // macOS says nothing of the local network to an app, even after it asked.
  if (!seen) return { state: name === "localNetwork" ? "unknown" : "notUsed" };
  if (!readFolders || !isFolder(name)) return seen;
  const now = await listFolder(name);
  if (!now) return seen;
  await recordPermissionUse(name, now);
  return { state: now };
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
  return name === "notifications" || isFolder(name);
}

/** Raises macOS's prompt for one, on the user's press; resolves once macOS answered. macOS asks
 * only once: after an answer the user changes it in System Settings. */
export async function requestPermission(name: MacPermission): Promise<void> {
  if (name === "notifications") {
    await askNotifications();
    return;
  }
  if (!isFolder(name)) return;
  // Reading the folder is what makes macOS ask; its answer is what the read met.
  const answer = await listFolder(name);
  if (answer) await recordPermissionUse(name, answer);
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
 * check answers. `check({ readFolders: true })` is the user's own Check again.
 */
export function createPermissionReading() {
  const readings = signal<Partial<Record<MacPermission, PermissionReading>>>(
    {},
  );
  const checking = signal(false);
  let round = 0;
  async function check(options: { readFolders?: boolean } = {}) {
    const mine = ++round;
    checking.set(true);
    const read = await Promise.all(
      macPermissions.map(
        async (name) =>
          [name, await readPermission(name, !!options.readFolders)] as const,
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
