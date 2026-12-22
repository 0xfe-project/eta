import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { control } from "../src/shared/tokens";

const fixture = "./fixtures/next-chat.tsx";
const SHIFT_TOLERANCE_PX = 0.5;

type RectMap = Record<string, ViewLayout>;

function captureLayouts(
  app: Awaited<ReturnType<typeof open>>,
  selectors: readonly string[],
): RectMap {
  const out: RectMap = {};
  for (const selector of selectors) {
    const box = app.layout(selector);
    if (!box) throw new Error(`missing layout for ${selector}`);
    out[selector] = box;
  }
  return out;
}

function assertZeroLayoutShift(
  before: RectMap,
  after: RectMap,
  stepLabel: string,
): void {
  const shifts: string[] = [];
  for (const selector of Object.keys(before)) {
    const prev = before[selector]!;
    const next = after[selector]!;
    if (
      Math.abs(next.x - prev.x) >= SHIFT_TOLERANCE_PX ||
      Math.abs(next.y - prev.y) >= SHIFT_TOLERANCE_PX ||
      Math.abs(next.width - prev.width) >= SHIFT_TOLERANCE_PX ||
      Math.abs(next.height - prev.height) >= SHIFT_TOLERANCE_PX
    ) {
      shifts.push(
        `${stepLabel} ${selector}: (${prev.x},${prev.y},${prev.width}x${prev.height}) -> (${next.x},${next.y},${next.width}x${next.height})`,
      );
    }
  }
  expect(shifts).toEqual([]);
}

