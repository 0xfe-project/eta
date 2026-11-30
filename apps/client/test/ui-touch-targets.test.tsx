import { expect, open, test } from "nsh/test";

const pluginsPhone = "./fixtures/plugins-composio-phone.tsx";
const triggerFixture = "./fixtures/routine-triggers.tsx";

/**
 * The phone's own rule: what a finger taps is 44pt tall. The desktop and tablet
 * keep their smaller controls; the phone sheet's own selects are 44, so the
 * buttons beside them are too.
 */
test("the plugins page's header buttons are touch-sized on a phone", async () => {
  const app = await open(pluginsPhone, {
    platform: "ios",
    width: 390,
    height: 844,
    locale: "en-US",
  });
  await app.waitFor("label:Refresh plugins");
  expect(app.layout("label:Refresh plugins")?.height).toBe(44);
  expect(app.layout("label:Add from git")?.height).toBe(44);
  expect(
    app.layout("label:Manage plugin market sources in Settings")?.height,
  ).toBe(44);
});

test("the trigger section's buttons are touch-sized on a phone sheet", async () => {
  const app = await open(triggerFixture, {
    platform: "ios",
    width: 390,
    height: 844,
    locale: "en-US",
  });
  await app.waitFor("label:New routine");
  await app.press("label:New routine");
  // The trigger section only shows once the routine listens for events.
  await app.waitFor("label:Event trigger");
  await app.press("label:Event trigger");
  await app.waitFor("label:Refresh triggers");
  expect(app.layout("label:Refresh triggers")?.height).toBe(44);
});

test("the desktop keeps the small controls", async () => {
  const desktop = await open(triggerFixture, {
    platform: "macos",
    width: 1280,
    height: 860,
    locale: "en-US",
  });
  await desktop.waitFor("label:New routine");
  await desktop.press("label:New routine");
  await desktop.waitFor("label:Event trigger");
  await desktop.press("label:Event trigger");
  await desktop.waitFor("label:Refresh triggers");
  expect(desktop.layout("label:Refresh triggers")?.height).toBe(24);
});
