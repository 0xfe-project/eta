import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-modal-responsive.tsx";

test("Modal clamps oversized panelStyle height/width inside safeArea on tablet portrait (768x1024) with tighter tablet padding", async () => {
  const safeArea = { top: 44, bottom: 34, left: 12, right: 12 };
  const app = await open(fixture, {
    width: 768,
    height: 1024,
    safeArea,
    locale: "en-US",
  });

  await app.press("id:open-oversized-modal");
  await app.waitFor("id:next-oversized-modal");

  const box = app.layout("id:next-oversized-modal")!;
  expect(box).toBeDefined();
  // Tablet (< 1024px) outer padding is space[16] = 16px on each side beyond safeArea
  expect(box.y).toBe(safeArea.top + 16);
  expect(box.y + box.height).toBe(1024 - safeArea.bottom - 16);
  expect(box.x).toBe(safeArea.left + 16);
  expect(box.x + box.width).toBe(768 - safeArea.right - 16);
});

test("Modal clamps oversized panelStyle inside safeArea on tablet landscape (1024x768) with desktop padding", async () => {
  const safeArea = { top: 24, bottom: 20, left: 0, right: 0 };
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    safeArea,
    locale: "en-US",
  });

  await app.press("id:open-oversized-modal");
  await app.waitFor("id:next-oversized-modal");

  const box = app.layout("id:next-oversized-modal")!;
  expect(box).toBeDefined();
  // Desktop (>= 1024px) outer padding is space[24] = 24px on each side beyond safeArea
  expect(box.y).toBe(safeArea.top + 24);
  expect(box.y + box.height).toBe(768 - safeArea.bottom - 24);
  expect(box.x).toBe(24);
  expect(box.x + box.width).toBe(1024 - 24);
});

test("ArtifactPreviewModal renders dedicated full-screen phone page with overflow menu and BackHandler dismissal", async () => {
  const safeArea = { top: 59, bottom: 34, left: 0, right: 0 };
  const app = await open(fixture, {
    platform: "android",
    width: 390,
    height: 844,
    safeArea,
    locale: "en-US",
  });

  await app.press("id:open-artifact-modal");
  await app.waitFor("id:next-artifact-preview-modal");
  await app.waitFor("id:next-artifact-phone-header");
  await app.waitFor("id:next-artifact-preview-frame");

  // Full-screen edge-to-edge phone page (not desktop toolbar)
  expect(app.shows("id:next-artifact-preview-toolbar")).toBe(false);
  const page = app.layout("id:next-artifact-preview-modal")!;
  const header = app.layout("id:next-artifact-phone-header")!;
  const frame = app.layout("id:next-artifact-preview-frame")!;
  expect(page.x).toBe(0);
  expect(page.y).toBe(0);
  expect(page.width).toBe(390);
  expect(page.height).toBe(844);
  expect(header.y).toBeGreaterThanOrEqual(safeArea.top);
  expect(frame.y + frame.height).toBeLessThanOrEqual(844 - safeArea.bottom);

  // Version selector is in the phone header; actions live in the overflow menu
  expect(app.shows("id:next-artifact-version-select")).toBe(true);
  expect(app.shows("id:next-artifact-phone-menu-btn")).toBe(true);
  await app.press("id:next-artifact-phone-menu-btn");
  await app.waitFor("id:next-artifact-phone-menu");
  expect(app.shows("id:next-artifact-share-btn")).toBe(false);
  expect(app.shows("id:next-artifact-export-pdf-btn")).toBe(true);
  expect(app.shows("id:next-artifact-open-browser-btn")).toBe(true);
  expect(app.shows("id:next-artifact-download-btn")).toBe(true);

  // First Back closes the overflow menu; second Back closes the phone page
  await app.back();
  await app.waitUntil(() => !app.shows("id:next-artifact-phone-menu"));
  expect(app.shows("id:next-artifact-preview-modal")).toBe(true);

  await app.back();
  await app.waitUntil(() => !app.shows("id:next-artifact-preview-modal"));
});