test("NextChatPage renders header, message stream, attachments, recipient bar, and all 5 right-sidebar tabs", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
    platform: "macos",
  });

  // 1. Chat header shows title + shortened project path chip (no machine chip)
  expect(app.texts()).toContain("~/Developer/eta");
  expect(app.texts()).not.toContain("mac-studio");

  // 2. Message stream shows user & agent messages, process strip, artifact & draft tiles
  expect(app.texts()).toContain("Swiss Redesign Prototype");
  expect(app.texts()).toContain("Polish dark mode shadows");
  await app.press("id:next-process-strip >> nth=0");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("text:read_file");
  const processBox = app.layout("id:next-process-modal")!;
  expect(processBox.width).toBe(960);
  expect(processBox.height).toBe(700);
  await app.press("label:Close");
  await app.waitFor("id:next-process-modal", { state: "gone" });

  // 3. Recipient selector bar works (Everyone chip present via parity addition, never default)
  expect(app.accessibility("id:next-recipient-everyone")?.selected).toBe(false);
  await app.press("id:next-recipient-neon");
  await app.press("id:next-recipient-neon");

  // 4. Members tab shows 2-column member grid (generation rate, steps, context), Inspect, Action Menu, Invite
  expect(app.texts()).toContain("64 tok/s");
  expect(app.texts()).toContain("ctx —");
  expect(app.texts()).toContain("1/2 ▸");
  expect(app.count("id:next-member-stop-neon")).toBe(1);
  await app.press("id:next-member-inspect-neon");
  await app.waitFor("id:next-member-inspect-modal");
  const inspectBox = app.layout("id:next-member-inspect-modal")!;
  expect(inspectBox.width).toBe(960);
  expect(inspectBox.height).toBe(700);
  await app.press("label:Close");
  await app.waitFor("id:next-member-inspect-modal", { state: "gone" });
  await app.press("id:next-member-menu-neon");
  await app.waitFor("id:next-member-popover-neon");
  expect(app.texts()).toContain("停止");
  await app.press("id:next-member-menu-neon");
  await app.press("id:next-invite-member-btn");
  await app.waitFor("id:next-invite-agents-modal");
  await app.press("id:next-invite-candidate-fable");
  await app.press("label:Close");
  await app.waitFor("id:next-invite-agents-modal", { state: "gone" });

  // 5. Tasks tab + Docked Detail
  await app.press("id:next-rtab-tasks");
  await app.waitFor("id:next-task-row-task-817");
  await app.press("id:next-task-row-task-817");
  await app.waitFor("id:next-docked-task-detail");
  expect(app.texts()).toContain("Neon");
  expect(app.texts()).toContain("Started implementing Chat page.");
  await app.waitFor("id:next-docked-goal");
  expect(app.texts()).toContain(
    "Build desktop chat column and 5 right-sidebar tabs.",
  );
  await app.press("id:next-docked-task-back");
  await app.waitFor("id:next-task-row-task-817");

  // 6. Artifacts tab + Advanced Filter Popover
  await app.press("id:next-rtab-artifacts");
  await app.waitFor("id:next-artifact-row-art-1");
  const artRowBox = app.layout("id:next-artifact-row-art-1")!;
  const artTitleBox = app.layout(
    "id:next-artifact-row-art-1 >> text:Swiss Redesign Prototype",
  )!;
  const artVerBox = app.layout("id:next-artifact-version-art-1")!;
  const artMetaBox = app.layout("id:next-artifact-meta-art-1")!;
  const artTaskBox = app.layout("id:next-artifact-task-art-1")!;
  const centerY = (box: ViewLayout) => box.y + box.height / 2;
  // Title line: icon (to the left of title), title, and compact version pill sit on the same horizontal row
  expect(artTitleBox.x).toBeGreaterThan(artRowBox.x + 20);
  expect(Math.abs(centerY(artVerBox) - centerY(artTitleBox))).toBeLessThan(2);
  expect(artTitleBox.x).toBeLessThan(artVerBox.x);
  expect(artVerBox.width).toBeLessThan(60);
  expect(artVerBox.width).toBeLessThan(artRowBox.width / 2);
  // Metadata line: publisher/time and task link sit horizontally on the same row
  expect(Math.abs(centerY(artMetaBox) - centerY(artTaskBox))).toBeLessThan(2);
  expect(artTaskBox.x).toBeGreaterThan(artMetaBox.x + 24);
  expect(artMetaBox.y).toBeGreaterThan(artTitleBox.y);
  await app.press("id:next-artifacts-filter-btn");
  await app.waitFor("id:next-artifacts-filter-popover");
  await app.press("id:next-artifacts-task-only-toggle");
  await app.press("id:next-artifacts-filter-btn");
  await app.waitFor("id:next-artifacts-active-filters");
  expect(app.texts()).toContain("Swiss Redesign Prototype");
  expect(app.texts()).not.toContain("Architecture Notes");
  await app.press("id:next-artifacts-reset-btn");
  await app.waitFor("id:next-artifact-row-art-2");
  await app.press("id:next-artifact-row-art-1");
  await app.waitFor("id:next-artifact-preview-modal");
  await app.waitFor("id:next-artifact-preview-frame");
  const previewBox = app.layout("id:next-artifact-preview-modal")!;
  expect(previewBox.width).toBe(1232);
  expect(previewBox.height).toBe(752);
  const toolbarBox = app.layout("id:next-artifact-preview-toolbar")!;
  expect(toolbarBox.height).toBe(44);
  const frameBox = app.layout("id:next-artifact-preview-frame")!;
  expect(frameBox.x).toBe(previewBox.x);
  expect(frameBox.width).toBe(previewBox.width);
  expect(frameBox.y + frameBox.height).toBe(previewBox.y + previewBox.height);
  expect(frameBox.height).toBeGreaterThan(680);
  await app.press("label:Close");
  await app.waitFor("id:next-artifact-preview-modal", { state: "gone" });

  // 7. Files tab IDE tree + Unified NextFilePreviewModal
  await app.press("id:next-rtab-files");
  await app.waitFor("id:next-file-node-apps");
  await app.press("id:next-file-node-apps");
  await app.waitFor("id:next-file-node-apps/chat-page.tsx");
  await app.press("id:next-file-node-apps/chat-page.tsx");
  await app.waitFor("id:next-local-file-viewer");
  await app.waitFor("id:next-file-source-viewer");
  expect(app.texts()).toContain("export function NextChatPage() {");
  await app.press("label:Close");
  await app.waitFor("id:next-local-file-viewer", { state: "gone" });

  // 8. Terminal tab
  await app.press("id:next-rtab-terminal");
  await app.waitFor("id:next-tab-terminal");
});

