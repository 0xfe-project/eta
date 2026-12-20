import type { LayoutTreeNode } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { resolveRightSidebarPushTravel } from "../src/next/pages/chat/right-sidebar";
import { createPushTransition } from "../src/shared/push-transition";

const fixture = "./fixtures/push-transition.tsx";

function hasNodeType(nodes: LayoutTreeNode[], type: string): boolean {
  for (const node of nodes) {
    if (node.type === type) return true;
    if (hasNodeType(node.children, type)) return true;
  }
  return false;
}

test("PushStack uses native NavStack on iOS and Android, preserving base state and syncing onDismiss/onChange", async () => {
  for (const platform of ["ios", "android"] as const) {
    const app = await open(fixture, {
      width: 390,
      height: 844,
      platform,
    });

    // Native NavStack mounts a `stack` + `screen` node in the layout tree.
    expect(hasNodeType(app.layoutTree(), "stack")).toBe(true);
    expect(app.shows("id:base-view")).toBe(true);
    expect(app.shows("id:detail-view")).toBe(false);
    expect(app.shows("text:base-mounts:1")).toBe(true);

    // Mutate local state inside base layer before pushing.
    await app.press("id:inc-base-counter");
    expect(app.shows("text:base-counter:1")).toBe(true);

    // Push Alpha -> detail screen is on top; onBack has not fired.
    await app.press("id:open-alpha");
    await app.waitFor("id:detail-view");
    expect(app.shows("text:Detail:Alpha")).toBe(true);
    expect(app.shows("text:on-back:0")).toBe(true);

    // User back (iOS swipe / Android native stack pop) fires onBack exactly once
    // and reveals the base screen with its mounted state preserved (no remount).
    await app.back();
    await app.waitFor("id:base-view");
    expect(app.shows("id:detail-view")).toBe(false);
    expect(app.shows("text:on-back:1")).toBe(true);
    expect(app.shows("text:base-counter:1")).toBe(true);
    expect(app.shows("text:base-mounts:1")).toBe(true);

    // App-driven pop (pressing Back button inside pushed view) does NOT double-fire onBack.
    await app.press("id:open-beta");
    await app.waitFor("id:detail-view");
    expect(app.shows("text:Detail:Beta")).toBe(true);

    await app.press("id:close-detail");
    await app.waitFor("id:base-view");
    expect(app.shows("id:detail-view")).toBe(false);
    expect(app.shows("text:on-back:1")).toBe(true);
    expect(app.shows("text:parent-back:0")).toBe(true);
  }
});

test("PushStack on Android coordinates native NavStack with BackHandler overlays and parent handlers", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
  });

  // At root, parent navigation handler is active so progress listener is attached.
  expect(app.shows("text:progress:true")).toBe(true);

  // Pushing native NavStack detaches JS progress listener so Android native Predictive Back previews the pop.
  await app.press("id:open-alpha");
  await app.waitFor("id:detail-view");
  expect(app.shows("text:progress:false")).toBe(true);

  // Opening an overlay above the pushed NavStack re-attaches progress listener and intercepts back first.
  await app.press("id:toggle-overlay");
  await app.waitFor("id:test-overlay");
  expect(app.shows("text:progress:true")).toBe(true);

  // Back #1: closes overlay without popping NavStack underneath.
  await app.back();
  await app.waitFor("id:test-overlay", { state: "gone" });
  expect(app.shows("id:detail-view")).toBe(true);
  expect(app.shows("text:on-back:0")).toBe(true);
  expect(app.shows("text:progress:false")).toBe(true);

  // Back #2: native NavStack pops detail -> onBack fires once, parent not reached.
  await app.back();
  await app.waitFor("id:base-view");
  expect(app.shows("text:on-back:1")).toBe(true);
  expect(app.shows("text:parent-back:0")).toBe(true);

  // Back #3: reaches parent navigation handler cleanly.
  await app.back();
  await app.waitFor("text:parent-back:1");
});

