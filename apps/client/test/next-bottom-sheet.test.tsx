import type { TouchAction } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { followPosition, releaseDismisses } from "../src/next/ui/bottom-sheet";

const fixture = "./fixtures/next-bottom-sheet.tsx";
const sheetHeight = 726;

async function openSheet(
  options: {
    refuse?: boolean;
    reducedMotion?: boolean;
    platform?: "ios" | "android" | "web" | "macos";
    width?: number;
    height?: number;
    detents?: boolean;
  } = {},
) {
  const app = await open(fixture, {
    width: options.width ?? 390,
    height: options.height ?? 844,
    locale: "en-US",
    platform: options.platform ?? "ios",
    clock: {},
    reducedMotion: options.reducedMotion ?? false,
  });
  if (options.refuse) await app.press("label:Toggle refuse");
  await app.press(
    options.detents ? "label:Open detent sheet" : "label:Open sheet",
  );
  await app.clock!.runFor(450);
  return app;
}

function statusLine(app: Awaited<ReturnType<typeof open>>) {
  return app.texts().find((t) => t.startsWith("Closed:")) ?? "";
}

function counter(app: Awaited<ReturnType<typeof open>>, key: string) {
  const match = new RegExp(`\\b${key}:(\\d+)`).exec(statusLine(app));
  return match ? Number(match[1]) : -1;
}

function activeDetent(app: Awaited<ReturnType<typeof open>>) {
  const match = /\bDetent:(\S+)/.exec(statusLine(app));
  return match ? match[1] : "";
}

function closedCount(app: Awaited<ReturnType<typeof open>>) {
  return counter(app, "Closed");
}

function actionCount(app: Awaited<ReturnType<typeof open>>) {
  return counter(app, "Actions");
}

async function dragHandle(
  app: Awaited<ReturnType<typeof open>>,
  steps: { dy: number; pauseMs?: number }[],
) {
  const handle = app.layout("id:next-bottom-sheet-handle")!;
  const x = handle.width / 2;
  const middle = handle.height / 2;
  const actions: TouchAction[] = [
    { type: "down", target: "id:next-bottom-sheet-handle" },
  ];
  for (const step of steps) {
    actions.push({ type: "move", position: { x, y: middle + step.dy } });
    if (step.pauseMs) actions.push({ type: "pause", duration: step.pauseMs });
  }
  actions.push({ type: "up" });
  await app.touch([{ id: 1, actions }]);
}

async function slowDrag(
  app: Awaited<ReturnType<typeof open>>,
  distance: number,
) {
  const steps: { dy: number; pauseMs: number }[] = [];
  for (let dy = 10; dy <= distance; dy += 10) steps.push({ dy, pauseMs: 100 });
  await dragHandle(app, steps);
}

test("bottom sheet stays on screen while its exit plays, then calls onClose once", async () => {
  const app = await openSheet();
  app.clock!.pause();
  await app.press("label:Cancel");
  await app.clock!.runFor(100);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  expect(closedCount(app)).toBe(0);
  await app.clock!.runFor(450);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(1);
});

test("a second close press does not cut the exit short", async () => {
  const app = await openSheet();
  app.clock!.pause();
  await app.press("label:Done");
  await app.clock!.runFor(50);
  await app.press("label:Cancel").catch(() => undefined);
  await app.clock!.runFor(50);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  await app.clock!.runFor(450);
  expect(closedCount(app)).toBe(1);
});

test("a button inside the bottom sheet does not run its action once the sheet is exiting", async () => {
  const app = await openSheet();
  expect(app.shows("label:Act")).toBe(true);
  app.clock!.pause();
  await app.press("label:Done");
  await app.press("label:Act").catch(() => undefined);
  await app.clock!.runFor(450);
  expect(actionCount(app)).toBe(0);
  expect(closedCount(app)).toBe(1);
});

test("refused close keeps the bottom sheet open when a button asks for it", async () => {
  const app = await openSheet({ refuse: true });
  await app.press("label:Cancel");
  await app.clock!.runFor(600);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  expect(closedCount(app)).toBe(0);
});

test("refused close keeps the bottom sheet open when a drag past the threshold asks for it", async () => {
  const app = await openSheet({ refuse: true });
  await app.drag("id:next-bottom-sheet-handle", { y: 500 });
  await app.clock!.runFor(600);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  expect(closedCount(app)).toBe(0);
});

test("a drag past the threshold plays the exit and calls onClose once", async () => {
  const app = await openSheet();
  app.clock!.pause();
  await app.dragAndHold("id:next-bottom-sheet-handle", { y: 500 });
  await app.drop();
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  expect(closedCount(app)).toBe(0);
  await app.clock!.runFor(450);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(1);
});

test("unmounting the bottom sheet during its exit calls no onClose", async () => {
  const app = await openSheet();
  await app.press("label:Cancel and unmount");
  await app.clock!.runFor(450);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(0);
});

test("Escape during a held drag keeps the exit running when the finger lifts", async () => {
  const app = await openSheet();
  app.clock!.pause();
  await app.dragAndHold("id:next-bottom-sheet-handle", { y: 80 });
  await app.keyboard.press("escape");
  await app.clock!.runFor(100);
  expect(closedCount(app)).toBe(0);
  await app.drop();
  await app.clock!.runFor(50);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  expect(closedCount(app)).toBe(0);
  await app.clock!.runFor(450);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(1);
});