test("NextChatPage message Copy & Retry bottom bars reveal on hover and focus with zero layout shift", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
    platform: "macos",
  });

  await app.waitFor("id:next-user-bubble-m1");
  await app.waitFor("id:next-agent-msg-m2");
  await app.waitFor("id:next-agent-msg-m2 >> id:next-att-tray");

  // Resting state: no always-visible "复制" / "重试" text; bottom bars start at opacity 0.
  expect(app.texts()).not.toContain("复制");
  expect(app.texts()).not.toContain("重试");
  expect(app.viewStyle("id:next-user-actions-m1")?.opacity).toBe(0);
  expect(app.viewStyle("id:next-copy-btn-m1")?.effectiveOpacity).toBe(0);
  expect(app.viewStyle("id:next-agent-actions-m2")?.opacity).toBe(0);
  expect(app.viewStyle("id:next-copy-btn-m2")?.effectiveOpacity).toBe(0);
  expect(app.viewStyle("id:next-retry-btn-m2")?.effectiveOpacity).toBe(0);

  // User Copy button sits below the bubble and right-aligned.
  const userBubble = app.layout("id:next-user-bubble-m1")!;
  const userCopy = app.layout("id:next-copy-btn-m1")!;
  expect(userCopy.width).toBe(control.sm);
  expect(userCopy.height).toBe(control.sm);
  expect(userCopy.y).toBeGreaterThanOrEqual(userBubble.y + userBubble.height);
  expect(
    Math.abs(userCopy.x + userCopy.width - (userBubble.x + userBubble.width)),
  ).toBeLessThanOrEqual(1);

  // Agent Copy & Retry sit below the attachment tray, left-aligned with the agent header.
  const agentHeader = app.layout(
    "id:next-agent-msg-m2 >> id:next-agent-msg-header",
  )!;
  const tray = app.layout("id:next-agent-msg-m2 >> id:next-att-tray")!;
  const agentCopy = app.layout("id:next-copy-btn-m2")!;
  const agentRetry = app.layout("id:next-retry-btn-m2")!;
  expect(agentCopy.width).toBe(control.sm);
  expect(agentCopy.height).toBe(control.sm);
  expect(agentRetry.width).toBe(control.sm);
  expect(agentRetry.height).toBe(control.sm);
  expect(agentCopy.y).toBeGreaterThanOrEqual(tray.y + tray.height);
  expect(agentRetry.y).toBe(agentCopy.y);
  expect(agentRetry.x).toBeGreaterThan(agentCopy.x);
  expect(Math.abs(agentCopy.x - agentHeader.x)).toBeLessThanOrEqual(1);

  const tracked = [
    "id:next-user-bubble-m1",
    "id:next-user-actions-m1",
    "id:next-copy-btn-m1",
    "id:next-agent-msg-m2",
    "id:next-agent-msg-m2 >> id:next-att-tray",
    "id:next-agent-actions-m2",
    "id:next-copy-btn-m2",
    "id:next-retry-btn-m2",
  ] as const;
  const restLayouts = captureLayouts(app, tracked);

  // Hover user bubble -> reveals Copy bar with zero shift; hover Copy -> tooltip.
  await app.hover("id:next-user-bubble-m1");
  expect(app.viewStyle("id:next-user-actions-m1")?.opacity).toBe(1);
  expect(app.viewStyle("id:next-copy-btn-m1")?.effectiveOpacity).toBe(1);
  assertZeroLayoutShift(restLayouts, captureLayouts(app, tracked), "hover-m1");
  await app.hover("id:next-copy-btn-m1");
  await app.waitFor("text:复制");
  assertZeroLayoutShift(
    restLayouts,
    captureLayouts(app, tracked),
    "hover-copy-m1",
  );

  // Hover agent reply -> user bar hides, agent bar reveals with zero shift; hover Retry -> tooltip.
  await app.hover("id:next-agent-msg-m2");
  expect(app.viewStyle("id:next-user-actions-m1")?.opacity).toBe(0);
  expect(app.viewStyle("id:next-agent-actions-m2")?.opacity).toBe(1);
  expect(app.viewStyle("id:next-copy-btn-m2")?.effectiveOpacity).toBe(1);
  expect(app.viewStyle("id:next-retry-btn-m2")?.effectiveOpacity).toBe(1);
  assertZeroLayoutShift(restLayouts, captureLayouts(app, tracked), "hover-m2");
  await app.hover("id:next-retry-btn-m2");
  await app.waitFor("text:重试");
  assertZeroLayoutShift(
    restLayouts,
    captureLayouts(app, tracked),
    "hover-retry-m2",
  );

  // Keyboard focus-reveal: park pointer away from messages, then Tab until a bottom action button takes focus.
  await app.hover("id:next-chat-header");
  expect(app.viewStyle("id:next-user-actions-m1")?.opacity).toBe(0);
  expect(app.viewStyle("id:next-agent-actions-m2")?.opacity).toBe(0);
  let focusedTarget: "m1" | "m2" | undefined;
  for (let i = 0; i < 40; i++) {
    await app.keyboard.press("tab");
    if (app.viewStyle("id:next-user-actions-m1")?.opacity === 1) {
      focusedTarget = "m1";
      break;
    }
    if (app.viewStyle("id:next-agent-actions-m2")?.opacity === 1) {
      focusedTarget = "m2";
      break;
    }
  }
  expect(focusedTarget).toBeDefined();
  const focusedLayouts = captureLayouts(app, tracked);
  // Tabbing may scroll a partially clipped message into view, but sizes and relative vertical spacing must not shift.
  for (const selector of tracked) {
    expect(
      Math.abs(focusedLayouts[selector]!.width - restLayouts[selector]!.width),
    ).toBeLessThan(SHIFT_TOLERANCE_PX);
    expect(
      Math.abs(
        focusedLayouts[selector]!.height - restLayouts[selector]!.height,
      ),
    ).toBeLessThan(SHIFT_TOLERANCE_PX);
    expect(
      Math.abs(focusedLayouts[selector]!.x - restLayouts[selector]!.x),
    ).toBeLessThan(SHIFT_TOLERANCE_PX);
  }
  const restSpan =
    restLayouts["id:next-agent-actions-m2"]!.y -
    restLayouts["id:next-user-bubble-m1"]!.y;
  const focusedSpan =
    focusedLayouts["id:next-agent-actions-m2"]!.y -
    focusedLayouts["id:next-user-bubble-m1"]!.y;
  expect(Math.abs(focusedSpan - restSpan)).toBeLessThan(SHIFT_TOLERANCE_PX);

  // Also verify zero absolute shift when focus leaves the action bar back to rest.
  for (let i = 0; i < 10; i++) {
    if (
      app.viewStyle("id:next-user-actions-m1")?.opacity === 0 &&
      app.viewStyle("id:next-agent-actions-m2")?.opacity === 0
    ) {
      break;
    }
    await app.keyboard.press("tab");
  }
  expect(app.viewStyle("id:next-user-actions-m1")?.opacity).toBe(0);
  expect(app.viewStyle("id:next-agent-actions-m2")?.opacity).toBe(0);
  assertZeroLayoutShift(
    focusedLayouts,
    captureLayouts(app, tracked),
    "blur-after-focus-within",
  );
});

