import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/mobile-audit.tsx";

test("NextBottomSheet respects top/bottom safe areas and exposes a >= 32px drag handle", async () => {
  const safeArea = { top: 59, bottom: 34 };
  const app = await open(fixture, {
    width: 390,
    height: 844,
    safeArea,
    locale: "en-US",
    platform: "ios",
    clock: {},
  });

  await app.press("label:Open Next sheet");
  await app.clock!.runFor(400);

  const panel = app.layout("id:next-bottom-sheet-panel")!;
  const handle = app.layout("id:next-bottom-sheet-handle")!;
  const cta = app.layout("id:next-sheet-cta")!;

  expect(panel).toBeDefined();
  expect(handle).toBeDefined();
  expect(cta).toBeDefined();

  // Sheet stays below the top notch/status bar
  expect(panel.y).toBeGreaterThanOrEqual(safeArea.top);
  // Generous drag handle height (>= 32px + hitSlop)
  expect(handle.height).toBeGreaterThanOrEqual(32);
  // Bottom CTA stays above the home indicator
  expect(cta.y + cta.height).toBeLessThanOrEqual(844 - safeArea.bottom);
});

test("NextModal respects top and bottom safe areas on a 390x844 phone", async () => {
  const safeArea = { top: 59, bottom: 34 };
  const app = await open(fixture, {
    width: 390,
    height: 844,
    safeArea,
    locale: "en-US",
    platform: "ios",
    clock: {},
  });

  await app.press("label:Open Next modal");
  await app.clock!.runFor(400);

  const modal = app.layout("id:next-audit-modal")!;
  expect(modal).toBeDefined();
  expect(modal.y).toBeGreaterThanOrEqual(safeArea.top);
  expect(modal.y + modal.height).toBeLessThanOrEqual(844 - safeArea.bottom);
});

test("Legacy Modal sheet supports 1:1 drag-to-dismiss on grabber handle", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
    clock: {},
  });

  await app.press("label:Open Legacy sheet");
  await app.clock!.runFor(400);
  expect(app.shows("id:modal-sheet-handle")).toBe(true);

  // Short drag snaps back without closing
  await app.drag("id:modal-sheet-handle", { y: 40 });
  await app.clock!.runFor(400);
  expect(app.shows("id:modal-sheet-handle")).toBe(true);
  expect(app.texts().some((t) => t.includes("LegacyClosed:0"))).toBe(true);

  // Long downward drag dismisses and invokes onClose once
  await app.drag("id:modal-sheet-handle", { y: 350 });
  await app.clock!.runFor(500);
  expect(app.shows("id:modal-sheet-handle")).toBe(false);
  expect(app.texts().some((t) => t.includes("LegacyClosed:1"))).toBe(true);
});

test("Legacy Lightbox supports horizontal drag paging and vertical swipe-down-to-dismiss", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
    clock: {},
  });

  await app.press("label:Open Lightbox");
  await app.waitFor("id:picture-stage");
  expect(app.texts().some((t) => t.includes("Lightbox:0"))).toBe(true);

  // Drag left to advance to second photo
  await app.drag("id:picture-stage", { x: -120 });
  await app.clock!.runFor(200);
  expect(app.texts().some((t) => t.includes("Lightbox:1"))).toBe(true);

  // Drag down to dismiss lightbox
  await app.drag("id:picture-stage", { y: 350 });
  await app.clock!.runFor(300);
  expect(app.shows("id:picture-stage")).toBe(false);
  expect(app.texts().some((t) => t.includes("Lightbox:closed"))).toBe(true);
});
