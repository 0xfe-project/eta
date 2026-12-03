import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/onboarding.tsx";
const desktop = { width: 1280, height: 800, locale: "en-US" } as const;

test("a first start can skip the onboarding, and it stays away after a restart", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor("label:Get started");

  await app.press("label:Skip");
  expect(app.shows("label:Get started")).toBe(false);

  // What the onboarding would have set up is in Settings.
  await app.press("label:Settings");
  await app.press("label:Model services");
  await app.waitFor("label:Add source");

  const restarted = await open(fixture, {
    ...desktop,
    storage: app.storage(),
  });
  await restarted.waitFor("label:Settings");
  expect(restarted.shows("label:Get started")).toBe(false);
});
