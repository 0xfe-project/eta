import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { nextElevation, palette } from "../src/shared/theme";

const fixture = "./fixtures/next-right-sidebar-redesign.tsx";

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

function assertNoHoverJitter(
  before: Record<string, ViewLayout>,
  after: Record<string, ViewLayout>,
) {
  for (const [selector, b] of Object.entries(before)) {
    const a = after[selector];
    expect(a).not.toBeNull();
    expect(Math.abs(a!.x - b.x)).toBeLessThan(0.5);
    expect(Math.abs(a!.y - b.y)).toBeLessThan(0.5);
    expect(Math.abs(a!.width - b.width)).toBeLessThan(0.5);
    expect(Math.abs(a!.height - b.height)).toBeLessThan(0.5);
  }
}

test("Top 5-Tab Direction A header aligns to 12px rail, shows pill only for active tab, and fits ZH/EN within 268px", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.waitFor("id:next-right-sidebar");
  const sidebar = app.layout("id:next-right-sidebar")!;
  expect(sidebar).toBeDefined();
  expect(sidebar.width).toBe(292);

  const tablist = app.layout("role:tablist")!;
  expect(tablist).toBeDefined();
  expect(tablist.height).toBe(28);
  expect(Math.abs(tablist.x - (sidebar.x + 12))).toBeLessThanOrEqual(1);
  expect(Math.abs(tablist.width - 268)).toBeLessThanOrEqual(1);

  const tabIds = [
    "next-rtab-members",
    "next-rtab-tasks",
    "next-rtab-artifacts",
    "next-rtab-files",
    "next-rtab-terminal",
  ];

  const assertDirectionAFits = (activeId: string) => {
    const boxes = tabIds.map((id) => app.layout(`id:${id}`)!);
    expect(Math.abs(boxes[0]!.x - tablist.x)).toBeLessThanOrEqual(0.5);
    for (let i = 0; i < boxes.length; i++) {
      const t = boxes[i]!;
      expect(t).toBeDefined();
      expect(t.height).toBe(28);
      if (tabIds[i] === activeId) {
        expect(t.width).toBeGreaterThan(28 + 12);
      } else {
        expect(Math.abs(t.width - 28)).toBeLessThan(0.5);
      }
      expect(t.x).toBeGreaterThanOrEqual(tablist.x - 1);
      expect(t.x + t.width).toBeLessThanOrEqual(tablist.x + tablist.width + 1);
      if (i > 0) {
        expect(
          Math.abs(t.x - (boxes[i - 1]!.x + boxes[i - 1]!.width) - 4),
        ).toBeLessThan(0.5);
      }
    }
    const last = boxes[boxes.length - 1]!;
    expect(last.x + last.width).toBeLessThan(tablist.x + tablist.width - 12);
  };

  // ZH: fixture opens on Artifacts; active tab expands with label while inactive tabs stay uniform 28x28 chips
  assertDirectionAFits("next-rtab-artifacts");
  const zhActive = app.layout("id:next-rtab-artifacts")!;
  const zhInactive = app.layout("id:next-rtab-tasks")!;
  expect(zhActive.width).toBeGreaterThan(zhInactive.width + 12);

  // Switch to EN and switch active tab to Tasks; verify Direction A expands newly selected label within 268px
  await app.press("id:fixture-lang-en");
  await app.press("id:next-rtab-tasks");
  await app.waitFor("id:next-task-row-task-1009");
  assertDirectionAFits("next-rtab-tasks");
  const enActive = app.layout("id:next-rtab-tasks")!;
  const enInactive = app.layout("id:next-rtab-artifacts")!;
  expect(enActive.width).toBeGreaterThan(enInactive.width + 12);
});

test("Top 5-Tab bar renders 28x28 selectedSoft icon chips at full opacity and hovers to selected without layout jitter in Light and Dark", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.waitFor("id:next-right-sidebar");
  const tabIds = [
    "next-rtab-members",
    "next-rtab-tasks",
    "next-rtab-artifacts",
    "next-rtab-files",
    "next-rtab-terminal",
  ];
  const tracked = ["role:tablist", ...tabIds.map((id) => `id:${id}`)];

  for (const scheme of ["light", "dark"] as const) {
    const pal = palette(scheme);
    const el = nextElevation(pal);
    await app.hover(
      scheme === "light" ? "id:fixture-theme-light" : "id:fixture-theme-dark",
    );
    await app.press(
      scheme === "light" ? "id:fixture-theme-light" : "id:fixture-theme-dark",
    );
    await app.press("id:next-rtab-artifacts");
    await app.waitFor("id:next-tab-artifacts");

    const activeStyle = app.viewStyle("id:next-rtab-artifacts");
    expect(activeStyle?.backgroundColor).toBe(rgbaHex(el.card));
    expect(activeStyle?.opacity).toBe(1);
    expect(activeStyle?.effectiveOpacity).toBe(1);

    for (const id of tabIds) {
      if (id === "next-rtab-artifacts") continue;
      const box = app.layout(`id:${id}`)!;
      expect(Math.abs(box.width - 28)).toBeLessThan(0.5);
      expect(Math.abs(box.height - 28)).toBeLessThan(0.5);
      const style = app.viewStyle(`id:${id}`);
      expect(style?.backgroundColor).toBe(rgbaHex(pal.selectedSoft));
      expect(style?.opacity).toBe(1);
      expect(style?.effectiveOpacity).toBe(1);
    }

    const before = Object.fromEntries(tracked.map((s) => [s, app.layout(s)!]));
    await app.hover("id:next-rtab-tasks");
    expect(app.viewStyle("id:next-rtab-tasks")?.backgroundColor).toBe(
      rgbaHex(pal.selected),
    );
    const afterHoverTasks = Object.fromEntries(
      tracked.map((s) => [s, app.layout(s)!]),
    );
    assertNoHoverJitter(before, afterHoverTasks);

    await app.hover("id:next-rtab-files");
    expect(app.viewStyle("id:next-rtab-tasks")?.backgroundColor).toBe(
      rgbaHex(pal.selectedSoft),
    );
    expect(app.viewStyle("id:next-rtab-files")?.backgroundColor).toBe(
      rgbaHex(pal.selected),
    );
    const afterHoverFiles = Object.fromEntries(
      tracked.map((s) => [s, app.layout(s)!]),
    );
    assertNoHoverJitter(before, afterHoverFiles);
  }
});

