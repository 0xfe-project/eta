import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat.tsx";

test("NextRightSidebar expanded drawer respects top, right, and bottom safe-area insets", async () => {
  const safeArea = { top: 59, right: 44, bottom: 34 };
  const app = await open(fixture, {
    reducedMotion: true,
    width: 900,
    height: 700,
    safeArea,
    locale: "en-US",
  });

  await app.waitFor("id:next-chat-rail-toggle");
  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-right-sidebar-drawer");
  await app.waitFor("id:next-right-sidebar-close");

  const drawer = app.layout("id:next-right-sidebar-drawer")!;
  const tablist = app.layout("role:tablist")!;
  const closeBtn = app.layout("id:next-right-sidebar-close")!;
  expect(drawer).toBeDefined();
  expect(tablist).toBeDefined();
  expect(closeBtn).toBeDefined();

  // Top safe area: 5-tab bar and close button sit below the status bar / notch
  expect(tablist.y).toBeGreaterThanOrEqual(drawer.y + safeArea.top);
  expect(closeBtn.y).toBeGreaterThanOrEqual(drawer.y + safeArea.top);

  // Right safe area: close button and tablist stay clear of the right inset
  expect(closeBtn.x + closeBtn.width).toBeLessThanOrEqual(
    drawer.x + drawer.width - safeArea.right,
  );

  // Bottom safe area: terminal / content container respects bottom inset
  await app.press("id:next-rtab-terminal");
  await app.waitFor("id:next-tab-terminal");
  const terminal = app.layout("id:next-tab-terminal")!;
  expect(terminal).toBeDefined();
  expect(terminal.y + terminal.height).toBeLessThanOrEqual(
    drawer.y + drawer.height - safeArea.bottom,
  );
});

test("NextRightSidebar drawer and docked mode have zero offset when safe-area insets are 0", async () => {
  const drawerApp = await open(fixture, {
    reducedMotion: true,
    width: 900,
    height: 700,
    locale: "en-US",
  });

  await drawerApp.waitFor("id:next-chat-rail-toggle");
  await drawerApp.press("id:next-chat-rail-toggle");
  await drawerApp.waitFor("id:next-right-sidebar-drawer");
  await drawerApp.waitFor("id:next-right-sidebar-close");

  const drawer = drawerApp.layout("id:next-right-sidebar-drawer")!;
  const tablist = drawerApp.layout("role:tablist")!;
  expect(drawer.width).toBe(320);
  expect(tablist.y - drawer.y).toBeLessThan(16);

  const dockedApp = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await dockedApp.waitFor("id:next-right-sidebar");
  const sidebar = dockedApp.layout("id:next-right-sidebar")!;
  const dockedTablist = dockedApp.layout("role:tablist")!;
  expect(sidebar.width).toBe(292);
  expect(dockedTablist.y - sidebar.y).toBeLessThan(16);
});
