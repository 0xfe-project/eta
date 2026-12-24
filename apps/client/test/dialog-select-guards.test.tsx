import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/dialog-select-guards.tsx";

test("FieldDialog blocks Enter when invalid or busy and submits when valid and idle", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 600,
    locale: "en-US",
    clock: {},
  });

  await app.press("text:Open dialog");
  await app.waitFor("label:Item name");
  await app.clock!.runFor(100);

  // Valid and idle: Enter submits.
  await app.type("label:Item name", "A");
  await app.keyboard.press("enter");
  expect(app.shows("text:modal-saves:1")).toBe(true);

  // Invalid: Enter is blocked.
  await app.press("text:Toggle valid");
  await app.waitFor("text:modal-valid:false");
  await app.type("label:Item name", "B");
  await app.keyboard.press("enter");
  expect(app.shows("text:modal-saves:1")).toBe(true);

  // Valid again, then busy: Enter is blocked.
  await app.press("text:Toggle valid");
  await app.waitFor("text:modal-valid:true");
  await app.press("text:Toggle busy");
  await app.waitFor("text:modal-busy:true");
  await app.type("label:Item name", "C");
  await app.keyboard.press("enter");
  expect(app.shows("text:modal-saves:1")).toBe(true);

  // Idle and valid again: Enter submits.
  await app.press("text:Toggle busy");
  await app.waitFor("text:modal-busy:false");
  await app.type("label:Item name", "D");
  await app.keyboard.press("enter");
  expect(app.shows("text:modal-saves:2")).toBe(true);
});

test("FieldDialog clears its 50ms focus timer on unmount", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 600,
    locale: "en-US",
    clock: {},
  });

  app.clock!.pause();
  await app.press("text:Open dialog");
  await app.clock!.runFor(10);
  await app.press("label:Cancel");
  await app.clock!.runFor(100);

  expect(app.shows("text:cleared:1")).toBe(true);
  expect(app.shows("text:firedClosed:0")).toBe(true);
});

test("non-native LayoutSelect exposes button role, disabled state, and ignores typeahead when disabled", async () => {
  const app = await open(fixture, {
    width: 393,
    height: 852,
    locale: "en-US",
    platform: "linux",
    clock: {},
  });

  const trigger = app.accessibility("label:Guarded select");
  expect(trigger?.role).toBe("button");
  expect(trigger?.disabled).toBe(true);

  // Disabled select cannot be opened by pressing it.
  await expect(app.press("label:Guarded select")).rejects.toMatchObject({
    code: "ERR_NSH_TEST_DISABLED",
  });

  // Typeahead key sent while disabled does not mutate value.
  await app.keyboard.press("g");
  expect(app.shows("text:select:alpha")).toBe(true);
  expect(app.shows("text:selectChanges:0")).toBe(true);

  // Enable and schedule disabling after 200ms while focus sits on the select trigger.
  await app.press("text:Toggle select disabled");
  await app.waitFor("text:selectDisabled:false");
  expect(app.accessibility("label:Guarded select")?.disabled).toBe(false);

  app.clock!.pause();
  await app.press("text:Disable soon");
  for (let i = 0; i < 6; i++) {
    await app.keyboard.press("tab");
    await app.keyboard.press("b");
    if (app.shows("text:select:beta")) break;
  }
  expect(app.shows("text:select:beta")).toBe(true);
  expect(app.shows("text:selectChanges:1")).toBe(true);
  // Wait for the select to become disabled while keeping focus on its trigger.
  await app.clock!.runFor(250);
  expect(app.shows("text:selectDisabled:true")).toBe(true);
  expect(app.accessibility("label:Guarded select")?.disabled).toBe(true);

  await app.keyboard.press("g");
  expect(app.shows("text:selectChanges:1")).toBe(true);
  expect(app.shows("text:select:beta")).toBe(true);
});