test("Android phone right-sidebar sheet handles Back cleanly and pops DockedTaskDetail at phone width without detent shrink", async () => {
  const app = await open(fixture, {
    width: 412,
    height: 892,
    locale: "en-US",
    platform: "android",
    clock: {},
  });

  // 1. Open conversation and phone right-sidebar bottom sheet
  await app.waitFor("id:next-phone-conv-conv-eta");
  await app.press("id:next-phone-conv-conv-eta");
  await app.waitFor("id:next-chat-rail-toggle");
  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-right-sidebar-sheet");
  await app.clock!.runFor(450);

  expect(app.layout("id:next-right-sidebar")?.width).toBe(412);

  // 2. Switch to Tasks tab and open DockedTaskDetail (promotes detent to large)
  await app.press("id:next-rtab-tasks");
  await app.waitFor("id:next-task-row-task-817");
  await app.waitFor("id:next-right-sheet-new-task-btn");
  await app.press("id:next-task-row-task-817");
  await app.waitFor("id:next-docked-task-detail");
  await app.clock!.runFor(450);

  const detailPanel = app.layout("id:next-bottom-sheet-panel")!;
  expect(detailPanel.width).toBe(412);

  // 3. Open nested actions popover -> first Back closes popover only
  await app.press("id:next-docked-actions-btn");
  await app.waitFor("id:next-docked-actions-menu");
  await app.back();
  await app.clock!.runFor(250);
  expect(app.shows("id:next-docked-actions-menu")).toBe(false);
  expect(app.shows("id:next-docked-task-detail")).toBe(true);
  expect(app.shows("id:next-right-sidebar-sheet")).toBe(true);

  // 4. Back in DockedTaskDetail pops horizontally at full sheet width without vertical shift or footer flash
  app.clock!.pause();
  await app.back();
  await app.clock!.runFor(60);
  expect(app.shows("id:next-right-sidebar-sheet")).toBe(true);
  expect(app.shows("id:next-docked-task-detail")).toBe(true);
  expect(app.shows("id:next-task-row-task-817")).toBe(true);
  expect(app.layout("id:next-bottom-sheet-panel")!.y).toBe(detailPanel.y);
  expect(app.layout("id:next-bottom-sheet-panel")!.height).toBe(
    detailPanel.height,
  );
  expect(app.shows("id:next-right-sheet-new-task-btn")).toBe(false);

  // 5. After pop settles, Tasks list and + New Task footer appear without top-edge shift
  await app.clock!.runFor(250);
  expect(app.shows("id:next-docked-task-detail")).toBe(false);
  expect(app.shows("id:next-task-row-task-817")).toBe(true);
  expect(app.shows("id:next-right-sheet-new-task-btn")).toBe(true);
  expect(app.layout("id:next-bottom-sheet-panel")!.y).toBe(detailPanel.y);

  // 6. Back at Tasks root closes the bottom sheet while keeping chat open
  app.clock!.resume();
  await app.back();
  await app.clock!.runFor(450);
  expect(app.shows("id:next-right-sidebar-sheet")).toBe(false);
  expect(app.shows("id:next-chat-page")).toBe(true);

  // 7. Re-open on Members tab -> Back at root closes the sheet cleanly
  await app.press("id:next-chat-rail-toggle");
  await app.waitFor("id:next-right-sidebar-sheet");
  await app.press("id:next-rtab-members");
  await app.clock!.runFor(450);
  await app.back();
  await app.clock!.runFor(450);
  expect(app.shows("id:next-right-sidebar-sheet")).toBe(false);
  expect(app.shows("id:next-chat-page")).toBe(true);

  // 8. Back on chat page pops back to phone chat list
  await app.back();
  await app.waitFor("id:next-phone-chat-list");
});
