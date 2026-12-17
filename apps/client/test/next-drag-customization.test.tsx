import type {
  RightTabId,
  SidebarUtilityNavId,
} from "../src/shared/next-layout-order";
import { expect, open, test } from "nsh/test";
import {
  RIGHT_TABS_STORAGE_KEY,
  SIDEBAR_NAV_STORAGE_KEY,
} from "../src/shared/next-layout-order";

const fixture = "./fixtures/next-drag-customization.tsx";
const desktopOptions = {
  width: 1440,
  height: 900,
  locale: "en-US",
  platform: "macos",
} as const;

function centerY(layout: { y: number; height: number }): number {
  return layout.y + layout.height / 2;
}

function centerX(layout: { x: number; width: number }): number {
  return layout.x + layout.width / 2;
}

function sortedByY(
  app: Awaited<ReturnType<typeof open>>,
  ids: readonly SidebarUtilityNavId[],
): SidebarUtilityNavId[] {
  return [...ids].sort((a, b) => {
    const la = app.layout(`id:next-nav-${a}`);
    const lb = app.layout(`id:next-nav-${b}`);
    if (!la || !lb) throw new Error(`missing layout for ${a} or ${b}`);
    return la.y - lb.y;
  });
}

function sortedTabsByX(
  app: Awaited<ReturnType<typeof open>>,
  ids: readonly RightTabId[],
): RightTabId[] {
  return [...ids].sort((a, b) => {
    const la = app.layout(`id:next-rtab-${a}`);
    const lb = app.layout(`id:next-rtab-${b}`);
    if (!la || !lb) throw new Error(`missing tab layout for ${a} or ${b}`);
    return la.x - lb.x;
  });
}

function storedSidebarNav(app: Awaited<ReturnType<typeof open>>) {
  return JSON.parse(app.storage()[SIDEBAR_NAV_STORAGE_KEY]!) as {
    pinned: SidebarUtilityNavId[];
    more: SidebarUtilityNavId[];
  };
}

function storedRightTabs(app: Awaited<ReturnType<typeof open>>) {
  return JSON.parse(app.storage()[RIGHT_TABS_STORAGE_KEY]!) as RightTabId[];
}

// The pending tab (our parity addition) keeps its own slot in the order; the
// drag assertions below care about the five tabs the drags actually move.
function draggedRightTabs(app: Awaited<ReturnType<typeof open>>) {
  return storedRightTabs(app).filter((id) => id !== "pending");
}

