import { expect, open, test } from "nsh/test";
import { palette } from "../src/shared/theme";

const fixture = "./fixtures/next-chat.tsx";
const viewportWidth = 1440;
const desktopOptions = {
  width: viewportWidth,
  height: 900,
  locale: "en-US",
  platform: "macos",
} as const;

const rgba = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

test("NextRightSidebar starts at 292px and drags left to widen and right to narrow/clamp across all 5 tabs and docked task", async () => {
  const app = await open(fixture, desktopOptions);

  const initial = app.layout("id:next-right-sidebar");
  expect(initial?.width).toBe(292);
  expect(initial?.x).toBe(viewportWidth - 292);
  expect(app.accessibility("id:pane-handle-nextPanel")).toMatchObject({
    role: "adjustable",
    label: "Resize panel",
  });
  const handleBox = app.layout("id:pane-handle-nextPanel");
  expect(handleBox?.width).toBe(12);
  expect(handleBox?.x).toBe(initial!.x - 4);

  // Members tab: drag left widens beyond 292px
  await app.drag("id:pane-handle-nextPanel", { x: -68 });
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 360);
  expect(app.layout("id:next-right-sidebar")?.x).toBe(viewportWidth - 360);
  expect(app.storage()["eta.next.panel.width"]).toBe("360");
  expect(app.storage()["eta.panel.width"]).toBeUndefined();

  // Tasks tab: drag right narrows below default 292px, docked task clamps at 260px
  await app.press("id:next-rtab-tasks");
  await app.waitFor("id:next-task-row-task-817");
  await app.drag("id:pane-handle-nextPanel", { x: 88 });
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 272);

  await app.press("id:next-task-row-task-817");
  await app.waitFor("id:next-docked-task-detail");
  await app.drag("id:pane-handle-nextPanel", { x: 80 });
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 260);
  await app.press("id:next-docked-task-back");
  await app.waitFor("id:next-task-row-task-817");

  // Artifacts tab: drag left widens from 260px to 320px
  await app.press("id:next-rtab-artifacts");
  await app.waitFor("id:next-artifact-row-art-1");
  await app.drag("id:pane-handle-nextPanel", { x: -60 });
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 320);

  // Files tab: drag left widens from 320px to 360px
  await app.press("id:next-rtab-files");
  await app.waitFor("id:next-file-node-apps");
  await app.drag("id:pane-handle-nextPanel", { x: -40 });
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 360);

  // Terminal tab: drag far left clamps at 720px
  await app.press("id:next-rtab-terminal");
  await app.waitFor("id:next-tab-terminal");
  await app.drag("id:pane-handle-nextPanel", { x: -500 });
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 720);
  expect(app.storage()["eta.next.panel.width"]).toBe("720");
});

test("PaneHandle divider highlights on hover and active drag with zero layout shift in Light and Dark modes", async () => {
  const app = await open(fixture, desktopOptions);
  const light = palette("light");
  const dark = palette("dark");

  // Light mode
  await app.hover("id:next-rtab-members");
  const lightSidebarBefore = app.layout("id:next-right-sidebar")!;
  const lightTabBefore = app.layout("id:next-rtab-members")!;
  expect(
    app.viewStyle("id:pane-handle-divider-nextPanel")?.backgroundColor ?? null,
  ).toBeNull();

  await app.hover("id:pane-handle-nextPanel");
  expect(
    app.viewStyle("id:pane-handle-divider-nextPanel")?.backgroundColor,
  ).toBe(rgba(light.strong));
  expect(app.layout("id:next-right-sidebar")).toEqual(lightSidebarBefore);
  expect(app.layout("id:next-rtab-members")).toEqual(lightTabBefore);

  await app.dragAndHold("id:pane-handle-nextPanel", { x: 0, y: 0 });
  expect(
    app.viewStyle("id:pane-handle-divider-nextPanel")?.backgroundColor,
  ).toBe(rgba(light.ring));
  expect(app.layout("id:next-right-sidebar")).toEqual(lightSidebarBefore);
  expect(app.layout("id:next-rtab-members")).toEqual(lightTabBefore);
  await app.drop();

  await app.hover("id:next-rtab-members");
  expect(
    app.viewStyle("id:pane-handle-divider-nextPanel")?.backgroundColor ?? null,
  ).toBeNull();

  // Switch to Dark mode via Settings and return to Chat
  await app.press("id:next-nav-settings");
  await app.waitFor("id:next-settings-theme-seg");
  await app.press("id:next-settings-theme-seg >> label:Dark");
  await app.press("id:next-settings-back-btn");
  await app.waitFor("id:next-right-sidebar");

  await app.hover("id:next-rtab-members");
  const darkSidebarBefore = app.layout("id:next-right-sidebar")!;
  const darkTabBefore = app.layout("id:next-rtab-members")!;
  expect(
    app.viewStyle("id:pane-handle-divider-nextPanel")?.backgroundColor ?? null,
  ).toBeNull();

  await app.hover("id:pane-handle-nextPanel");
  expect(
    app.viewStyle("id:pane-handle-divider-nextPanel")?.backgroundColor,
  ).toBe(rgba(dark.strong));
  expect(app.layout("id:next-right-sidebar")).toEqual(darkSidebarBefore);
  expect(app.layout("id:next-rtab-members")).toEqual(darkTabBefore);

  await app.dragAndHold("id:pane-handle-nextPanel", { x: 0, y: 0 });
  expect(
    app.viewStyle("id:pane-handle-divider-nextPanel")?.backgroundColor,
  ).toBe(rgba(dark.ring));
  expect(app.layout("id:next-right-sidebar")).toEqual(darkSidebarBefore);
  expect(app.layout("id:next-rtab-members")).toEqual(darkTabBefore);
  await app.drop();

  await app.hover("id:next-rtab-members");
  expect(
    app.viewStyle("id:pane-handle-divider-nextPanel")?.backgroundColor ?? null,
  ).toBeNull();
});

