import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/desktop-settings-page.tsx";

test("Desktop Legacy Settings opens as a full page alongside DesktopSidebar with no modal dialog", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:desktop-sidebar");
  await app.press("label:Settings");
  await app.waitFor("id:settings-page");

  expect(app.shows("id:desktop-sidebar")).toBe(true);
  expect(app.shows("role:dialog")).toBe(false);
  expect(app.texts()).toContain("Agents");
  expect(app.texts()).toContain("Appearance");
});

test("Desktop Legacy Settings switches sections and exits cleanly on sidebar navigation or conversation click", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:desktop-sidebar");
  await app.press("label:Settings");
  await app.waitFor("id:settings-page");

  // Switch to Appearance section
  await app.press("label:Appearance");
  await app.waitFor("text:Color mode");

  // Navigate to Tasks from DesktopSidebar
  await app.press("id:desktop-sidebar >> label:Tasks");
  await app.waitFor("id:settings-page", { state: "gone" });
  expect(app.shows("id:settings-page")).toBe(false);

  // Re-open Settings, then exit by clicking a conversation in DesktopSidebar
  await app.press("label:Settings");
  await app.waitFor("id:settings-page");
  await app.press("text:Design review");
  await app.waitFor("id:settings-page", { state: "gone" });
  expect(app.shows("id:settings-page")).toBe(false);
  expect(app.shows("text:Send the first message below.")).toBe(true);
});

test("Desktop Legacy Settings closes on Back button and Escape key", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:desktop-sidebar");
  await app.press("label:Settings");
  await app.waitFor("id:settings-page");

  await app.press("label:Back");
  await app.waitFor("id:settings-page", { state: "gone" });
  expect(app.shows("id:settings-page")).toBe(false);

  // Re-open and close with Escape
  await app.press("label:Settings");
  await app.waitFor("id:settings-page");
  await app.keyboard.press("escape");
  await app.waitFor("id:settings-page", { state: "gone" });
  expect(app.shows("id:settings-page")).toBe(false);
});

test("Tablet and Phone Settings continue working without regression", async () => {
  const tablet = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
  });
  await tablet.press("label:Settings");
  await tablet.waitFor("id:settings-page");
  expect(tablet.shows("role:dialog")).toBe(false);
  await tablet.press("label:Back");
  await tablet.waitFor("id:settings-page", { state: "gone" });

  const phone = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
  });
  await phone.press("label:More");
  await phone.waitFor("label:Settings");
  await phone.press("label:Settings");
  await phone.waitFor("role:dialog");
  await phone.press("label:Appearance");
  await phone.waitFor("text:Color mode");
});
