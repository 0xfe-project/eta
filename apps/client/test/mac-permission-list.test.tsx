import type { NotificationPermission } from "nsh";
import type { OpenOptions } from "nsh/test";
import { expect, open, test } from "nsh/test";

// Settings › Permissions (Notifications elsewhere) on the macOS desktop app: each permission,
// what needs it and what macOS says of it. Checking never raises a system prompt; a permission
// turned down points to its page of System Settings and the way from there to its switch.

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
  await app.waitFor("text:Not allowed");
  expect(app.shows("text:Tells you when a question is waiting.")).toBe(true);
  expect(app.shows("text:Lets agents work on projects on your Desktop.")).toBe(
    true,
  );
  expect(app.shows("text:Saves files and exports from conversations.")).toBe(
    true,
  );
  expect(app.shows("text:Connects to hosts on your local network.")).toBe(true);
  expect(app.count("text:Not allowed")).toBe(4);
  expect(mac.prompts).toBe(0);
});

test("Allow raises macOS's prompt only when pressed, and shows its answer", async () => {
  const { app, mac } = await permissionsPage("default");
  await app.waitFor("label:Allow Notifications");
  expect(mac.prompts).toBe(0);
  mac.notifications = "granted";
  await app.press("label:Allow Notifications");
  await app.waitFor("text:Allowed");
  expect(mac.prompts).toBe(1);
  expect(app.shows("label:Allow Notifications")).toBe(false);
});

test("a permission turned down says Denied, with its page of System Settings and the way to its switch; one not used yet has neither", async () => {
  const { app } = await permissionsPage("denied");
  await app.waitFor("text:Denied");
  expect(
    app.shows(
      "text:In System Settings: Notifications › Eta › turn on Allow notifications",
    ),
  ).toBe(true);
  expect(app.shows("text:Open Notifications")).toBe(true);
  await app.press("label:Open Notifications in System Settings");
  expect(app.openedUrls()).toEqual([
    "x-apple.systempreferences:com.apple.preference.notifications",
  ]);
  expect(app.shows("label:Open Desktop folder in System Settings")).toBe(false);
  expect(
    app.texts().some((text) => text.includes("turn on Desktop Folder")),
  ).toBe(false);
});

test("the local network, which macOS does not report, says only what needs it", async () => {
  const { app } = await permissionsPage("granted");
  await app.waitFor("text:Connects to hosts on your local network.");
  expect(app.shows("label:Open Local network in System Settings")).toBe(false);
  expect(
    app.texts().some((text) => text.includes("Local Network › turn on Eta")),
  ).toBe(false);
});

test("a build macOS reports nothing to says so in one row, with Privacy & Security", async () => {
  const { app } = await permissionsPage("unavailable");
  await app.waitFor(
    "text:macOS doesn't report permissions to this build. Check them in System Settings.",
  );
  expect(app.shows("text:Desktop folder")).toBe(false);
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

test("Allow on a folder shows macOS's answer, with System Settings when it refused", async () => {
  const { app, mac } = await permissionsPage("granted");
  mac.refused.add(`\${homeDir}/Desktop`);
  await app.press("label:Allow Desktop folder");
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

test("the page has the notification switch above the permissions, and no second button to allow notifications", async () => {
  const { app } = await permissionsPage("default");
  expect(app.shows("label:System notifications")).toBe(true);
  expect(app.shows("label:Permissions")).toBe(true);
  expect(app.shows("label:Allow notifications")).toBe(false);
});

test("turning on the notification switch asks macOS once, and the Notifications row shows its answer", async () => {
  const { app, mac } = await permissionsPage("default");
  await app.waitFor("label:Allow Notifications");
  mac.notifications = "granted";
  await app.press("label:System notifications");
  await app.waitUntil(() => !app.shows("label:Allow Notifications"));
  expect(mac.prompts).toBe(1);
});

test("a no to Allow on the Notifications row shows under the notification switch", async () => {
  const { app, mac } = await permissionsPage("default");
  mac.notifications = "denied";
  await app.press("label:Allow Notifications");
  await app.waitFor(
    "text:The system will not show notifications. Allow them in the system's settings.",
  );
});

test("Settings on another platform has Notifications without the permissions", async () => {
  const app = await open(FIXTURE, {
    width: 768,
    height: 640,
    locale: "en-US",
    platform: "windows",
  });
  await app.waitFor("label:Notifications");
  expect(app.shows("label:Permissions")).toBe(false);
  expect(app.shows("text:macOS permissions")).toBe(false);
});