test("Artifacts tab aligns to 12px rail and toggles dismissible active filter summary", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.waitFor("id:next-tab-artifacts");
  const sidebar = app.layout("id:next-right-sidebar")!;
  const filterBtn = app.layout("id:next-artifacts-filter-btn")!;
  const row1 = app.layout("id:next-artifact-row-art-1")!;

  expect(
    Math.abs(filterBtn.x + filterBtn.width - (sidebar.x + sidebar.width - 12)),
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(row1.x - (sidebar.x + 12))).toBeLessThanOrEqual(1);
  expect(Math.abs(row1.width - 268)).toBeLessThanOrEqual(1);

  // Open filter popover, enable task-linked-only filter, verify dot + summary bar + reset
  await app.press("id:next-artifacts-filter-btn");
  await app.waitFor("id:next-artifacts-task-only-toggle");
  await app.press("id:next-artifacts-task-only-toggle");
  await app.waitFor("id:next-artifacts-filter-dot");
  await app.waitFor("id:next-artifacts-active-filters");

  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("id:next-artifacts-task-only-toggle"));

  await app.press("id:next-artifacts-reset-btn");
  await app.waitFor("id:next-artifact-row-art-3");
});

test("Files tab aligns to 12px rail, expands tree, and opens code preview", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.press("id:next-rtab-files");
  await app.waitFor("id:next-tab-files");
  await app.waitFor("id:next-file-node-src");

  const sidebar = app.layout("id:next-right-sidebar")!;
  const collapseBtn = app.layout("id:next-files-collapse-all")!;
  expect(
    Math.abs(
      collapseBtn.x + collapseBtn.width - (sidebar.x + sidebar.width - 12),
    ),
  ).toBeLessThanOrEqual(1);

  // Expand directory and open file preview
  await app.press("id:next-file-node-src");
  await app.waitFor("id:next-file-node-src/next");

  await app.press("id:next-file-node-README.md");
  await app.waitFor("id:next-local-file-viewer");
  await app.waitFor("id:next-file-source-viewer");
  await app.press("label:预览");
  await app.waitFor("id:next-file-markdown-preview");
});

test("Artifacts and Files rows use calm selectedSoft hover without lift or layout jitter in Light and Dark", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  for (const scheme of ["light", "dark"] as const) {
    const pal = palette(scheme);
    const el = nextElevation(pal);
    await app.hover(
      scheme === "light" ? "id:fixture-theme-light" : "id:fixture-theme-dark",
    );
    await app.press(
      scheme === "light" ? "id:fixture-theme-light" : "id:fixture-theme-dark",
    );

    // Artifacts tab: resting transparent, calm selectedSoft hover, 12px rail, <0.5px jitter
    await app.press("id:next-rtab-artifacts");
    await app.waitFor("id:next-tab-artifacts");
    await app.waitFor("id:next-artifact-row-art-1");
    await app.waitFor("id:next-artifact-row-art-2");

    const sidebar = app.layout("id:next-right-sidebar")!;
    const art1Rest = app.layout("id:next-artifact-row-art-1")!;
    expect(Math.abs(art1Rest.x - (sidebar.x + 12))).toBeLessThanOrEqual(1);
    expect(Math.abs(art1Rest.width - 268)).toBeLessThanOrEqual(1);
    expect(
      app.viewStyle("id:next-artifact-row-art-1")?.backgroundColor ?? null,
    ).toBeNull();
    expect(
      app.viewStyle("id:next-artifact-row-art-1")?.backgroundColor,
    ).not.toBe(rgbaHex(el.card));

    const artTracked = [
      "id:next-artifact-row-art-1",
      "id:next-artifact-row-art-2",
    ];
    const artBefore = Object.fromEntries(
      artTracked.map((s) => [s, app.layout(s)!]),
    );
    await app.hover("id:next-artifact-row-art-1");
    const artHoverBg = app.viewStyle(
      "id:next-artifact-row-art-1",
    )?.backgroundColor;
    expect(artHoverBg).toBe(rgbaHex(pal.selectedSoft));
    expect(artHoverBg).not.toBe(rgbaHex(el.card));
    const artAfter = Object.fromEntries(
      artTracked.map((s) => [s, app.layout(s)!]),
    );
    assertNoHoverJitter(artBefore, artAfter);

    // Files tab parity: calm selectedSoft hover and <0.5px jitter
    await app.press("id:next-rtab-files");
    await app.waitFor("id:next-tab-files");
    await app.waitFor("id:next-file-node-README.md");
    await app.waitFor("id:next-file-node-package.json");

    const fileTracked = [
      "id:next-file-node-README.md",
      "id:next-file-node-package.json",
    ];
    const fileBefore = Object.fromEntries(
      fileTracked.map((s) => [s, app.layout(s)!]),
    );
    await app.hover("id:next-file-node-README.md");
    expect(app.viewStyle("id:next-file-node-README.md")?.backgroundColor).toBe(
      artHoverBg,
    );
    const fileAfter = Object.fromEntries(
      fileTracked.map((s) => [s, app.layout(s)!]),
    );
    assertNoHoverJitter(fileBefore, fileAfter);
  }
});