test("PushStack on Web keeps compositor createPushTransition without native NavStack", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "web",
    clock: {},
  });

  expect(hasNodeType(app.layoutTree(), "stack")).toBe(false);
  app.clock!.pause();
  expect(app.shows("id:base-view")).toBe(true);
  expect(app.shows("id:detail-view")).toBe(false);

  // Push Alpha: both layers coexist mid-flight, then base unmounts on settle.
  await app.press("id:open-alpha");
  await app.clock!.runFor(60);
  expect(app.shows("id:base-view")).toBe(true);
  expect(app.shows("id:detail-view")).toBe(true);
  expect(app.shows("text:Detail:Alpha")).toBe(true);

  await app.clock!.runFor(300);
  expect(app.shows("id:detail-view")).toBe(true);
  expect(app.shows("id:base-view")).toBe(false);

  // Pop Alpha: detail stays mounted with snapshot "Alpha" while sliding out.
  await app.press("id:close-detail");
  await app.clock!.runFor(50);
  expect(app.shows("id:base-view")).toBe(true);
  expect(app.shows("id:detail-view")).toBe(true);
  expect(app.shows("text:Detail:Alpha")).toBe(true);

  await app.clock!.runFor(250);
  expect(app.shows("id:base-view")).toBe(true);
  expect(app.shows("id:detail-view")).toBe(false);
});

test("Compositor PushStack is interruptible mid-flight on push->pop and pop->push", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    clock: {},
  });

  await app.press("id:use-compositor");
  app.clock!.pause();

  // Interrupt push mid-flight with Android back.
  await app.press("id:open-alpha");
  await app.clock!.runFor(80);
  expect(app.shows("id:detail-view")).toBe(true);

  await app.back();
  await app.clock!.runFor(300);
  expect(app.shows("id:detail-view")).toBe(false);
  expect(app.shows("id:base-view")).toBe(true);

  // Open Alpha, start popping, then interrupt mid-flight by opening Beta.
  await app.press("id:open-alpha");
  await app.clock!.runFor(300);
  expect(app.shows("text:Detail:Alpha")).toBe(true);

  await app.back();
  await app.clock!.runFor(60);
  expect(app.shows("id:base-view")).toBe(true);
  expect(app.shows("id:detail-view")).toBe(true);

  await app.press("id:open-beta");
  await app.clock!.runFor(300);
  expect(app.shows("id:detail-view")).toBe(true);
  expect(app.shows("text:Detail:Beta")).toBe(true);
  expect(app.shows("id:base-view")).toBe(false);
});

test("PushStack Android back disables immediately on pop so rapid double-back reaches parent", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    clock: {},
  });

  app.clock!.pause();
  await app.press("id:open-alpha");
  await app.clock!.runFor(300);
  expect(app.shows("text:parent-back:0")).toBe(true);

  // First back pops detail; second back reaches parent.
  await app.back();
  await app.clock!.runFor(40);
  await app.back();
  await app.clock!.runFor(300);

  expect(app.shows("id:detail-view")).toBe(false);
  expect(app.shows("text:parent-back:1")).toBe(true);
});

test("Compositor PushStack settles immediately without linger when reduceMotion is enabled", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    reducedMotion: true,
    clock: {},
  });

  await app.press("id:use-compositor");
  app.clock!.pause();
  await app.press("id:open-alpha");
  await app.clock!.runFor(10);
  expect(app.shows("id:detail-view")).toBe(true);
  expect(app.shows("id:base-view")).toBe(false);

  await app.back();
  await app.clock!.runFor(10);
  expect(app.shows("id:detail-view")).toBe(false);
  expect(app.shows("id:base-view")).toBe(true);
});

test("PushStack switches layers immediately without mid-flight coexistence when animated is false", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    clock: {},
  });

  await app.press("id:toggle-animated");
  app.clock!.pause();

  await app.press("id:open-alpha");
  await app.clock!.runFor(10);
  expect(app.shows("id:detail-view")).toBe(true);
  expect(app.shows("id:base-view")).toBe(false);

  await app.press("id:close-detail");
  await app.clock!.runFor(10);
  expect(app.shows("id:base-view")).toBe(true);
  expect(app.shows("id:detail-view")).toBe(false);
});

