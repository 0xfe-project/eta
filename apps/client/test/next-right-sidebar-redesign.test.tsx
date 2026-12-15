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

test("Top 5-Tab SegControl aligns to 12px rail and fits ZH/EN labels within 268px", async () => {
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
  expect(tablist.height).toBe(30);
  expect(Math.abs(tablist.x - (sidebar.x + 12))).toBeLessThanOrEqual(1);
  expect(Math.abs(tablist.width - 268)).toBeLessThanOrEqual(1);

  const tabIds = [
    "next-rtab-members",
    "next-rtab-tasks",
    "next-rtab-artifacts",
    "next-rtab-files",
    "next-rtab-terminal",
  ];

  // ZH labels fit inside the 268px segmented track
  for (const id of tabIds) {
    const t = app.layout(`id:${id}`)!;
    expect(t).toBeDefined();
    expect(t.width).toBeGreaterThan(20);
    expect(t.x).toBeGreaterThanOrEqual(tablist.x);
    expect(t.x + t.width).toBeLessThanOrEqual(tablist.x + tablist.width + 1);
  }

  // Switch to EN and verify all 5 English labels fit inside 268px without clipping
  await app.press("id:fixture-lang-en");
  await app.waitFor("id:next-rtab-artifacts");
  for (const id of tabIds) {
    const t = app.layout(`id:${id}`)!;
    expect(t).toBeDefined();
    expect(t.width).toBeGreaterThan(20);
    expect(t.x).toBeGreaterThanOrEqual(tablist.x);
    expect(t.x + t.width).toBeLessThanOrEqual(tablist.x + tablist.width + 1);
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
