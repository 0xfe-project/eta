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

test("onboarding appearance step shows Colorful vs Minimalist preview, toggles color mode for Colorful, and persists choices", async () => {
  const app = await open(fixture, {
    ...desktop,
    locale: "zh-CN",
    storage: { withAppearance: "1" },
  });
  await app.waitFor("label:开始使用");
  await app.press("label:开始使用");

  await app.waitFor("id:onboarding-style-colorful");
  expect(app.shows("id:onboarding-style-minimalist")).toBe(true);
  expect(app.texts()).toContain("选择界面风格");
  expect(app.texts()).toContain("多彩");
  expect(app.texts()).toContain("简约");

  // Default is Minimalist (legacy): color mode section is hidden until Colorful is picked
  expect(app.shows("id:onboarding-theme-dark")).toBe(false);

  // Select Colorful: color mode options appear
  await app.press("id:onboarding-style-colorful");
  expect(app.shows("id:onboarding-theme-system")).toBe(true);
  expect(app.shows("id:onboarding-theme-light")).toBe(true);
  expect(app.shows("id:onboarding-theme-dark")).toBe(true);
  expect(app.storage()["eta.appearance.uiVersion"]).toBe("next");

  // Select dark mode under Colorful
  await app.press("id:onboarding-theme-dark");
  expect(app.storage()["eta.appearance"]).toBe("dark");

  // Switch to Minimalist: color mode section hides
  await app.press("id:onboarding-style-minimalist");
  expect(app.shows("id:onboarding-theme-dark")).toBe(false);
  expect(app.storage()["eta.appearance.uiVersion"]).toBe("legacy");

  // Switch back to Colorful: color mode section returns
  await app.press("id:onboarding-style-colorful");
  expect(app.shows("id:onboarding-theme-dark")).toBe(true);
  expect(app.storage()["eta.appearance.uiVersion"]).toBe("next");

  // Skip persists onboarding record and chosen appearance preferences
  await app.press("label:跳过");
  expect(app.shows("id:onboarding-style-colorful")).toBe(false);
  expect(app.storage()["eta.appearance.uiVersion"]).toBe("next");
  expect(app.storage()["eta.appearance"]).toBe("dark");
});
