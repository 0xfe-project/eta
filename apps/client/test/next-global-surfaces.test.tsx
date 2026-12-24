import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-global-surfaces.tsx";
const TOLERANCE_PX = 0.5;

function assertZeroShift(
  before: ViewLayout | null,
  after: ViewLayout | null,
  label: string,
) {
  if (!before || !after) throw new Error(`missing layout for ${label}`);
  expect(Math.abs(after.x - before.x)).toBeLessThan(TOLERANCE_PX);
  expect(Math.abs(after.y - before.y)).toBeLessThan(TOLERANCE_PX);
  expect(Math.abs(after.width - before.width)).toBeLessThan(TOLERANCE_PX);
  expect(Math.abs(after.height - before.height)).toBeLessThan(TOLERANCE_PX);
}

function counterValue(app: Awaited<ReturnType<typeof open>>, key: string) {
  const line = app.texts().find((t) => t.startsWith("UI:")) ?? "";
  const match = new RegExp(`\\b${key}:(\\d+)`).exec(line);
  return match ? Number(match[1]) : -1;
}

test("NextNotificationHost renders Toast, Progress (determinate/indeterminate/retry/copy-path), and HostErrorAlert visibly and clickably above open and nested Next Modals", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
    clock: {},
  });

  // 1. Open Outer Next Modal and trigger Toast + Progress + Host Error above it
  await app.press("label:Open Outer Modal");
  await app.waitFor("id:test-outer-modal");
  await app.clock!.runFor(300);

  await app.press("label:Modal Toast");
  await app.press("label:Modal Progress");
  await app.press("label:Modal Host Error");
  await app.clock!.runFor(350);

  expect(app.shows("id:next-notification-host")).toBe(true);
  expect(app.shows("id:toast")).toBe(true);
  expect(app.shows("id:progress-notification-export-job")).toBe(true);
  expect(app.shows("id:host-error-banner")).toBe(true);

  // Zero-jitter check on Toast, Undo button, and Host Error Details button
  const toastBefore = app.layout("id:toast");
  const undoBefore = app.layout("id:toast >> label:Undo");
  await app.hover("id:toast >> label:Undo");
  assertZeroShift(toastBefore, app.layout("id:toast"), "toast hover");
  assertZeroShift(
    undoBefore,
    app.layout("id:toast >> label:Undo"),
    "undo hover",
  );

  // Verify clickable above outer Modal without closing it
  await app.press("id:host-error-banner >> label:Details");
  expect(app.texts()).toContain("ECONNREFUSED 127.0.0.1:4312");
  await app.press("id:host-error-banner >> label:Hide details");
  await app.press("id:host-error-banner >> label:Dismiss error");
  expect(app.shows("id:host-error-banner")).toBe(false);
  expect(counterValue(app, "OuterClosed")).toBe(0);

  await app.press("id:toast >> label:Undo");
  expect(app.shows("id:toast")).toBe(false);
  expect(counterValue(app, "Undo")).toBe(1);
  expect(counterValue(app, "OuterClosed")).toBe(0);

  await app.press("id:progress-notification-export-job >> label:Cancel");
  expect(app.shows("id:progress-notification-export-job")).toBe(false);
  expect(counterValue(app, "Cancel")).toBe(1);
  expect(counterValue(app, "OuterClosed")).toBe(0);

  // 2. Open Nested Next Modal inside Outer Modal and verify notifications stay clickable above both
  await app.press("label:Open Nested Modal");
  await app.waitFor("id:test-nested-modal");
  await app.clock!.runFor(300);

  await app.press("label:Nested Toast");
  await app.press("label:Nested Progress");
  await app.press("label:Nested Host Error");
  await app.clock!.runFor(350);

  await app.press("id:host-error-banner >> label:Dismiss error");
  await app.press("id:toast >> label:Undo");
  await app.press("id:progress-notification-export-job >> label:Cancel");
  expect(counterValue(app, "NestedClosed")).toBe(0);
  expect(counterValue(app, "OuterClosed")).toBe(0);

  // Close nested modal, then outer modal
  await app.press("label:Close >> nth=1");
  await app.clock!.runFor(250);
  expect(counterValue(app, "NestedClosed")).toBe(1);
  await app.press("label:Close");
  await app.clock!.runFor(250);
  expect(counterValue(app, "OuterClosed")).toBe(1);

  // 3. Progress card: determinate advance, complete with Copy path & onOpen, indeterminate 10s slow hint, and error + Retry
  await app.press("label:Start Determinate");
  await app.clock!.runFor(350);
  expect(app.shows("id:progress-notification-export-job")).toBe(true);
  await app.press("label:Advance Determinate");
  await app.clock!.runFor(1100);
  expect(app.texts().some((t) => t.includes("75%"))).toBe(true);

  await app.press("label:Complete With Path");
  expect(app.texts()).toContain("/tmp/eta-export.zip");
  expect(
    app.shows("id:progress-notification-export-job >> label:Copy path"),
  ).toBe(true);
  await app.press("id:progress-notification-export-job >> label:Copy path");
  await app.clock!.runFor(50);
  expect(app.shows("id:toast")).toBe(true);
  await app.press("id:progress-notification-export-job");
  expect(counterValue(app, "Open")).toBe(1);

  await app.press("label:Start Indeterminate");
  await app.clock!.runFor(10_500);
  expect(app.texts()).toContain("Taking longer than usual…");
  await app.press("label:Fail Indeterminate");
  expect(app.texts()).toContain("Sync failed");
  await app.press("id:progress-notification-sync-job >> label:Retry");
  expect(counterValue(app, "Retry")).toBe(1);
});

