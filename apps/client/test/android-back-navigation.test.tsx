import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/android-back-navigation.tsx";

function openAndroid(opts?: {
  width?: number;
  height?: number;
  onExit?: () => void;
}) {
  return open(fixture, {
    platform: "android",
    width: opts?.width ?? 390,
    height: opts?.height ?? 844,
    modules: {
      "nsh/mobile": {
        "BackHandler.exitApp": () => {
          opts?.onExit?.();
        },
      },
    },
  });
}

test("NextModal pops nested NextPopover and NextSelect before closing the modal on Android back", async () => {
  let exits = 0;
  const app = await openAndroid({ onExit: () => exits++ });

  await app.press("id:open-next-modal");
  await app.waitFor("id:test-next-modal");

  await app.press("id:nested-popover-trigger");
  await app.waitFor("id:nested-popover-body");

  await app.back();
  await app.waitUntil(() => !app.shows("id:nested-popover-body"));
  expect(app.shows("id:test-next-modal")).toBe(true);

  await app.press("id:nested-select-trigger");
  await app.waitFor("id:nested-select-popup");

  await app.back();
  await app.waitUntil(() => !app.shows("id:nested-select-popup"));
  expect(app.shows("id:test-next-modal")).toBe(true);

  await app.back();
  await app.waitUntil(() => !app.shows("id:test-next-modal"));
  expect(exits).toBe(0);
});

test("busy NextModal blocks Android back until dismissible becomes true", async () => {
  let exits = 0;
  const app = await openAndroid({ onExit: () => exits++ });

  await app.press("id:open-next-modal-busy");
  await app.waitFor("id:test-next-modal");

  await app.back();
  expect(app.shows("id:test-next-modal")).toBe(true);
  expect(exits).toBe(0);

  await app.press("id:toggle-modal-busy");
  await app.back();
  await app.waitUntil(() => !app.shows("id:test-next-modal"));
  expect(exits).toBe(0);
});

test("NextBottomSheet steps back via onEscape, blocks when busy, handles nested Popover, and closes on back", async () => {
  const app = await openAndroid();

  await app.press("id:open-next-sheet");
  await app.waitFor("id:test-next-sheet");
  expect(app.shows("text:sheet-step:2")).toBe(true);

  // Open nested popover -> first back closes popover only
  await app.press("id:sheet-popover-trigger");
  await app.waitFor("id:sheet-popover-body");
  await app.back();
  await app.waitUntil(() => !app.shows("id:sheet-popover-body"));
  expect(app.shows("id:test-next-sheet")).toBe(true);
  expect(app.shows("text:sheet-step:2")).toBe(true);

  // Closed nested popover/select siblings must not break onEscape step-back
  await app.back();
  await app.waitFor("text:sheet-step:1");
  expect(app.shows("id:test-next-sheet")).toBe(true);

  await app.press("id:sheet-lock");
  await app.back();
  expect(app.shows("id:test-next-sheet")).toBe(true);

  await app.press("id:sheet-unlock");
  await app.back();
  await app.waitUntil(() => !app.shows("id:test-next-sheet"));
});

test("NextFullscreenOverlay blocks Android back when non-dismissible and closes when dismissible", async () => {
  let exits = 0;
  const app = await openAndroid({ onExit: () => exits++ });

  await app.press("id:open-fs-locked");
  await app.waitFor("id:test-fs-overlay");

  await app.back();
  expect(app.shows("id:test-fs-overlay")).toBe(true);
  expect(exits).toBe(0);

  await app.press("id:fs-allow-dismiss");
  await app.back();
  await app.waitUntil(() => !app.shows("id:test-fs-overlay"));
  expect(exits).toBe(0);
});

test("phone back chain walks right sheet task -> sheet -> sidebar -> chat -> tasks -> more -> settings -> exitApp", async () => {
  let exits = 0;
  const app = await openAndroid({ onExit: () => exits++ });

  await app.press("id:start-chain");
  await app.waitFor("id:chain-right-sheet");

  // overlay sheet step-back: docked task first, then sheet
  await app.back();
  await app.waitFor("text:event:closed-sheet-docked-task");
  expect(app.shows("id:chain-right-sheet")).toBe(true);

  await app.back();
  await app.waitUntil(() => !app.shows("id:chain-right-sheet"));
  expect(app.shows("text:event:closed-right-sheet")).toBe(true);

  // drawer before navigation: narrow sidebar collapses before leaving chat
  await app.back();
  await app.waitFor("text:event:closed-narrow-sidebar");

  // navigation: phone chat -> chat list
  await app.back();
  await app.waitFor("text:event:chat-to-list");
  expect(exits).toBe(0);

  // tasks detail -> more -> chat
  await app.press("id:chain-go-tasks");
  await app.waitFor(
    "text:page:tasks|chat:false|task:true|sec:false|sb:false|rs:false|rt:",
  );

  await app.back();
  await app.waitFor("text:event:closed-task-detail");

  await app.back();
  await app.waitFor("text:event:tasks-to-more");

  await app.back();
  await app.waitFor("text:event:more-to-chat");

  // settings section -> chat -> exitApp
  await app.press("id:chain-go-settings");
  await app.waitFor(
    "text:page:settings|chat:false|task:false|sec:true|sb:false|rs:false|rt:",
  );

  await app.back();
  await app.waitFor("text:event:closed-settings-section");

  await app.back();
  await app.waitFor("text:event:settings-to-chat");
  expect(exits).toBe(0);

  await app.back();
  await app.waitFor("text:exits:1");
  expect(exits).toBe(1);
});

