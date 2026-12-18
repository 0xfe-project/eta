import type { TouchAction } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { followPosition, releaseDismisses } from "../src/next/ui/bottom-sheet";

const fixture = "./fixtures/next-bottom-sheet.tsx";
const sheetHeight = 726;

async function openSheet(
  options: { refuse?: boolean; reducedMotion?: boolean } = {},
) {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
    clock: {},
    reducedMotion: options.reducedMotion ?? false,
  });
  if (options.refuse) await app.press("label:Toggle refuse");
  await app.press("label:Open sheet");
  await app.clock!.runFor(400);
  return app;
}

function counter(app: Awaited<ReturnType<typeof open>>, key: string) {
  const line = app.texts().find((t) => t.startsWith("Closed:")) ?? "";
  const match = new RegExp(`\\b${key}:(\\d+)`).exec(line);
  return match ? Number(match[1]) : -1;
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
  await app.clock!.runFor(400);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(1);
});

test("a second close press does not cut the exit short", async () => {
  const app = await openSheet();
  app.clock!.pause();
  await app.press("label:Done");
  await app.clock!.runFor(50);
  await app.press("label:Close");
  await app.clock!.runFor(50);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  await app.clock!.runFor(400);
  expect(closedCount(app)).toBe(1);
});

test("a button inside the bottom sheet does not run its action once the sheet is exiting", async () => {
  const app = await openSheet();
  expect(app.shows("label:Act")).toBe(true);
  app.clock!.pause();
  await app.press("label:Done");
  await app.press("label:Act").catch(() => undefined);
  await app.clock!.runFor(400);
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
  await app.clock!.runFor(400);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(1);
});

test("unmounting the bottom sheet during its exit calls no onClose", async () => {
  const app = await openSheet();
  await app.press("label:Cancel and unmount");
  await app.clock!.runFor(400);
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
  await app.clock!.runFor(400);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(1);
});

test("Escape while the sheet is held low exits from where it is", async () => {
  const app = await openSheet();
  app.clock!.pause();
  await app.dragAndHold("id:next-bottom-sheet-handle", { y: 500 });
  await app.keyboard.press("escape");
  await app.clock!.runFor(180);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
});

test("closing right after opening exits from near the bottom edge", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
    clock: {},
  });
  app.clock!.pause();
  await app.press("label:Open sheet");
  await app.clock!.runFor(17);
  await app.keyboard.press("escape");
  await app.clock!.runFor(180);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
});

test("a sheet grabbed while it springs back is judged by where it is now", async () => {
  const app = await openSheet();
  app.clock!.pause();
  await slowDrag(app, 170);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  await slowDrag(app, 80);
  await app.clock!.runFor(600);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(1);
});

test("a sheet released short springs back to rest", async () => {
  const app = await openSheet();
  app.clock!.pause();
  await slowDrag(app, 170);
  await app.clock!.runFor(1500);
  await slowDrag(app, 80);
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
  await app.clock!.runFor(400);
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
  await app.clock!.runFor(400);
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
  await app.clock!.runFor(400);
  expect(app.shows("id:next-bottom-sheet")).toBe(true);
  expect(closedCount(app)).toBe(0);
});

test("a quick flick dismisses the bottom sheet even when the drag is short", async () => {
  const app = await openSheet();
  await dragHandle(app, [{ dy: 20 }, { dy: 40 }, { dy: 60 }]);
  await app.clock!.runFor(400);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(1);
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
