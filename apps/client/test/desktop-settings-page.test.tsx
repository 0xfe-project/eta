import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/desktop-settings-page.tsx";

test("Desktop Legacy Settings opens full-screen without DesktopSidebar or modal dialog", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:desktop-sidebar");
  await app.press("label:Settings");
  await app.waitFor("id:settings-page");

  expect(app.shows("id:desktop-sidebar")).toBe(false);
  expect(app.shows("role:dialog")).toBe(false);
  expect(app.texts()).toContain("Agents");
  expect(app.texts()).toContain("Appearance");
});

test("Desktop Legacy Settings switches sections and returns cleanly on Back button and Escape key", async () => {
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

  // Return via Back button
  await app.press("label:Back");
  await app.waitFor("id:settings-page", { state: "gone" });
  expect(app.shows("id:settings-page")).toBe(false);
  expect(app.shows("id:desktop-sidebar")).toBe(true);

  // Navigate to Tasks, open Settings, then close with Escape back to Tasks
  await app.press("id:desktop-sidebar >> label:Tasks");
  await app.press("label:Settings");
  await app.waitFor("id:settings-page");
  expect(app.shows("id:desktop-sidebar")).toBe(false);
  await app.keyboard.press("escape");
  await app.waitFor("id:settings-page", { state: "gone" });
  expect(app.shows("id:settings-page")).toBe(false);
  expect(app.shows("id:desktop-sidebar")).toBe(true);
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

test("Desktop Legacy Settings groups its sections and filters them from the column's search", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:desktop-sidebar");
  await app.press("label:Settings");
  await app.waitFor("id:settings-navigation");
  expect(app.texts()).toContain("TEAM & CAPABILITIES");

  await app.type("label:Search settings", "telegram");
  await app.waitFor("id:settings-search-results");
  expect(app.shows("id:settings-navigation >> label:Appearance")).toBe(false);

  await app.press("label:Messaging Channels");
  await app.waitFor(
    "text:Messages from your chat bots, written into a group or Captain's conversation",
  );
  expect(app.shows("id:settings-page")).toBe(true);
});