test("Legacy modalFocus Modal on Android tablet pops nested Popover and closes on Android back", async () => {
  let exits = 0;
  const app = await openAndroid({
    width: 900,
    height: 700,
    onExit: () => exits++,
  });

  await app.press("id:open-legacy-focus-modal");
  await app.waitFor("id:legacy-focus-body");

  await app.press("id:legacy-popover-trigger");
  await app.waitFor("id:legacy-popover-body");

  await app.back();
  await app.waitUntil(() => !app.shows("id:legacy-popover-body"));
  expect(app.shows("id:legacy-focus-body")).toBe(true);

  await app.back();
  await app.waitUntil(() => !app.shows("id:legacy-focus-body"));
  expect(exits).toBe(0);
});

test("Legacy MenuFrame phone sheet dismisses on Android back", async () => {
  let exits = 0;
  const app = await openAndroid({ onExit: () => exits++ });

  await app.press("id:open-legacy-menu");
  await app.waitFor("text:Menu Option A");

  await app.back();
  await app.waitUntil(() => !app.shows("text:Menu Option A"));
  expect(exits).toBe(0);
});

test("Legacy Onboard-style Modal steps back, blocks while working, and closes cleanly", async () => {
  let exits = 0;
  const app = await openAndroid({ onExit: () => exits++ });

  await app.press("id:open-onboard");
  await app.waitFor("text:onboard-step:2");

  await app.press("id:onboard-busy");
  await app.back();
  expect(app.shows("text:onboard-step:2")).toBe(true);

  await app.press("id:onboard-idle");
  await app.back();
  await app.waitFor("text:onboard-step:1");

  await app.back();
  await app.waitUntil(() => !app.shows("id:onboard-step"));
  expect(exits).toBe(0);
});

test("native progress listener detaches at root and attaches reactively while overlays/drawers are active", async () => {
  let exits = 0;
  const app = await openAndroid({ onExit: () => exits++ });

  // At root with only exitAppOnBack registered, no native progress listener is attached.
  expect(app.shows("text:progressAttached:false")).toBe(true);

  // Opening a modal attaches the native progress listener; closing detaches it back to false.
  await app.press("id:open-next-modal");
  await app.waitFor("id:test-next-modal");
  expect(app.shows("text:progressAttached:true")).toBe(true);

  await app.back();
  await app.waitUntil(() => !app.shows("id:test-next-modal"));
  expect(app.shows("text:progressAttached:false")).toBe(true);

  // Opening a bottom sheet attaches; closing detaches.
  await app.press("id:open-next-sheet");
  await app.waitFor("id:test-next-sheet");
  expect(app.shows("text:progressAttached:true")).toBe(true);

  // Step back inside sheet keeps listener attached; second back closes sheet and releases.
  await app.back();
  await app.waitFor("text:sheet-step:1");
  expect(app.shows("text:progressAttached:true")).toBe(true);

  await app.back();
  await app.waitUntil(() => !app.shows("id:test-next-sheet"));
  expect(app.shows("text:progressAttached:false")).toBe(true);

  // Root back still calls exitApp.
  await app.back();
  await app.waitFor("text:exits:1");
  expect(exits).toBe(1);
});

test("Predictive Back scrub, cancel, and end->press work cleanly on NextBottomSheet, NextModal, NextFullscreenOverlay, and drawer", async () => {
  let exits = 0;
  const app = await openAndroid({ onExit: () => exits++ });

  // 1. NextBottomSheet: scrub + cancel stays open; scrub + end -> back steps back then closes.
  await app.press("id:open-next-sheet");
  await app.waitFor("id:test-next-sheet");
  await app.press("id:sheet-pb-cancel");
  await app.wait(200);
  expect(app.shows("id:test-next-sheet")).toBe(true);

  await app.press("id:sheet-pb-end");
  await app.back();
  await app.waitFor("text:sheet-step:1");
  expect(app.shows("id:test-next-sheet")).toBe(true);

  await app.press("id:sheet-pb-end");
  await app.back();
  await app.waitUntil(() => !app.shows("id:test-next-sheet"));

  // 2. NextModal: scrub + cancel keeps modal open; scrub + end -> back closes cleanly.
  await app.press("id:open-next-modal");
  await app.waitFor("id:test-next-modal");
  await app.press("id:modal-pb-cancel");
  await app.wait(200);
  expect(app.shows("id:test-next-modal")).toBe(true);

  await app.press("id:modal-pb-end");
  await app.back();
  await app.waitUntil(() => !app.shows("id:test-next-modal"));

  // 3. NextFullscreenOverlay: locked ignores scrub & back; dismissible recovers on cancel and closes on end->back.
  await app.press("id:open-fs-locked");
  await app.waitFor("id:test-fs-overlay");
  await app.press("id:fs-pb-end");
  await app.back();
  expect(app.shows("id:test-fs-overlay")).toBe(true);

  await app.press("id:fs-allow-dismiss");
  await app.press("id:fs-pb-cancel");
  await app.wait(200);
  expect(app.shows("id:test-fs-overlay")).toBe(true);

  await app.press("id:fs-pb-end");
  await app.back();
  await app.waitUntil(() => !app.shows("id:test-fs-overlay"));

  // 4. Narrow drawer receives predictive back progress and closes on end->back.
  await app.press("id:open-drawer-only");
  await app.waitFor("text:progressAttached:true");
  await app.press("id:pb-scrub-hold");
  await app.waitFor("text:drawerProg:2|move:0.7");
  await app.back();
  await app.waitFor("text:event:closed-narrow-sidebar");
  expect(app.shows("text:progressAttached:false")).toBe(true);
  expect(exits).toBe(0);
});
