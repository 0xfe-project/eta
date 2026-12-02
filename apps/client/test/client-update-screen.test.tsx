import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/client-update-screen.tsx";

test("the desktop app's restart covers the window until it quits", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
    storage: { restarting: "yes" },
  });
  await app.waitFor("id:app-updating");
  expect(app.shows("text:Updating the desktop app")).toBe(true);
  expect(
    app.shows(
      "text:Eta quits, swaps in the new version and opens again. If it doesn’t work, the old version opens as before.",
    ),
  ).toBe(true);
  expect(
    app.shows(
      "text:This window comes back by itself when the new version opens.",
    ),
  ).toBe(true);
  expect(app.shows("label:Close")).toBe(false);
});

test("no app update screen while the app is not restarting", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
    storage: { restarting: "no" },
  });
  await app.waitFor("label:Underlying action");
  expect(app.shows("id:app-updating")).toBe(false);
});