test("Sidebar utility nav supports drag into collapsed/expanded More, drag out to pinned, reorder, navigation clicks, and persistence", async () => {
  const app = await open(fixture, desktopOptions);

  await app.waitFor("id:next-nav-pending");
  await app.waitFor("id:next-nav-tasks");
  await app.waitFor("id:next-nav-more");
  expect(app.shows("id:next-nav-plugins")).toBe(false);

  // 1. Drag tasks onto collapsed More with dragAndHold: ghost + drop line + auto-expand appear mid-drag
  const tasksBox = app.layout("id:next-nav-tasks")!;
  const moreBox = app.layout("id:next-nav-more")!;
  const dragIntoMoreDy = centerY(moreBox) - centerY(tasksBox);

  await app.dragAndHold("id:next-nav-tasks", { x: 0, y: dragIntoMoreDy });
  await app.waitFor("id:next-nav-drag-ghost");
  await app.waitFor("id:next-nav-drop-indicator");
  expect(app.count("id:next-nav-tasks")).toBe(1);
  // Auto-expanded More mid-drag
  await app.waitFor("id:next-nav-routines");

  await app.drop();
  await app.waitFor("id:next-nav-drag-ghost", { state: "gone" });
  expect(storedSidebarNav(app)).toEqual({
    pinned: ["pending"],
    more: ["tasks", "routines", "plugins", "market", "usage"],
  });
  // Dropping on collapsed More header keeps it collapsed afterwards
  expect(app.shows("id:next-nav-tasks")).toBe(false);

  // 2. Expand More and drag plugins out above pending (into pinned)
  await app.press("id:next-nav-more");
  await app.waitFor("id:next-nav-plugins");

  const pluginsBox = app.layout("id:next-nav-plugins")!;
  const pendingBox = app.layout("id:next-nav-pending")!;
  const dragOutDy = pendingBox.y + 4 - centerY(pluginsBox);
  await app.drag("id:next-nav-plugins", { x: 0, y: dragOutDy });

  expect(storedSidebarNav(app)).toEqual({
    pinned: ["plugins", "pending"],
    more: ["tasks", "routines", "market", "usage"],
  });
  expect(sortedByY(app, ["plugins", "pending"])).toEqual([
    "plugins",
    "pending",
  ]);

  // 3. Reorder within pinned (drag plugins below pending)
  const pluginsBox2 = app.layout("id:next-nav-plugins")!;
  const pendingBox2 = app.layout("id:next-nav-pending")!;
  await app.drag("id:next-nav-plugins", {
    x: 0,
    y: pendingBox2.y + pendingBox2.height - 2 - centerY(pluginsBox2),
  });
  expect(storedSidebarNav(app).pinned).toEqual(["pending", "plugins"]);
  expect(sortedByY(app, ["pending", "plugins"])).toEqual([
    "pending",
    "plugins",
  ]);

  // 4. Reorder within expanded More (drag usage above tasks)
  const usageBox = app.layout("id:next-nav-usage")!;
  const tasksInMoreBox = app.layout("id:next-nav-tasks")!;
  await app.drag("id:next-nav-usage", {
    x: 0,
    y: tasksInMoreBox.y + 4 - centerY(usageBox),
  });
  expect(storedSidebarNav(app).more).toEqual([
    "usage",
    "tasks",
    "routines",
    "market",
  ]);
  expect(sortedByY(app, ["usage", "tasks", "routines", "market"])).toEqual([
    "usage",
    "tasks",
    "routines",
    "market",
  ]);

  // 5. Drag pinned item (plugins) into already-expanded More between tasks & routines
  const pluginsBox3 = app.layout("id:next-nav-plugins")!;
  const routinesBox = app.layout("id:next-nav-routines")!;
  await app.drag("id:next-nav-plugins", {
    x: 0,
    y: routinesBox.y + 4 - centerY(pluginsBox3),
  });
  expect(storedSidebarNav(app)).toEqual({
    pinned: ["pending"],
    more: ["usage", "tasks", "plugins", "routines", "market"],
  });
  expect(app.shows("id:next-nav-plugins")).toBe(true);

  // 6. Ordinary clicks still navigate cleanly
  await app.press("id:next-nav-plugins");
  await app.waitFor("id:next-plugins-page");
  await app.press("id:next-nav-tasks");
  await app.waitFor("id:next-tasks-page");

  // 7. Reopen with persisted storage and verify layout + Y-order survive
  const saved = app.storage();
  app.dispose();

  const reopened = await open(fixture, { ...desktopOptions, storage: saved });
  await reopened.waitFor("id:next-nav-pending");
  await reopened.waitFor("id:next-nav-more");
  // Start page was chat, so More starts collapsed; pending is pinned, tasks & plugins are inside More
  expect(reopened.shows("id:next-nav-tasks")).toBe(false);
  expect(reopened.shows("id:next-nav-plugins")).toBe(false);
  await reopened.press("id:next-nav-more");
  await reopened.waitFor("id:next-nav-plugins");
  await reopened.waitFor("id:next-nav-usage");
  expect(
    sortedByY(reopened, ["usage", "tasks", "plugins", "routines", "market"]),
  ).toEqual(["usage", "tasks", "plugins", "routines", "market"]);
});

