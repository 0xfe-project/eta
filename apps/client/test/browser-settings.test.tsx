import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/browser-settings.tsx";

const installedBrowsers = {
  "nsh-browsers": {
    listBrowsers: [
      {
        id: "chrome-stable",
        name: "Chrome",
        channel: "stable",
        isDefault: true,
      },
      {
        id: "chrome-beta",
        name: "Chrome Beta",
        channel: "beta",
        isDefault: false,
      },
      {
        id: "zen-stable",
        name: "Zen",
        channel: "stable",
        isDefault: false,
      },
    ],
  },
};

const emptyBrowsers = {
  "nsh-browsers": {
    listBrowsers: [],
  },
};

test("Next and Legacy Settings show preferred browser selector on desktop and persist selection", async () => {
  const app = await open(fixture, {
    width: 960,
    height: 720,
    locale: "en-US",
    platform: "macos",
    modules: installedBrowsers,
  });

  // Next UI
  await app.waitFor("id:next-settings-browser-select");
  await app.press("id:next-settings-browser-select");
  await app.waitFor("label:Chrome (stable)");
  expect(app.texts()).toContain("Default");
  expect(app.texts()).toContain("Zen");

  await app.press("label:Zen");
  await app.waitFor("text:saved:zen-stable");

  // Legacy UI
  await app.press("id:switch-legacy");
  await app.waitFor("label:Preferred browser");
  await app.press("label:Preferred browser");
  await app.waitFor("label:Chrome Beta");
  await app.press("label:Chrome Beta");
  await app.waitFor("text:saved:chrome-beta");
});

test("Settings hide preferred browser selector on web and when no browsers are installed", async () => {
  const webApp = await open(fixture, {
    width: 960,
    height: 720,
    locale: "en-US",
    platform: "web",
    modules: installedBrowsers,
  });
  await webApp.waitFor("id:next-settings-appearance");
  expect(webApp.shows("id:next-settings-browser-select")).toBe(false);
  await webApp.press("id:switch-legacy");
  await webApp.waitFor("label:Color mode");
  expect(webApp.shows("label:Preferred browser")).toBe(false);

  const emptyApp = await open(fixture, {
    width: 960,
    height: 720,
    locale: "en-US",
    platform: "linux",
    modules: emptyBrowsers,
  });
  await emptyApp.waitFor("id:next-settings-appearance");
  expect(emptyApp.shows("id:next-settings-browser-select")).toBe(false);
});
