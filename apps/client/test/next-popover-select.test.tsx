import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-popover-select.tsx";

test("NextPopover opens out of flow, does not shift sibling, toggles on trigger, and dismisses on Escape", async () => {
  const app = await open(fixture, {
    width: 640,
    height: 520,
    platform: "macos",
  });

  const siblingBefore = app.layout("id:popover-sibling");
  expect(siblingBefore).not.toBeNull();
  expect(app.shows("id:popover-content")).toBe(false);

  await app.press("id:popover-trigger");
  await app.waitFor("id:popover-content");
  expect(app.shows("text:NextPopover body")).toBe(true);

  const siblingDuring = app.layout("id:popover-sibling");
  expect(siblingDuring?.y).toBe(siblingBefore?.y);

  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("id:popover-content"));

  await app.press("id:popover-trigger");
  await app.waitFor("id:popover-content");
  await app.press("id:popover-trigger");
  await app.waitUntil(() => !app.shows("id:popover-content"));
});

test("NextSelect renders scrollable unclipped popup, respects disabled options, and does not shift sibling", async () => {
  const app = await open(fixture, { width: 640, height: 520 });

  const siblingBefore = app.layout("id:select-sibling");
  expect(siblingBefore).not.toBeNull();
  expect(app.shows("text:selected:alpha")).toBe(true);

  await app.press("id:next-select-trigger");
  await app.waitFor("id:next-select-popup");
  const popupLayout = app.layout("id:next-select-popup");
  expect(popupLayout).not.toBeNull();
  expect(popupLayout?.clipped).toBe(false);

  const siblingDuring = app.layout("id:select-sibling");
  expect(siblingDuring?.y).toBe(siblingBefore?.y);

  // Disabled option cannot be selected and keeps popup open
  expect(app.enabled("label:Beta")).toBe(false);
  expect(app.shows("text:Default")).toBe(true);

  // Enabled option selects and closes
  await app.press("label:Gamma");
  await app.waitUntil(() => !app.shows("id:next-select-popup"));
  await app.waitFor("text:selected:gamma");
});

test("SetSelect floats outside SetSection without shifting sibling SetRow", async () => {
  const app = await open(fixture, { width: 640, height: 520 });

  const rowBefore = app.layout("id:set-sibling-row");
  expect(rowBefore).not.toBeNull();
  expect(app.shows("text:set:light")).toBe(true);

  await app.press("id:set-select-trigger");
  await app.waitFor("label:Dark");

  const rowDuring = app.layout("id:set-sibling-row");
  expect(rowDuring?.y).toBe(rowBefore?.y);

  await app.press("label:Dark");
  await app.waitUntil(() => !app.shows("label:Dark"));
  await app.waitFor("text:set:dark");

  await app.press("id:set-select-trigger");
  await app.waitFor("label:System");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("label:System"));
});
