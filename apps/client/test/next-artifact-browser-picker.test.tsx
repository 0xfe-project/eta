import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-artifact-browser-picker.tsx";

function browserModules(openedWith: Array<[string, string]>) {
  return {
    "nsh-browsers": {
      listBrowsers: [
        {
          id: "safari-stable",
          name: "Safari",
          channel: "stable",
          isDefault: true,
        },
        {
          id: "zen-stable",
          name: "Zen",
          channel: "stable",
          isDefault: false,
        },
      ],
      openUrlWith: (url: string, id: string) => {
        openedWith.push([url, id]);
      },
    },
  };
}

test("NextArtifactsTab triggers one-off browser picker on Option+Click without opening modal", async () => {
  const openedWith: Array<[string, string]> = [];
  const app = await open(fixture, {
    width: 960,
    height: 720,
    locale: "en-US",
    platform: "macos",
    modules: browserModules(openedWith),
  });

  await app.waitFor("id:next-artifact-row-art-1");
  await app.keyboard.down("alt");
  await app.press("id:next-artifact-row-art-1");
  await app.keyboard.up("alt");

  await app.waitUntil(() => app.menu() !== null);
  expect(app.menu()?.map((entry) => entry.label)).toEqual([
    "System default",
    "Safari · Default",
    "Zen",
  ]);
  expect(app.shows("id:next-artifact-preview-modal")).toBe(false);

  await app.chooseMenuItem("Zen");
  await app.waitUntil(() => openedWith.length === 1);
  expect(openedWith).toEqual([
    ["http://127.0.0.1:8787/preview/art-1/v2", "zen-stable"],
  ]);
});

test("ArtifactPreviewModal Open in browser button triggers one-off browser picker on Option+Click", async () => {
  const openedWith: Array<[string, string]> = [];
  const app = await open(fixture, {
    width: 960,
    height: 720,
    locale: "en-US",
    platform: "macos",
    modules: browserModules(openedWith),
  });

  await app.waitFor("id:next-artifact-row-art-1");
  // Plain click opens the preview modal
  await app.press("id:next-artifact-row-art-1");
  await app.waitFor("id:next-artifact-preview-modal");
  await app.waitFor("label:Open in browser");

  // Option+Click on "Open in browser" triggers the browser picker
  await app.keyboard.down("alt");
  await app.press("label:Open in browser");
  await app.keyboard.up("alt");

  await app.waitUntil(() => app.menu() !== null);
  expect(app.menu()?.map((entry) => entry.label)).toEqual([
    "System default",
    "Safari · Default",
    "Zen",
  ]);

  await app.chooseMenuItem("Zen");
  await app.waitUntil(() => openedWith.length === 1);
  expect(openedWith).toEqual([
    ["http://127.0.0.1:8787/preview/art-1/v2", "zen-stable"],
  ]);
});
