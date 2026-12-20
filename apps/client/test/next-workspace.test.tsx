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

  // Clicking a collapsed group switches to chat
  await app.press("id:next-conv-row-design");
  await app.waitFor("id:next-chat-page");

  // Expand sidebar again
  await app.press("id:next-sidebar-collapse-btn");
  await app.waitFor("text:群聊与会话");
});

test("desktop and tablet Settings switch instantly without PushStack animation", async () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
  ]) {
    const app = await open(fixture, {
      width: viewport.width,
      height: viewport.height,
      locale: "zh-CN",
      clock: {},
    });

    await app.waitFor("id:next-desktop-sidebar");
    app.clock!.pause();

    await app.press("id:next-nav-settings");
    await app.clock!.runFor(10);
    expect(app.shows("id:next-settings-page")).toBe(true);
    expect(app.shows("id:next-desktop-sidebar")).toBe(false);
    expect(app.layout("id:next-settings-page")?.x).toBe(0);

    await app.press("id:next-settings-back-btn");
    await app.clock!.runFor(10);
    expect(app.shows("id:next-desktop-sidebar")).toBe(true);
    expect(app.shows("id:next-settings-page")).toBe(false);
  }
});

test("phone Settings preserves PushStack push/pop slide transition", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "web",
    locale: "zh-CN",
    clock: {},
  });

  await app.waitFor("id:next-phone-tab-more");
  await app.press("id:next-phone-tab-more");
  await app.waitFor("id:next-phone-more-settings");
  app.clock!.pause();

  await app.press("id:next-phone-more-settings");
  await app.clock!.runFor(60);
  expect(app.shows("id:next-phone-more-page")).toBe(true);
  expect(app.shows("id:next-settings-page")).toBe(true);

  await app.clock!.runFor(300);
  expect(app.shows("id:next-phone-more-page")).toBe(false);
  expect(app.shows("id:next-settings-page")).toBe(true);

  await app.press("id:next-settings-back-btn");
  await app.clock!.runFor(50);
  expect(app.shows("id:next-phone-more-page")).toBe(true);
  expect(app.shows("id:next-settings-page")).toBe(true);

  await app.clock!.runFor(250);
  expect(app.shows("id:next-settings-page")).toBe(false);
  expect(app.shows("id:next-phone-more-page")).toBe(true);
});

test("mobile phone Settings pushes and pops via native NavStack", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    locale: "zh-CN",
  });

  await app.waitFor("id:next-phone-tab-more");
  await app.press("id:next-phone-tab-more");
  await app.waitFor("id:next-phone-more-settings");

  await app.press("id:next-phone-more-settings");
  await app.waitFor("id:next-settings-page");
  expect(app.shows("id:next-settings-page")).toBe(true);
  expect(app.shows("id:next-phone-more-page")).toBe(false);

  await app.back();
  await app.waitFor("id:next-phone-more-page");
  expect(app.shows("id:next-phone-more-page")).toBe(true);
  expect(app.shows("id:next-settings-page")).toBe(false);
});
