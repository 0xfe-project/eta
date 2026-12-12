import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-right-sidebar-files.tsx";

function expectFullInnerWidth(
  sidebar: { x: number; width: number },
  target: { x: number; width: number },
  padding = 24,
) {
  const expectedInner = sidebar.width - padding;
  expect(Math.abs(target.width - expectedInner)).toBeLessThanOrEqual(2);
  expect(Math.abs(target.x - (sidebar.x + padding / 2))).toBeLessThanOrEqual(2);
}

test("NextRightSidebar Files, Tasks, and Artifacts tabs fill 100% inner width on few/short items", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-file-node-a.ts");
  await app.waitFor("id:next-file-node-README.md");

  const sidebar = app.layout("id:next-right-sidebar");
  const filesTab = app.layout("id:next-tab-files");
  const searchInput = app.layout("id:next-files-search");
  const collapseBtn = app.layout("id:next-files-collapse-all");
  const nodeA = app.layout("id:next-file-node-a.ts");
  const nodeReadme = app.layout("id:next-file-node-README.md");

  expect(sidebar).toBeDefined();
  expect(filesTab).toBeDefined();
  expect(searchInput).toBeDefined();
  expect(collapseBtn).toBeDefined();
  expect(nodeA).toBeDefined();
  expect(nodeReadme).toBeDefined();

  expectFullInnerWidth(sidebar!, filesTab!);
  expectFullInnerWidth(sidebar!, nodeA!);
  expectFullInnerWidth(sidebar!, nodeReadme!);

  // Search bar + collapse button row spans the full inner width (with 2px horizontal padding)
  const rightEdge = collapseBtn!.x + collapseBtn!.width;
  const expectedRightEdge = sidebar!.x + sidebar!.width - 12 - 2;
  expect(Math.abs(rightEdge - expectedRightEdge)).toBeLessThanOrEqual(2);

  // Tasks tab with 0 items also spans full inner width
  await app.press("id:next-rtab-tasks");
  await app.waitFor("id:next-tab-tasks");
  const tasksTab = app.layout("id:next-tab-tasks");
  expect(tasksTab).toBeDefined();
  expectFullInnerWidth(sidebar!, tasksTab!);

  // Artifacts tab with 0 items also spans full inner width
  await app.press("id:next-rtab-artifacts");
  await app.waitFor("id:next-tab-artifacts");
  const artifactsTab = app.layout("id:next-tab-artifacts");
  expect(artifactsTab).toBeDefined();
  expectFullInnerWidth(sidebar!, artifactsTab!);
});
