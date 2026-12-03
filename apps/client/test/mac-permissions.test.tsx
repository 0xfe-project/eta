import type { NotificationPermission } from "nsh";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/mac-permissions.tsx";
const homeFolder = `\${homeDir}`;

/** macOS as the app asks it: its answer for notifications, the folders it refuses, and every
 * prompt and folder listing the app caused. */
function macos(answer: NotificationPermission) {
  const mac = {
    answer,
    prompts: 0,
    refused: new Set<string>(),
    listed: [] as string[],
  };
  const modules = {
    nsh: {
      "Notifications.permission": () => mac.answer,
      "Notifications.requestPermission": () => {
        mac.prompts += 1;
        return mac.answer;
      },
    },
    "fs/promises": {
      readdir: (path: string) => {
        mac.listed.push(path);
        if (mac.refused.has(path)) throw new Error("Operation not permitted");
        return [];
      },
    },
  };
  return { mac, modules };
}

async function openOn(answer: NotificationPermission) {
  const { mac, modules } = macos(answer);
  const app = await open(fixture, { platform: "macos", modules });
  // Every state arrives at once, from the first check.
  await app.waitFor("text:/^localNetwork: (?:unknown|granted)/");
  return { app, mac };
}

test("notifications read as macOS answers, without its prompt", async () => {
  const { app, mac } = await openOn("denied");
  expect(app.shows("text:notifications: denied")).toBe(true);
  expect(mac.prompts).toBe(0);
});

test("notifications not asked for yet read as not determined", async () => {
  const { app } = await openOn("default");
  expect(app.shows("text:notifications: notDetermined")).toBe(true);
});

test("a build that shows no notifications reads as unknown", async () => {
  const { app } = await openOn("unavailable");
  expect(app.shows("text:notifications: unknown")).toBe(true);
});

test("folders Eta has not used are not used yet, and no folder is listed", async () => {
  const { app, mac } = await openOn("granted");
  for (const name of ["desktop", "documents", "downloads"])
    expect(app.shows(`text:${name}: notUsed`)).toBe(true);
  expect(mac.listed).toEqual([]);
});

test("the local network reads as unknown: macOS does not say", async () => {
  const { app } = await openOn("granted");
  expect(app.shows("text:localNetwork: unknown")).toBe(true);
});

test("a folder Eta read keeps what it saw, and a check of its own never lists it", async () => {
  const { app, mac } = await openOn("granted");
  await app.press("label:Read a project in Documents");
  await app.setLifecycle("inactive");
  await app.setLifecycle("active");
  await app.waitFor("text:documents: granted");
  expect(mac.listed).toEqual([]);
});

test("Check again reads a folder with an answer, and shows a change made in System Settings", async () => {
  const { app, mac } = await openOn("granted");
  mac.refused.add(`${homeFolder}/Desktop`);
  await app.press("label:Be refused Desktop");
  await app.press("label:Check again");
  await app.waitFor("text:desktop: denied");
  mac.refused.clear();
  await app.press("label:Check again");
  await app.waitFor("text:desktop: granted");
  expect(mac.listed).toContain(`${homeFolder}/Desktop`);
});

test("requesting a folder lists it once and keeps macOS's answer", async () => {
  const { app, mac } = await openOn("granted");
  mac.refused.add(`${homeFolder}/Desktop`);
  await app.press("label:Request desktop");
  await app.waitFor("text:desktop: denied");
  expect(mac.listed).toEqual([`${homeFolder}/Desktop`]);
});

test("a folder macOS refused reads as denied", async () => {
  const { app, mac } = await openOn("granted");
  mac.refused.add(`${homeFolder}/Desktop`);
  await app.press("label:Be refused Desktop");
  await app.press("label:Check again");
  await app.waitFor("text:desktop: denied");
});

test("a read outside the folders macOS guards is not noted", async () => {
  const { app, mac } = await openOn("granted");
  await app.press("label:Read a project in WorkSpace");
  await app.press("label:Check again");
  await app.waitFor("text:documents: notUsed");
  expect(mac.listed).toEqual([]);
});

test("reaching a host on the local network marks it allowed; the host on this Mac does not", async () => {
  const { app } = await openOn("granted");
  await app.press("label:Reach the host on this Mac");
  await app.press("label:Check again");
  await app.waitFor("text:localNetwork: unknown");
  await app.press("label:Reach a host on the network");
  await app.press("label:Check again");
  await app.waitFor("text:localNetwork: granted");
});

test("coming back to the front checks again what changed in System Settings", async () => {
  const { app, mac } = await openOn("denied");
  await app.setLifecycle("inactive");
  mac.answer = "granted";
  expect(app.shows("text:notifications: denied")).toBe(true);
  await app.setLifecycle("active");
  await app.waitFor("text:notifications: granted");
});

test("each opens its own page of System Settings", async () => {
  const { app } = await openOn("default");
  await app.press("label:Open notifications");
  await app.press("label:Open documents");
  await app.press("label:Open localNetwork");
  expect(app.openedUrls()).toEqual([
    "x-apple.systempreferences:com.apple.preference.notifications",
    "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders",
    "x-apple.systempreferences:com.apple.preference.security",
  ]);
});
