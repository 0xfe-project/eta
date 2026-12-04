import { expect, open, test } from "nsh/test";

const workspace = "./fixtures/tablet-list.tsx";
const desktop = { width: 1440, height: 900, platform: "web" } as const;

test("leaving an update link keeps the destination on reload", async () => {
  const address = "https://eta.example/?settings=update&lang=en#workspace";
  let destination = "";
  const app = await open(workspace, {
    ...desktop,
    modules: {
      nsh: {
        "UrlScheme.url": address,
        "UrlScheme.setUrl": (url: string) => {
          destination = url;
        },
      },
    },
  });
  await app.waitFor("label:Check for updates");
  await app.press("label:Close");
  expect(new URL(destination).searchParams.has("settings")).toBe(false);
  await app.press("text:Tasks");

  expect(destination).toBe("https://eta.example/tasks?lang=en#workspace");
  const reloaded = await open(workspace, {
    ...desktop,
    modules: { nsh: { "UrlScheme.url": destination } },
  });
  await reloaded.waitFor("label:Board");
});
