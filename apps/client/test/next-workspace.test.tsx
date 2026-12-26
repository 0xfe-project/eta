import { expect, open, test } from "nsh/test";
import { sizes } from "../src/shared/tokens";

const fixture = "./fixtures/next-workspace.tsx";

for (const collapsed of [false, true]) {
  test(`task source opens the original group and highlights the old ${collapsed ? "collapsed" : "expanded"} card`, async () => {
    const app = await open(fixture, {
      width: 1280,
      height: 800,
      locale: "en-US",
      reducedMotion: true,
      storage: {
        nextWorkspaceMode: "task-source",
        "eta.card-folds.v1": JSON.stringify({
          "neighbor-card": collapsed ? 0 : 1,
        }),
      },
    });

    await app.press("id:next-conv-row-design");
    await app.waitFor("text:Current linked conversation");
    await app.press("id:next-nav-tasks");
    await app.press("id:next-tasks-row-source-task");
    await app.waitFor("id:next-task-view-source");
    expect(app.shows("id:next-card-folded-row-card:source-card")).toBe(false);
    await app.press("id:next-task-view-source");
    await app.waitFor("id:next-jump-highlight-card:source-card");
    expect(app.shows("id:next-jump-highlight-card:neighbor-card")).toBe(false);
    expect(app.shows("id:next-card-folded-row-card:source-card")).toBe(
      collapsed,
    );
    app.dispose();
  });
}

test("task source opens the original conversation when its message is unavailable", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    reducedMotion: true,
    storage: { nextWorkspaceMode: "task-source-conversation" },
  });
  await app.press("id:next-conv-row-design");
  await app.waitFor("text:Current linked conversation");
  await app.press("id:next-nav-tasks");
  await app.press("id:next-tasks-row-source-task");
  await app.waitFor("label:Open source conversation");
  await app.press("label:Open source conversation");
  await app.waitFor("text:Latest chat message");
  expect(app.shows("id:next-jump-highlight-card:source-card")).toBe(false);
  app.dispose();
});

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

test("the phone Pending badge does not count settled inbox history", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "web",
    locale: "en-US",
    storage: { nextWorkspaceMode: "settled" },
  });

  await app.waitFor("id:next-phone-tab-pending");
  expect(app.shows("label:Pending >> text:9")).toBe(false);

  await app.press("id:next-phone-tab-pending");
  await app.waitFor("id:next-inbox-page");
  await app.waitFor("text:All caught up");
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

test("tablet and unfolded foldable default to expanded left sidebar and collapse via toggle or Android Back", async () => {
  for (const cfg of [
    { width: 768, height: 1024, platform: "web" as const },
    { width: 840, height: 900, platform: "android" as const },
  ]) {
    const app = await open(fixture, {
      ...cfg,
      locale: "zh-CN",
    });

    await app.waitFor("id:next-desktop-sidebar");
    expect(app.layout("id:next-desktop-sidebar")?.width).toBe(sizes.sidebar);
    expect(app.shows("text:群聊与会话")).toBe(true);

    // Manual collapse via button
    await app.press("id:next-sidebar-collapse-btn");
    await app.waitUntil(
      () => app.layout("id:next-desktop-sidebar")?.width === 56,
    );

    // Manual expand via button
    await app.press("id:next-sidebar-collapse-btn");
    await app.waitUntil(
      () => app.layout("id:next-desktop-sidebar")?.width === sizes.sidebar,
    );

    // Android Back collapses expanded narrow sidebar
    if (cfg.platform === "android") {
      await app.back();
      await app.waitUntil(
        () => app.layout("id:next-desktop-sidebar")?.width === 56,
      );
    }
    app.dispose();
  }
});

test("unfolding a foldable from phone (<600px) to tablet (>=600px) opens left sidebar expanded immediately", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    locale: "zh-CN",
  });

  await app.waitFor("id:next-phone-chat-list");
  expect(app.shows("id:next-desktop-sidebar")).toBe(false);

  // Unfold to tablet width -> left sidebar appears expanded immediately
  await app.setViewport(800, 900);
  await app.waitFor("id:next-desktop-sidebar");
  expect(app.layout("id:next-desktop-sidebar")?.width).toBe(sizes.sidebar);

  // Manually collapse, fold back to phone, then unfold again -> re-expands immediately
  await app.press("id:next-sidebar-collapse-btn");
  await app.waitUntil(
    () => app.layout("id:next-desktop-sidebar")?.width === 56,
  );
  await app.setViewport(390, 844);
  await app.waitFor("id:next-phone-chat-list");
  await app.setViewport(800, 900);
  await app.waitFor("id:next-desktop-sidebar");
  expect(app.layout("id:next-desktop-sidebar")?.width).toBe(sizes.sidebar);
});

test("sidebar collapse/expand animates interruptibly and snaps with reduceMotion", async () => {
  const animated = await open(fixture, {
    width: 840,
    height: 900,
    platform: "android",
    locale: "zh-CN",
    clock: {},
  });
  await animated.waitFor("id:next-desktop-sidebar");
  animated.clock!.pause();

  await animated.press("id:next-sidebar-collapse-btn");
  await animated.clock!.runFor(60);
  expect(animated.accessibility("id:next-sidebar-body")?.busy).toBe(true);

  // Interrupt mid-flight back to expanded
  await animated.press("id:next-sidebar-collapse-btn");
  await animated.clock!.runFor(260);
  expect(animated.accessibility("id:next-sidebar-body")?.busy).toBe(false);
  expect(animated.layout("id:next-desktop-sidebar")?.width).toBe(sizes.sidebar);

  // Full collapse settles cleanly
  await animated.press("id:next-sidebar-collapse-btn");
  await animated.clock!.runFor(240);
  expect(animated.accessibility("id:next-sidebar-body")?.busy).toBe(false);
  expect(animated.layout("id:next-desktop-sidebar")?.width).toBe(56);
  animated.dispose();

  const reduced = await open(fixture, {
    width: 840,
    height: 900,
    platform: "android",
    locale: "zh-CN",
    reducedMotion: true,
    clock: {},
  });
  await reduced.waitFor("id:next-desktop-sidebar");
  reduced.clock!.pause();

  await reduced.press("id:next-sidebar-collapse-btn");
  await reduced.clock!.runFor(10);
  expect(reduced.accessibility("id:next-sidebar-body")?.busy).not.toBe(true);
  expect(reduced.layout("id:next-desktop-sidebar")?.width).toBe(56);
});
