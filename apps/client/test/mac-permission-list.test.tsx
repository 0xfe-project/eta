import type { NotificationPermission } from "nsh";
import type { OpenOptions } from "nsh/test";
import { expect, open, test } from "nsh/test";

// Settings › Permissions on the macOS desktop app: each permission, what needs it and what macOS
// says of it. Checking never raises a system prompt; a permission turned down points to its page
// of System Settings.

const FIXTURE = "./fixtures/permission-settings.tsx";
const seenDocuments = {
  "eta.permissions.seen.documents": JSON.stringify({ state: "granted" }),
};

/** macOS as the panel asks it: its answer for notifications, the folders it refuses, and every
 * notification prompt the panel raised. */
function macos(notifications: NotificationPermission) {
  const mac = { notifications, prompts: 0, refused: new Set<string>() };
  const modules = {
    nsh: {
      "Notifications.permission": () => mac.notifications,
      "Notifications.requestPermission": () => {
        mac.prompts += 1;
        return mac.notifications;
      },
    },
    "fs/promises": {
      readdir: (path: string) => {
        if (mac.refused.has(path)) throw new Error("Operation not permitted");
        return [];
      },
    },
  };
  return { mac, modules };
}

async function permissionsPage(
  notifications: NotificationPermission,
  options: OpenOptions = {},
) {
  const { mac, modules } = macos(notifications);
  const app = await open(FIXTURE, {
    width: 768,
    height: 640,
    locale: "en-US",
    platform: "macos",
    modules,
    ...options,
  });
  await app.waitFor("text:macOS permissions");
  return { app, mac };
}

test("each permission says in one line what needs it, and what macOS says of it, without a prompt", async () => {
  const { app, mac } = await permissionsPage("default");
  await app.waitFor("text:Not asked yet");
  expect(app.shows("text:Tells you when a question is waiting.")).toBe(true);
  expect(app.shows("text:Lets agents work on projects on your Desktop.")).toBe(
    true,
  );
  expect(app.shows("text:Saves files and exports from conversations.")).toBe(
    true,
  );
  expect(app.shows("text:Connects to hosts on your local network.")).toBe(true);
  expect(app.shows("text:Not asked yet >> nth=3")).toBe(true);
  expect(mac.prompts).toBe(0);
});

test("Request raises macOS's prompt only when pressed, and shows its answer", async () => {
  const { app, mac } = await permissionsPage("default");
  await app.waitFor("label:Request Notifications");
  expect(mac.prompts).toBe(0);
  mac.notifications = "granted";
  await app.press("label:Request Notifications");
  await app.waitFor("text:Allowed");
  expect(mac.prompts).toBe(1);
  expect(app.shows("label:Request Notifications")).toBe(false);
});

test("a permission turned down has a System Settings button, one not used yet has none", async () => {
  const { app } = await permissionsPage("denied");
  await app.waitFor("text:Not allowed");
  await app.press("label:Open Notifications in System Settings");
  expect(app.openedUrls()).toEqual([
    "x-apple.systempreferences:com.apple.preference.notifications",
  ]);
  expect(app.shows("label:Open Desktop folder in System Settings")).toBe(false);
});

test("the local network, which macOS never reports, reads Unknown with System Settings", async () => {
  const { app } = await permissionsPage("granted");
  await app.waitFor("text:Unknown");
  await app.press("label:Open Local network in System Settings");
  expect(app.openedUrls()).toEqual([
    "x-apple.systempreferences:com.apple.preference.security",
  ]);
});

test("a build macOS reports nothing to says so in one row, with Privacy & Security", async () => {
  const { app } = await permissionsPage("unavailable");
  await app.waitFor(
    "text:macOS doesn't report permissions to this build. Check them in System Settings.",
  );
  expect(app.shows("text:Desktop folder")).toBe(false);
  expect(app.shows("label:Check again")).toBe(false);
  await app.press("role:button[System Settings]");
  expect(app.openedUrls()).toEqual([
    "x-apple.systempreferences:com.apple.preference.security",
  ]);
});

test("a folder Eta has read shows what it saw", async () => {
  const { app } = await permissionsPage("granted", { storage: seenDocuments });
  await app.waitFor("text:Allowed >> nth=1");
  expect(app.shows("label:Open Documents folder in System Settings")).toBe(
    false,
  );
});

test("Request on a folder shows macOS's answer, with System Settings when it refused", async () => {
  const { app, mac } = await permissionsPage("granted");
  mac.refused.add(`\${homeDir}/Desktop`);
  await app.press("label:Request Desktop folder");
  await app.press("label:Open Desktop folder in System Settings");
  expect(app.openedUrls()).toEqual([
    "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders",
  ]);
});

test("System Settings that does not open says so", async () => {
  const { app } = await permissionsPage("denied");
  await app.failOpenUrls("x-apple.systempreferences:*");
  await app.press("label:Open Notifications in System Settings");
  await app.waitFor("text:System Settings didn't open");
});

test("Settings on another platform has no Permissions", async () => {
  const app = await open(FIXTURE, {
    width: 768,
    height: 640,
    locale: "en-US",
    platform: "windows",
  });
  await app.waitFor("label:Notifications");
  expect(app.shows("label:Permissions")).toBe(false);
});
