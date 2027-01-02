import type { App } from "nsh/test";
import { expect, open, test } from "nsh/test";

const colorful = "./fixtures/next-workspace.tsx";
const minimalist = "./fixtures/tablet-list.tsx";
const safeArea = { top: 32, left: 10, right: 14, bottom: 23 };
const tablet = {
  platform: "android",
  width: 1024,
  height: 768,
  safeArea,
  locale: "en-US",
  reducedMotion: true,
} as const;

function checkFill(
  app: App,
  fill: string,
  pane: string,
  start: number,
  end: number,
) {
  const box = app.layout(fill)!;
  expect(box.hidden || box.clipped).toBe(false);
  expect([box.x, box.x + box.width, box.y, box.height]).toEqual([
    start,
    end,
    0,
    safeArea.top,
  ]);
  expect(app.layout(pane)!.y).toBe(safeArea.top);
  expect(app.viewStyle(fill)!.backgroundColor).toBe(
    app.viewStyle(pane)!.backgroundColor,
  );
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`Android ${colorScheme}: Colorful panes own the status bar across resize, collapse and navigation`, async () => {
    const app = await open(colorful, {
      ...tablet,
      colorScheme,
      storage: { "eta.sidebar.width": "332" },
    });
    await app.press("id:next-conv-row-design");
    const sidebar = "id:next-desktop-sidebar";
    const fill = "id:next-sidebar-status-bar";
    const header = "id:next-chat-header";
    const checkChat = (width: number) => {
      const split = app.layout(header)!.x;
      expect(split).toBe(safeArea.left + app.layout(sidebar)!.width);
      checkFill(app, fill, sidebar, 0, split);
      checkFill(app, "id:next-status-bar", header, 0, width);
      expect(app.viewStyle(fill)!.borderWidths).toEqual(
        app.viewStyle(sidebar)!.borderWidths,
      );
      expect(app.viewStyle(fill)!.backgroundColor).not.toBe(
        app.viewStyle(header)!.backgroundColor,
      );
      expect(
        app.layout("id:next-sidebar-collapse-btn")!.y,
      ).toBeGreaterThanOrEqual(safeArea.top);
    };
    expect(app.layout(sidebar)!.width).toBe(332);
    checkChat(1024);
    await app.press("id:next-sidebar-collapse-btn");
    expect(app.layout(sidebar)!.width).toBeLessThan(332);
    checkChat(1024);
    await app.press("id:next-sidebar-collapse-btn");
    await app.setViewport(1280, 800);
    checkChat(1280);
    const panel = "id:next-right-sidebar";
    checkFill(
      app,
      "id:next-panel-status-bar",
      panel,
      app.layout(panel)!.x,
      1280,
    );
    await app.press("id:next-nav-pending");
    const inbox = app.layout("id:next-inbox-list")!;
    checkFill(
      app,
      "id:next-inbox-status-bar",
      "id:next-inbox-list",
      inbox.x,
      inbox.x + inbox.width,
    );
    await app.setViewport(768, 1024);
    expect(app.shows("id:next-inbox-status-bar")).toBe(false);
    await app.press("id:next-nav-settings");
    expect(app.shows(fill)).toBe(false);
    const nav = app.layout("id:next-settings-nav")!;
    checkFill(
      app,
      "id:next-settings-status-bar",
      "id:next-settings-nav",
      0,
      nav.x + nav.width,
    );
    app.dispose();
  });

  test(`Android ${colorScheme}: folding to a phone follows the active tab and keeps the bottom inset`, async () => {
    const app = await open(colorful, { ...tablet, colorScheme });
    await app.setViewport(390, 844);
    expect(app.shows("id:next-sidebar-status-bar")).toBe(false);
    const fill = "id:next-status-bar";
    checkFill(app, fill, "id:next-phone-chat-list", 0, 390);
    const chat = app.viewStyle(fill)!.backgroundColor;
    await app.press("id:next-phone-tab-tasks");
    checkFill(app, fill, "id:next-tasks-page", 0, 390);
    expect(app.viewStyle(fill)!.backgroundColor).not.toBe(chat);
    const tabs = app.layout("id:next-phone-tab-bar")!;
    expect(tabs.y + tabs.height).toBe(844 - safeArea.bottom);
    await app.press("id:next-phone-tab-chat");
    checkFill(app, fill, "id:next-phone-chat-list", 0, 390);
    app.dispose();
  });
}

test("Android starts on a phone, unfolds, and still clears the keyboard and cutout", async () => {
  const app = await open(colorful, {
    ...tablet,
    width: 390,
    height: 844,
    safeArea: { top: 49, bottom: 20 },
    modules: { nsh: { keyboardFrame: { height: 310, duration: 0 } } },
  });
  const list = app.layout("id:next-phone-chat-list")!;
  expect(list.y).toBe(49);
  expect(list.y + list.height).toBe(844 - 310);
  expect(app.shows("id:next-phone-tab-bar")).toBe(false);
  await app.setViewport(840, 900);
  const fill = app.layout("id:next-sidebar-status-bar")!;
  expect(fill.clipped).toBe(false);
  expect([fill.y, fill.height]).toEqual([0, 49]);
  expect(app.layout("id:next-desktop-sidebar")!.y).toBe(49);
  app.dispose();
});

test("Android Minimalist keeps rail and group list dividers aligned when folding the list and opening Settings", async () => {
  const app = await open(minimalist, tablet);
  const rail = app.layout("id:tablet-rail-status-bar")!;
  const list = app.layout("id:chat-list-status-bar")!;
  const content = app.layout("id:workspace-content")!;
  expect([rail.x, rail.width, list.x]).toEqual([0, content.x, content.x]);
  expect(list.x + list.width).toBe(app.layout("id:conversation-canvas")!.x);
  expect(content.y).toBe(safeArea.top);
  await app.press("label:Collapse sidebar");
  expect(app.shows("id:chat-list-status-bar")).toBe(false);
  expect(app.layout("id:conversation-canvas")!.x).toBe(content.x);
  await app.press("label:Settings");
  checkFill(
    app,
    "id:settings-status-bar",
    "id:settings-navigation",
    content.x,
    app.layout("id:settings-section")!.x,
  );
  app.dispose();
});

test("Android Minimalist phone uses the list canvas without a tablet rail", async () => {
  const app = await open(minimalist, { ...tablet, width: 390, height: 844 });
  checkFill(app, "id:workspace-status-bar", "id:workspace-content", 0, 390);
  expect(app.shows("id:tablet-rail-status-bar")).toBe(false);
  expect(app.layout("label:New conversation")!.y).toBeGreaterThanOrEqual(
    safeArea.top,
  );
  app.dispose();
});

test("non-Android and zero top insets leave the workspace inside the original safe area", async () => {
  for (const platform of ["ios", "web", "android"] as const) {
    const top = platform === "android" ? 0 : safeArea.top;
    const app = await open(colorful, {
      ...tablet,
      platform,
      safeArea: { ...safeArea, top },
    });
    expect(app.layout("id:next-desktop-sidebar")!.y).toBe(top);
    expect(app.layout("id:next-status-bar")).toBe(null);
    expect(app.layout("id:next-sidebar-status-bar")).toBe(null);
    app.dispose();
  }
});