test("ArtifactPreviewModal renders centered Modal on tablet respecting safeArea without double margins", async () => {
  const safeArea = { top: 24, bottom: 20, left: 0, right: 0 };
  const app = await open(fixture, {
    platform: "android",
    width: 820,
    height: 1180,
    safeArea,
    locale: "en-US",
  });

  await app.press("id:open-artifact-modal");
  await app.waitFor("id:next-artifact-preview-modal");
  await app.waitFor("id:next-artifact-preview-toolbar");

  expect(app.shows("id:next-artifact-phone-header")).toBe(false);
  const box = app.layout("id:next-artifact-preview-modal")!;
  expect(box.x).toBe(16);
  expect(box.width).toBe(820 - 32);
  expect(box.y).toBe(safeArea.top + 16);
  expect(box.y + box.height).toBe(1180 - safeArea.bottom - 16);
  expect(app.shows("id:next-artifact-share-btn")).toBe(false);
  await app.press("id:next-artifact-version-select");
  await app.waitFor("id:next-artifact-version-list");
  await app.press("label:Version 1");
  await app.waitFor("label:Unshare");
  expect(app.shows("id:next-artifact-share-banner")).toBe(false);
  expect(app.shows("id:next-artifact-copy-share-btn")).toBe(false);

  await app.back();
  await app.waitUntil(() => !app.shows("id:next-artifact-preview-modal"));
});

test("NextProcessModal and MemberInspectModal render full-screen phone pages with safeArea and BackHandler dismissal", async () => {
  const safeArea = { top: 59, bottom: 34, left: 0, right: 0 };
  const app = await open(fixture, {
    platform: "android",
    width: 390,
    height: 844,
    safeArea,
    locale: "en-US",
  });

  // 1. NextProcessModal on phone
  await app.press("id:open-process-modal");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("id:next-process-phone-header");

  const procPage = app.layout("id:next-process-modal")!;
  const procHeader = app.layout("id:next-process-phone-header")!;
  expect(procPage.x).toBe(0);
  expect(procPage.y).toBe(0);
  expect(procPage.width).toBe(390);
  expect(procPage.height).toBe(844);
  expect(procHeader.y).toBeGreaterThanOrEqual(safeArea.top);
  expect(app.shows("id:next-process-steps")).toBe(true);

  await app.back();
  await app.waitUntil(() => !app.shows("id:next-process-modal"));

  // 2. MemberInspectModal on phone
  await app.press("id:open-inspect-modal");
  await app.waitFor("id:next-member-inspect-modal");
  await app.waitFor("id:next-inspect-phone-header");

  const inspectPage = app.layout("id:next-member-inspect-modal")!;
  const inspectHeader = app.layout("id:next-inspect-phone-header")!;
  expect(inspectPage.x).toBe(0);
  expect(inspectPage.y).toBe(0);
  expect(inspectPage.width).toBe(390);
  expect(inspectPage.height).toBe(844);
  expect(inspectHeader.y).toBeGreaterThanOrEqual(safeArea.top);
  expect(app.shows("id:next-inspect-tabs")).toBe(true);

  await app.back();
  await app.waitUntil(() => !app.shows("id:next-member-inspect-modal"));
});

test("NextProcessModal renders centered Modal on tablet respecting safeArea without double margins", async () => {
  const safeArea = { top: 24, bottom: 20, left: 0, right: 0 };
  const app = await open(fixture, {
    platform: "android",
    width: 768,
    height: 1024,
    safeArea,
    locale: "en-US",
  });

  await app.press("id:open-process-modal");
  await app.waitFor("id:next-process-modal");
  expect(app.shows("id:next-process-phone-header")).toBe(false);

  const box = app.layout("id:next-process-modal")!;
  expect(box.x).toBe(16);
  expect(box.width).toBe(768 - 32);
  expect(box.y).toBe(safeArea.top + 16);
  expect(box.y + box.height).toBe(1024 - safeArea.bottom - 16);

  await app.back();
  await app.waitUntil(() => !app.shows("id:next-process-modal"));
});