test("NextClientUpdateNotice, NextDesktopCompatibilityNotice, and Next Settings UpdatesSection render live progress & percentages without Legacy fallback", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
    clock: {},
  });

  // Mounted even when showsWorkspace is false (pre-workspace), with no Legacy client-update-notice
  expect(counterValue(app, "Workspace")).toBe(0);
  await app.press("label:Offer Client Update");
  await app.waitFor("id:next-client-update-notice");
  expect(app.shows("id:client-update-notice")).toBe(false);
  expect(app.texts()).toContain("Eta 1.4.0 is available.");

  const actionBtnBefore = app.layout("id:next-client-update-action-btn");
  await app.hover("id:next-client-update-action-btn");
  assertZeroShift(
    actionBtnBefore,
    app.layout("id:next-client-update-action-btn"),
    "client update action hover",
  );

  // Live toggle uiVersion -> Legacy ClientUpdateNotice, then back -> NextClientUpdateNotice
  await app.press("label:Toggle UI Version");
  await app.waitFor("id:client-update-notice");
  expect(app.shows("id:next-client-update-notice")).toBe(false);
  await app.press("label:Toggle UI Version");
  await app.waitFor("id:next-client-update-notice");
  expect(app.shows("id:client-update-notice")).toBe(false);

  // Indeterminate download progress bar
  await app.press("label:Client Download Indeterminate");
  await app.waitFor("id:next-client-update-progress");
  expect(app.shows("id:next-client-update-progress >> role:progressbar")).toBe(
    true,
  );

  // Determinate 62% progress bar & percentage readout
  await app.press("label:Client Download 62%");
  await app.waitFor("text:62%");
  expect(app.texts()).toContain("Downloading 62%");

  // NextDesktopCompatibilityNotice (including live toggle)
  await app.press("label:Toggle Compatibility");
  await app.waitFor("id:next-desktop-compatibility-notice");
  await app.press("label:Toggle UI Version");
  await app.waitFor("id:legacy-compatibility-notice");
  await app.press("label:Toggle UI Version");
  await app.waitFor("id:next-desktop-compatibility-notice");
  await app.press("id:next-desktop-compatibility-dismiss-btn");
  await app.waitFor("id:next-desktop-compatibility-notice", { state: "gone" });

  // Settings UpdatesSection live check / host upgrade / client download progress
  await app.press("label:Toggle Settings Updates");
  await app.waitFor("id:next-settings-updates");

  await app.press("label:Client Checking");
  await app.waitFor("id:next-updates-header >> text:Checking…");

  await app.press("label:Offer Client Update");
  await app.press("label:Client Download 62%");
  await app.waitFor("id:next-updates-client-progress");
  expect(app.shows("id:next-updates-client-progress-bar")).toBe(true);
  expect(app.texts()).toContain("62%");

  await app.press("label:Host Download 50%");
  await app.waitFor("id:next-updates-host-progress");
  expect(app.shows("id:next-updates-host-progress-bar")).toBe(true);
  expect(app.texts()).toContain("50%");

  // Ready -> confirm Modal -> Restart -> scheduled clear dismisses full-window overlay
  await app.press("label:Schedule Client Clear");
  await app.press("label:Client Ready");
  await app.press("id:next-client-update-action-btn");
  await app.waitFor("id:next-client-update-confirm-modal");
  await app.press("id:next-client-update-restart-btn");
  expect(counterValue(app, "RestartCalls")).toBe(1);
  await app.waitFor("id:next-app-updating");
  expect(app.shows("text:Updating the desktop app to 1.4.0")).toBe(true);
  await app.clock!.runFor(600);
  await app.waitFor("id:next-app-updating", { state: "gone" });
});