test("Sidebar surfaces unread badge when pending is inside collapsed More, syncs collapsed rail, handles empty buckets, and offers context menu actions", async () => {
  const app = await open(fixture, desktopOptions);
  await app.waitFor("id:next-nav-pending");

  // Drag pending onto collapsed More -> red count badge (2) appears on More
  const pendingBox = app.layout("id:next-nav-pending")!;
  const moreBox = app.layout("id:next-nav-more")!;
  await app.drag("id:next-nav-pending", {
    x: 0,
    y: centerY(moreBox) - centerY(pendingBox),
  });

  expect(storedSidebarNav(app)).toEqual({
    pinned: ["tasks"],
    more: ["pending", "routines", "plugins", "market", "usage"],
  });
  await app.waitFor("id:next-nav-more-badge");
  expect(app.texts()).toContain("2");

  // Expanding More moves badge back onto pending row; collapsing restores it on More
  await app.press("id:next-nav-more");
  await app.waitFor("id:next-nav-pending");
  expect(app.shows("id:next-nav-more-badge")).toBe(false);
  await app.press("id:next-nav-more");
  await app.waitFor("id:next-nav-more-badge");

  // Collapsed sidebar rail reflects customized pinned items (tasks shown; pending stays
  // reachable in the rail even inside More — our collapsed-rail parity behavior)
  await app.press("id:next-sidebar-collapse-btn");
  expect(app.shows("id:next-nav-tasks")).toBe(true);
  expect(app.shows("id:next-nav-pending")).toBe(true);
  await app.press("id:next-sidebar-collapse-btn");
  await app.waitFor("id:next-nav-more");

  // Context menu moves remaining pinned item (tasks) into More (emptying pinned)
  await app.rightClick("id:next-nav-tasks");
  await app.waitUntil(() => app.menu() !== null);
  expect(app.menu()?.map((e) => e.label)).toEqual([
    "Move to More",
    "Restore default order",
  ]);
  await app.chooseMenuItem("Move to More");
  expect(storedSidebarNav(app).pinned).toEqual([]);

  // Expand More and drag routines out above More to restore pinned from empty state
  await app.press("id:next-nav-more");
  await app.waitFor("id:next-nav-routines");
  const routinesBox = app.layout("id:next-nav-routines")!;
  const emptyMoreBox = app.layout("id:next-nav-more")!;
  await app.drag("id:next-nav-routines", {
    x: 0,
    y: emptyMoreBox.y - 4 - centerY(routinesBox),
  });
  expect(storedSidebarNav(app).pinned).toEqual(["routines"]);

  // Move all items out of More via context menu to verify empty More drop target hint
  for (const id of [
    "tasks",
    "pending",
    "plugins",
    "market",
    "usage",
  ] as const) {
    await app.rightClick(`id:next-nav-${id}`);
    await app.waitUntil(() => app.menu() !== null);
    await app.chooseMenuItem("Move out of More");
  }
  expect(storedSidebarNav(app).more).toEqual([]);
  await app.waitFor("id:next-nav-more-empty-hint");

  // Drag usage back into empty More
  const usagePinnedBox = app.layout("id:next-nav-usage")!;
  const hintBox = app.layout("id:next-nav-more-empty-hint")!;
  await app.drag("id:next-nav-usage", {
    x: 0,
    y: centerY(hintBox) - centerY(usagePinnedBox),
  });
  expect(storedSidebarNav(app).more).toEqual(["usage"]);

  // Context menu Restore default order resets layout
  await app.rightClick("id:next-nav-usage");
  await app.waitUntil(() => app.menu() !== null);
  await app.chooseMenuItem("Restore default order");
  expect(storedSidebarNav(app)).toEqual({
    pinned: ["pending", "tasks"],
    more: ["routines", "plugins", "market", "usage"],
  });
});

