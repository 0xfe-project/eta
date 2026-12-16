import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-workspace.tsx";

test("NextWorkspace renders Captain card, collapsible More nav, real Plugins & Settings routes, and sidebar collapse", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Captain card + groups + inbox badge
  expect(app.texts()).toContain("Captain");
  expect(app.texts()).toContain("eta");
  expect(app.texts()).toContain("Swiss Redesign");

  // More nav is collapsed by default, then expands to reveal Automations/Plugins/Usage
  expect(app.texts()).not.toContain("自动化");
  await app.press("label:更多");
  await app.waitFor("label:自动化");
  expect(app.texts()).toContain("自动化");
  expect(app.texts()).toContain("插件");

  // Navigate to Tasks page
  await app.press("label:任务 >> nth=0");
  await app.waitFor("id:next-tasks-page");

  // Navigate to Plugins page (real page, zero RouteSlot placeholder)
  await app.press("label:插件");
  await app.waitFor("id:next-plugins-page");

  // Navigate to Settings page (dedicated Settings sidebar + Appearance with UI version toggle)
  await app.press("label:设置");
  await app.waitFor("id:next-settings-page");
  await app.waitFor("id:next-settings-nav");
  await app.waitFor("id:next-settings-ui-version-seg");

  // Return from Settings via ← 设置
  await app.press("id:next-settings-back-btn");
  await app.waitFor("id:next-plugins-page");

  // Collapse sidebar: section header hides, but collapsed group list and new group button stay usable
  await app.press("id:next-sidebar-collapse-btn");
  expect(app.texts()).not.toContain("群聊与会话");
  expect(app.shows("id:next-sidebar-collapsed-new-group-btn")).toBe(true);
  expect(app.shows("id:next-conv-row-eta")).toBe(true);
  expect(app.shows("id:next-conv-row-design")).toBe(true);

  // Collapsed rail: the Captain card carries its context ring, and the 更多
  // bucket's destinations (Automations/Plugins/Usage) stay reachable as icon rows.
  expect(app.shows("id:next-captain-context-ring")).toBe(true);
  expect(app.shows("id:next-nav-routines")).toBe(true);
  expect(app.shows("id:next-nav-plugins")).toBe(true);
  expect(app.shows("id:next-nav-usage")).toBe(true);
  await app.press("id:next-nav-routines");
  await app.waitFor("id:next-automations-page");

  // Clicking a collapsed group switches to chat
  await app.press("id:next-conv-row-design");
  await app.waitFor("id:next-chat-page");

  // Expand sidebar again: the Captain ring is an collapsed-rail-only feature
  await app.press("id:next-sidebar-collapse-btn");
  await app.waitFor("text:群聊与会话");
  expect(app.count("id:next-captain-context-ring")).toBe(0);
});
