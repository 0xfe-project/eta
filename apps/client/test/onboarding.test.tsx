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

test("an upgrade with nothing new to set up opens no onboarding", async () => {
  const afterOnboarding = await open(fixture, {
    ...desktop,
    storage: {
      host: "configured",
      "eta.onboarding.steps": JSON.stringify(["model", "agents"]),
    },
  });
  await afterOnboarding.waitFor("label:Settings");
  expect(afterOnboarding.shows("text:Set up eta")).toBe(false);

  // From a version that kept no record: the host's own setup is what counts.
  const fromOlderVersion = await open(fixture, {
    ...desktop,
    storage: { host: "configured" },
  });
  await fromOlderVersion.waitFor("label:Settings");
  expect(fromOlderVersion.shows("text:Set up eta")).toBe(false);
});

test("an upgrade that adds a step opens on that step alone", async () => {
  // The record of a version whose onboarding had only the model step, on a host with a model.
  const app = await open(fixture, {
    ...desktop,
    storage: {
      host: "model",
      "eta.onboarding.steps": JSON.stringify(["model"]),
    },
  });
  await app.waitFor("text:1/1");
  expect(app.shows("label:Install agents")).toBe(true);
  expect(app.shows("label:Get started")).toBe(false);
  expect(app.shows("text:Which model should your agents use?")).toBe(false);
  expect(app.shows("label:Previous")).toBe(false);
});