test("a sheet released short springs back to rest", async () => {
  const app = await openSheet();
  app.clock!.pause();
  await slowDrag(app, 120);
  await app.clock!.runFor(600);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  expect(closedCount(app)).toBe(0);
});

test("a short drag made slowly and released leaves the bottom sheet open", async () => {
  const app = await openSheet();
  await dragHandle(app, [
    { dy: 5, pauseMs: 500 },
    { dy: 10, pauseMs: 500 },
  ]);
  await app.clock!.runFor(450);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  expect(closedCount(app)).toBe(0);
});

test("a fast drag that stops before release leaves the bottom sheet open", async () => {
  const app = await openSheet();
  await dragHandle(app, [
    { dy: 20 },
    { dy: 40 },
    { dy: 60 },
    { dy: 80 },
    { dy: 100, pauseMs: 1000 },
  ]);
  await app.clock!.runFor(450);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  expect(closedCount(app)).toBe(0);
});

test("a tap on the handle while a refused drag springs back leaves the bottom sheet open", async () => {
  const app = await openSheet({ refuse: true });
  app.clock!.pause();
  await app.dragAndHold("id:next-bottom-sheet-handle", { y: 500 });
  await app.drop();
  await app.press("label:Allow close");
  await dragHandle(app, []);
  await app.clock!.runFor(450);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  expect(closedCount(app)).toBe(0);
});

test("with reduced motion the bottom sheet disappears at once and still closes on drag", async () => {
  const app = await openSheet({ reducedMotion: true });
  app.clock!.pause();
  await app.press("label:Cancel");
  await app.clock!.runFor(16);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(1);

  await app.press("label:Open sheet");
  await app.clock!.runFor(16);
  await app.drag("id:next-bottom-sheet-handle", { y: 500 });
  await app.clock!.runFor(16);
  expect(closedCount(app)).toBe(2);
});

test("multi-detent sheet opens at defaultDetent, expands via grabber press, and keeps docked footer visible", async () => {
  const app = await openSheet({ detents: true });
  expect(app.shows("id:next-detent-sheet")).toBe(true);
  expect(activeDetent(app)).toBe("medium");
  expect(app.shows("id:next-detent-footer")).toBe(true);

  // Tapping the native grabber cycles from medium -> large
  await app.press("id:next-bottom-sheet-handle");
  await app.clock!.runFor(500);
  expect(activeDetent(app)).toBe("large");
  expect(app.shows("id:next-detent-footer")).toBe(true);

  const largeFooter = app.layout("id:next-detent-footer")!;
  expect(largeFooter.y + largeFooter.height).toBeLessThanOrEqual(844);

  // Docked footer CTA runs its action and closes the sheet cleanly
  await app.press("id:next-detent-footer-cta");
  await app.clock!.runFor(500);
  expect(actionCount(app)).toBe(1);
  expect(closedCount(app)).toBe(1);
  expect(app.shows("id:next-detent-sheet")).toBe(false);
});

test("multi-detent sheet auto-expands to largest detent while software keyboard is open and keeps input/footer usable", async () => {
  const app = await openSheet({ detents: true, platform: "ios" });
  expect(activeDetent(app)).toBe("medium");

  // Open software keyboard while at medium detent; native Sheet rests at largest detent
  await app.setKeyboardHeight(320);
  await app.clock!.runFor(500);
  expect(app.shows("id:next-detent-sheet")).toBe(true);
  expect(app.shows("id:next-detent-input")).toBe(true);
  expect(app.shows("id:next-detent-footer")).toBe(true);

  // Typing into the input and dismissing the keyboard keeps the sheet healthy and interactive
  await app.type("id:next-detent-input", "alpha");
  await app.setKeyboardHeight(0);
  await app.clock!.runFor(500);
  expect(app.shows("id:next-detent-sheet")).toBe(true);
  expect(activeDetent(app)).toBe("medium");

  // Pressing grabber after keyboard closes still advances from the restored medium detent -> large
  await app.press("id:next-bottom-sheet-handle");
  await app.clock!.runFor(500);
  expect(activeDetent(app)).toBe("large");
});

test("multi-detent sheet works cleanly on web and desktop fallback with Escape dismissal", async () => {
  for (const plat of ["web", "macos"] as const) {
    const app = await openSheet({
      detents: true,
      platform: plat,
      width: 520,
      height: 800,
    });
    expect(app.shows("id:next-detent-sheet")).toBe(true);
    expect(app.shows("id:next-detent-footer")).toBe(true);
    await app.keyboard.press("escape");
    await app.clock!.runFor(500);
    expect(app.shows("id:next-detent-sheet")).toBe(false);
    expect(closedCount(app)).toBe(1);
    app.dispose();
  }
});

test("a release is judged by its speed in points per second over 180 ms", () => {
  expect(releaseDismisses(150, 300, sheetHeight)).toBe(false);
});

test("projection counts a release's speed over 180 ms", () => {
  expect(releaseDismisses(150, 600, sheetHeight)).toBe(true);
});

test("a fast enough release dismisses the bottom sheet even when short", () => {
  expect(releaseDismisses(40, 900, sheetHeight)).toBe(true);
});

test("the rubber band holds a drag above the resting place without compressing it twice", () => {
  const pulled = followPosition(0, -100);
  expect(pulled).toBeLessThan(0);
  expect(pulled).toBeGreaterThan(-100);
  expect(Math.round(followPosition(pulled, 0) * 1e6)).toBe(
    Math.round(pulled * 1e6),
  );
});