test("NextWorkspaceSkeleton header pills stay within canvas on narrow viewports", async () => {
  for (const width of [360, 390, 480, 600, 640, 1280]) {
    const app = await open(fixture, {
      width,
      height: 800,
      locale: "en-US",
      platform: "macos",
      clock: {},
    });
    await app.press("label:Skeleton Main");
    await app.waitFor("id:next-workspace-skeleton");
    const canvas = app.layout("id:next-workspace-skeleton-canvas")!;
    const canvasRight = canvas.x + canvas.width;
    for (const part of ["title", "chip", "action"]) {
      const pill = app.layout(`id:next-workspace-skeleton-${part}`)!;
      expect(pill.x + pill.width).toBeLessThanOrEqual(canvasRight);
    }
    if (width === 1280) {
      expect(app.layout("id:next-workspace-skeleton-title")!.width).toBe(140);
      expect(app.layout("id:next-workspace-skeleton-chip")!.width).toBe(96);
      expect(app.layout("id:next-workspace-skeleton-action")!.width).toBe(64);
    }
  }
});

test("NextHostRestartScreen, NextLocalFileViewer, NextLightbox, NextWorkspaceSkeleton, and live uiVersion toggle", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
    clock: {},
  });

  // 1. Host upgrade background card -> full-window NextHostRestartScreen -> live toggle -> done -> rolled-back -> broken
  await app.press("label:Host Download 50%");
  await app.clock!.runFor(350);
  expect(app.shows("id:progress-notification-host-update")).toBe(true);

  await app.press("label:Schedule Host Upgrade Sequence");
  await app.press("label:Host Stopping");
  await app.waitFor("id:next-host-updating");
  expect(app.shows("id:progress-notification-host-update")).toBe(false);
  expect(app.shows("id:next-update-screen-steps")).toBe(true);

  // Scheduled t+1000ms: live toggle uiVersion -> Legacy HostRestartScreen renders
  await app.clock!.runFor(1000);
  await app.waitFor("id:host-updating");
  expect(app.shows("id:next-host-updating")).toBe(false);

  // Scheduled t+2000ms: live toggle uiVersion back -> NextHostRestartScreen renders
  await app.clock!.runFor(1000);
  await app.waitFor("id:next-host-updating");
  expect(app.shows("id:host-updating")).toBe(false);

  // 5-min slow warning state
  await app.clock!.runFor(5 * 60_000);
  await app.waitFor("id:next-update-slow");
  await app.press("id:next-update-slow >> label:Change host");
  expect(counterValue(app, "Connect")).toBe(1);

  // Scheduled t+6m (at 360_000ms; currently at 302_000ms): advance into the 1200ms "Reconnecting…" window, then finish
  await app.clock!.runFor(58_200);
  expect(app.shows("text:Reconnecting…")).toBe(true);
  await app.clock!.runFor(1300);
  expect(app.shows("id:next-host-updating")).toBe(false);
  expect(app.shows("id:toast")).toBe(true);
  expect(app.texts()).toContain("Updated to 0.9.1");

  // Rolled-back state
  await app.press("label:Host Rolled Back");
  await app.waitFor("id:next-host-updating");
  expect(app.texts()).toContain("The update to 0.9.2 didn't hold");
  await app.press("label:Back to Eta");
  await app.waitFor("id:next-host-updating", { state: "gone" });

  // Broken state
  await app.press("label:Host Broken");
  await app.waitFor("id:next-host-updating");
  expect(app.texts()).toContain("The Host needs a hand");
  await app.press("label:Reconnect");
  expect(counterValue(app, "HostRetry")).toBe(1);
  await app.waitFor("id:next-host-updating", { state: "gone" });

  // 2. NextLocalFileViewer: line-highlighted source view, markdown source/preview, directory navigation
  await app.press("label:Open File Viewer");
  await app.waitFor("id:next-local-file-viewer");
  await app.waitFor("id:file-line-mark");
  expect(app.texts().some((t) => t.includes("targetLine"))).toBe(true);
  await app.press("label:Close");
  await app.clock!.runFor(250);
  expect(app.shows("id:next-local-file-viewer")).toBe(false);

  await app.press("label:Open Markdown Viewer");
  await app.waitFor("id:next-local-file-viewer");
  await app.waitFor("id:next-file-source-viewer");
  await app.press("label:Preview");
  await app.waitFor("id:next-file-markdown-preview");
  await app.press("label:Close");
  await app.clock!.runFor(250);

  await app.press("label:Open Directory Viewer");
  await app.waitFor("id:next-local-file-viewer");
  await app.waitFor("label:app.ts");
  await app.press("label:app.ts");
  await app.waitFor("id:next-file-source-viewer");
  await app.press("label:Close");
  await app.clock!.runFor(250);

  // 3. NextLightbox: stage, zoom toggle, Next/Prev, Close
  await app.press("label:Open Lightbox Gallery");
  await app.waitFor("id:next-lightbox");
  await app.waitFor("id:picture-stage");
  expect(app.texts()).toContain("1 / 2 · first-shot.png · 4.0 KB");
  await app.press("id:next-lightbox-zoom-btn");
  expect(app.texts()).toContain("100%");
  await app.press("label:Next");
  expect(app.texts()).toContain("2 / 2 · second-shot.png · 8.0 KB");
  await app.press("label:Close");
  await app.waitFor("id:next-lightbox", { state: "gone" });

  // 4. NextWorkspaceSkeleton + live toggle to Legacy WorkspaceSkeleton
  await app.press("label:Skeleton Main");
  await app.waitFor("id:next-workspace-skeleton");
  await app.press("label:Toggle UI Version");
  await app.waitFor("id:next-workspace-skeleton", { state: "gone" });
  await app.press("label:Toggle UI Version");
  await app.waitFor("id:next-workspace-skeleton");
  await app.press("label:Skeleton Backdrop");
  expect(app.shows("id:next-workspace-skeleton")).toBe(false);
  await app.press("label:Skeleton Hide");
});

test("a pressed Next toast plays its exit and leaves once the exit ends", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
    clock: {},
  });
  await app.press("label:Show Toast");
  await app.clock!.runFor(300);
  expect(app.shows("id:toast")).toBe(true);
  app.clock!.pause();
  await app.press("id:toast");
  await app.clock!.runFor(100);
  expect(app.shows("id:toast")).toBe(true);
  await app.clock!.runFor(300);
  expect(app.shows("id:toast")).toBe(false);
});

test("pressing a Next toast action twice runs the action once", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
    clock: {},
  });
  await app.press("label:Show Toast");
  await app.clock!.runFor(300);
  app.clock!.pause();
  await app.press("id:toast >> label:Undo");
  await app.press("id:toast >> label:Undo");
  await app.clock!.runFor(400);
  expect(counterValue(app, "Undo")).toBe(1);
  expect(app.shows("id:toast")).toBe(false);
});

test("a Next toast plays its exit when its duration passes", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
    clock: {},
  });
  app.clock!.pause();
  await app.press("label:Show Toast");
  await app.clock!.runFor(6050);
  expect(app.shows("id:toast")).toBe(true);
  await app.clock!.runFor(300);
  expect(app.shows("id:toast")).toBe(false);
});
