import type { NotificationPermission } from "nsh";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/mac-permissions.tsx";

/** macOS as the app asks it: its answer for notifications, and every prompt the app raised. */
function macos(answer: NotificationPermission) {
  const mac = { answer, prompts: 0 };
  const modules = {
    nsh: {
      "Notifications.permission": () => mac.answer,
      "Notifications.requestPermission": () => {
        mac.prompts += 1;
        return mac.answer;
      },
    },
  };
  return { mac, modules };
}

async function openOn(answer: NotificationPermission) {
  const { mac, modules } = macos(answer);
  const app = await open(fixture, { platform: "macos", modules });
  // Every state arrives at once, from the first reading.
  await app.waitFor("text:localNetwork: unknown");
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

test("the folders and the local network read as unknown", async () => {
  const { app } = await openOn("granted");
  for (const name of ["desktop", "documents", "downloads", "localNetwork"])
    expect(app.shows(`text:${name}: unknown`)).toBe(true);
});

test("coming back to the front reads again what changed in System Settings", async () => {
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
