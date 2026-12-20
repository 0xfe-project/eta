import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-shell-stack2.tsx";

test("collapsed Next sidebar stays 56px, shows single-line tooltips, and does not open a duplicate peek", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1024,
    height: 768,
    locale: "en-US",
  });

  await app.waitFor("id:next-desktop-sidebar");
  await app.press("id:next-sidebar-collapse-btn");
  await app.waitUntil(
    () => app.layout("id:next-desktop-sidebar")?.width === 56,
  );
  expect(app.shows("id:next-sidebar-peek")).toBe(false);
  expect(app.shows("text:Automations")).toBe(false);

  const start = Date.now();
  await app.hover("id:next-desktop-sidebar");
  await app.waitUntil(() => Date.now() - start >= 350);
  expect(app.shows("id:next-sidebar-peek")).toBe(false);
  expect(app.shows("text:Swiss Redesign")).toBe(false);
  expect(app.layout("id:next-desktop-sidebar")?.width).toBe(56);

  await app.hover("id:next-captain-card");
  await app.waitFor("text:Captain · Idle");

  await app.hover("id:next-nav-tasks");
  await app.waitFor("text:Tasks");

  await app.hover("id:next-conv-row-design");
  await app.waitFor("text:Swiss Redesign");

  await app.hover("id:next-sidebar-collapsed-new-group-btn");
  await app.waitFor("text:New group");

  await app.hover("id:next-nav-settings");
  await app.waitFor("text:Settings");
});

test("collapsed More button opens popover with More items, navigates, and closes", async () => {
  const app = await open(fixture, {
    platform: "web",
    width: 1024,
    height: 768,
    locale: "en-US",
  });

  await app.waitFor("id:next-desktop-sidebar");
  await app.press("id:next-sidebar-collapse-btn");
  await app.waitFor("id:next-nav-more");
  await app.waitUntil(
    () => app.layout("id:next-desktop-sidebar")?.width === 56,
  );
  expect(app.shows("id:next-nav-more-popover")).toBe(false);

  await app.press("id:next-nav-more");
  await app.waitFor("id:next-nav-more-popover");
  expect(app.shows("text:Automations")).toBe(true);
  expect(app.shows("text:Plugins")).toBe(true);
  expect(app.shows("text:Market")).toBe(true);
  expect(app.shows("text:Usage")).toBe(true);
  expect(app.layout("id:next-desktop-sidebar")?.width).toBe(56);

  await app.press("id:next-nav-plugins");
  await app.waitFor("id:next-nav-more-popover", { state: "gone" });
  await app.waitFor("id:next-plugin-agent-import-standup-bot");
  expect(app.layout("id:next-desktop-sidebar")?.width).toBe(56);
});