test("Chat right-sidebar tabs drag horizontally with ghost/indicator, coexist with PaneHandle resize, persist across reopen, and honor custom first tab", async () => {
  const app = await open(fixture, desktopOptions);
  await app.waitFor("id:next-rtab-members");
  await app.waitFor("id:next-rtab-terminal");

  // 1. Drag terminal to the first position with dragAndHold + drop
  const terminalBox = app.layout("id:next-rtab-terminal")!;
  const membersBox = app.layout("id:next-rtab-members")!;
  await app.dragAndHold("id:next-rtab-terminal", {
    x: membersBox.x + 2 - centerX(terminalBox),
    y: 0,
  });
  await app.waitFor("id:next-rtab-drag-ghost");
  await app.waitFor("id:next-rtab-drop-indicator");
  expect(app.count("id:next-rtab-terminal")).toBe(1);

  await app.drop();
  await app.waitFor("id:next-rtab-drag-ghost", { state: "gone" });
  expect(draggedRightTabs(app)).toEqual([
    "terminal",
    "members",
    "tasks",
    "artifacts",
    "files",
  ]);
  expect(
    sortedTabsByX(app, ["terminal", "members", "tasks", "artifacts", "files"]),
  ).toEqual(["terminal", "members", "tasks", "artifacts", "files"]);

  // 2. Drag members rightward past tasks & artifacts
  const membersBox2 = app.layout("id:next-rtab-members")!;
  const filesBox = app.layout("id:next-rtab-files")!;
  await app.drag("id:next-rtab-members", {
    x: filesBox.x - 4 - centerX(membersBox2),
    y: 0,
  });
  expect(draggedRightTabs(app)).toEqual([
    "terminal",
    "tasks",
    "artifacts",
    "members",
    "files",
  ]);
  expect(
    sortedTabsByX(app, ["terminal", "tasks", "artifacts", "members", "files"]),
  ).toEqual(["terminal", "tasks", "artifacts", "members", "files"]);

  // 3. Ordinary tab clicks still switch tabs
  await app.press("id:next-rtab-tasks");
  await app.waitFor("id:next-task-row-task-995");
  await app.press("id:next-rtab-artifacts");
  await app.waitFor("id:next-artifact-row-art-1");

  // 4. PaneHandle resize on left edge still works cleanly
  expect(app.layout("id:next-right-sidebar")?.width).toBe(292);
  await app.drag("id:pane-handle-nextPanel", { x: -68 });
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 360);

  // 5. Reopen with persisted storage: X-order persists and customized first tab (terminal) is active by default
  const saved = app.storage();
  app.dispose();

  const reopened = await open(fixture, { ...desktopOptions, storage: saved });
  await reopened.waitFor("id:next-tab-terminal");
  expect(
    sortedTabsByX(reopened, [
      "terminal",
      "tasks",
      "artifacts",
      "members",
      "files",
    ]),
  ).toEqual(["terminal", "tasks", "artifacts", "members", "files"]);

  // 6. Right-click tab context menu restores default order
  await reopened.rightClick("id:next-rtab-terminal");
  await reopened.waitUntil(() => reopened.menu() !== null);
  expect(reopened.menu()?.map((e) => e.label)).toEqual([
    "Restore default order",
  ]);
  await reopened.chooseMenuItem("Restore default order");
  expect(storedRightTabs(reopened)).toEqual([
    "members",
    "pending",
    "tasks",
    "artifacts",
    "files",
    "terminal",
  ]);
  expect(
    sortedTabsByX(reopened, [
      "members",
      "tasks",
      "artifacts",
      "files",
      "terminal",
    ]),
  ).toEqual(["members", "tasks", "artifacts", "files", "terminal"]);
});

test("Web platform supports tab drag persistence and Chinese context menus for sidebar and tabs", async () => {
  const webOptions = {
    width: 1440,
    height: 900,
    locale: "zh-CN",
    platform: "web",
  } as const;
  const app = await open(fixture, webOptions);
  await app.waitFor("id:next-rtab-members");
  await app.waitFor("id:next-rtab-files");

  const filesBox = app.layout("id:next-rtab-files")!;
  const membersBox = app.layout("id:next-rtab-members")!;
  await app.drag("id:next-rtab-files", {
    x: membersBox.x + 2 - centerX(filesBox),
    y: 0,
  });

  expect(draggedRightTabs(app)).toEqual([
    "files",
    "members",
    "tasks",
    "artifacts",
    "terminal",
  ]);

  // Web sidebar context menu fallback (ZH)
  await app.rightClick("id:next-nav-tasks");
  await app.waitFor("id:next-nav-context-menu");
  expect(app.texts()).toContain("移到「更多」");
  expect(app.texts()).toContain("恢复默认顺序");
  await app.press("id:next-nav-context-menu >> text:移到「更多」");
  await app.waitFor("id:next-nav-context-menu", { state: "gone" });
  expect(storedSidebarNav(app)).toEqual({
    pinned: ["pending"],
    more: ["tasks", "routines", "plugins", "market", "usage"],
  });

  const saved = app.storage();
  app.dispose();

  const reopened = await open(fixture, { ...webOptions, storage: saved });
  await reopened.waitFor("id:next-file-node-apps");
  expect(
    sortedTabsByX(reopened, [
      "files",
      "members",
      "tasks",
      "artifacts",
      "terminal",
    ]),
  ).toEqual(["files", "members", "tasks", "artifacts", "terminal"]);

  // Web right-sidebar tab context menu fallback (ZH) resets tab order
  await reopened.rightClick("id:next-rtab-files");
  await reopened.waitFor("id:next-rtab-context-menu");
  await reopened.press("id:next-rtab-context-menu >> text:恢复默认顺序");
  await reopened.waitFor("id:next-rtab-context-menu", { state: "gone" });
  expect(storedRightTabs(reopened)).toEqual([
    "members",
    "pending",
    "tasks",
    "artifacts",
    "files",
    "terminal",
  ]);
});