test("NextRightSidebar supports keyboard adjustment (ArrowLeft/ArrowRight/Home/End) and persists eta.next.panel.width", async () => {
  const app = await open(fixture, desktopOptions);
  expect(app.layout("id:next-right-sidebar")?.width).toBe(292);

  // Focus the handle by grabbing it in place (0px delta keeps 292px width)
  await app.drag("id:pane-handle-nextPanel", { x: 0 });
  expect(app.layout("id:next-right-sidebar")?.width).toBe(292);

  await app.keyboard.press("home");
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 260);
  expect(app.storage()["eta.next.panel.width"]).toBe("260");

  await app.keyboard.press("right");
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 276);
  expect(app.storage()["eta.next.panel.width"]).toBe("276");

  await app.keyboard.press("shift+right");
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 340);
  expect(app.storage()["eta.next.panel.width"]).toBe("340");

  await app.keyboard.press("left");
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 324);
  expect(app.storage()["eta.next.panel.width"]).toBe("324");

  await app.keyboard.press("shift+left");
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 260);
  expect(app.storage()["eta.next.panel.width"]).toBe("260");

  await app.keyboard.press("end");
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 720);
  expect(app.storage()["eta.next.panel.width"]).toBe("720");

  // Drag to 412px and verify persistence across reopen
  await app.drag("id:pane-handle-nextPanel", { x: 308 });
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 412);
  const saved = app.storage();
  expect(saved["eta.next.panel.width"]).toBe("412");
  app.dispose();

  const reopened = await open(fixture, { ...desktopOptions, storage: saved });
  await reopened.waitUntil(
    () => reopened.layout("id:next-right-sidebar")?.width === 412,
  );
  reopened.dispose();

  // Stored out-of-range value is clamped to 260px
  const clamped = await open(fixture, {
    ...desktopOptions,
    storage: { "eta.next.panel.width": "180" },
  });
  await clamped.waitUntil(
    () => clamped.layout("id:next-right-sidebar")?.width === 260,
  );
  clamped.dispose();

  // Isolated from Legacy panel width key
  const isolated = await open(fixture, {
    ...desktopOptions,
    storage: { "eta.panel.width": "520" },
  });
  await isolated.waitFor("id:next-right-sidebar");
  expect(isolated.layout("id:next-right-sidebar")?.width).toBe(292);
});

test("NextRightSidebar drag-resize works on web platform", async () => {
  const app = await open(fixture, {
    width: viewportWidth,
    height: 900,
    locale: "en-US",
    platform: "web",
  });

  expect(app.layout("id:next-right-sidebar")?.width).toBe(292);
  await app.drag("id:pane-handle-nextPanel", { x: -68 });
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 360);
  expect(app.storage()["eta.next.panel.width"]).toBe("360");

  await app.drag("id:pane-handle-nextPanel", { x: 140 });
  await app.waitUntil(() => app.layout("id:next-right-sidebar")?.width === 260);
  expect(app.storage()["eta.next.panel.width"]).toBe("260");
});