test("Compositor PushStack Predictive Back scrub mounts base underneath and cancel restores settled detail", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    clock: {},
  });

  await app.press("id:use-compositor");
  app.clock!.pause();
  await app.press("id:open-alpha");
  await app.clock!.runFor(300);
  expect(app.shows("id:detail-view")).toBe(true);
  expect(app.shows("id:base-view")).toBe(false);

  // Scrub open: both base and detail stay mounted during predictive-back preview.
  await app.press("id:scrub-start-left");
  await app.clock!.runFor(16);
  expect(app.shows("id:base-view")).toBe(true);
  expect(app.shows("id:detail-view")).toBe(true);

  // Cancel: animates smoothly back to settled open detail and unmounts base again.
  await app.press("id:scrub-cancel-left");
  await app.clock!.runFor(250);
  expect(app.shows("id:detail-view")).toBe(true);
  expect(app.shows("id:base-view")).toBe(false);
});

test("Compositor PushStack Predictive Back end->press continues leave() seamlessly from scrubbed position (left & right edge)", async () => {
  for (const edgeButton of ["id:scrub-end-left", "id:scrub-end-right"]) {
    const app = await open(fixture, {
      width: 390,
      height: 844,
      platform: "android",
      clock: {},
    });

    await app.press("id:use-compositor");
    app.clock!.pause();
    await app.press("id:open-alpha");
    await app.clock!.runFor(300);
    expect(app.shows("id:detail-view")).toBe(true);
    expect(app.shows("id:base-view")).toBe(false);

    // Phase "end" at progress=1 keeps base mounted at scrubbed offset (72% travel) before press.
    await app.press(edgeButton);
    expect(app.shows("id:base-view")).toBe(true);
    expect(app.shows("id:detail-view")).toBe(true);

    // Press immediately triggers leave() from 72% -> 100%, finishing in ~60ms (well under full 180ms pageOut).
    await app.back();
    await app.clock!.runFor(25);
    expect(app.shows("id:base-view")).toBe(true);
    expect(app.shows("id:detail-view")).toBe(true);

    await app.clock!.runFor(65);
    expect(app.shows("id:base-view")).toBe(true);
    expect(app.shows("id:detail-view")).toBe(false);
  }
});

test("Compositor PushStack Predictive Back respects reduceMotion by skipping scrub preview", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    reducedMotion: true,
    clock: {},
  });

  await app.press("id:use-compositor");
  app.clock!.pause();
  await app.press("id:open-alpha");
  await app.clock!.runFor(10);
  expect(app.shows("id:detail-view")).toBe(true);
  expect(app.shows("id:base-view")).toBe(false);

  await app.press("id:scrub-start-left");
  await app.clock!.runFor(16);
  expect(app.shows("id:base-view")).toBe(false);
  expect(app.shows("id:detail-view")).toBe(true);

  await app.back();
  await app.clock!.runFor(10);
  expect(app.shows("id:detail-view")).toBe(false);
  expect(app.shows("id:base-view")).toBe(true);
});

test("createPushTransition uses phone sheet width instead of desktop panel width when travel resolves via resolveRightSidebarPushTravel", () => {
  const travel = resolveRightSidebarPushTravel({
    measuredWidth: 0,
    sheet: true,
    viewportWidth: 412,
    panelWidth: 292,
  });
  expect(travel).toBe(412);
  const tx = createPushTransition({
    travel: () => travel,
    parallaxRatio: 0.14,
    scrimOpacity: 0.6,
  });
  tx.scrub(0.5);
  expect(tx.scrubbing()).toBe(true);
  expect(tx.animating()).toBe(true);
  tx.settle();
  expect(tx.animating()).toBe(false);
});
