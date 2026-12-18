import type { TouchAction } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { releaseDismisses } from "../src/next/ui/bottom-sheet";

const fixture = "./fixtures/next-bottom-sheet.tsx";
const sheetHeight = 726;

async function openSheet() {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
    clock: {},
  });
  await app.press("label:Open sheet");
  await app.clock!.runFor(400);
  return app;
}

function closedCount(app: Awaited<ReturnType<typeof open>>) {
  const line = app.texts().find((t) => t.startsWith("Closed:")) ?? "";
  return Number(line.slice("Closed:".length));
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

test("a quick flick dismisses the bottom sheet even when the drag is short", async () => {
  const app = await openSheet();
  await dragHandle(app, [{ dy: 20 }, { dy: 40 }, { dy: 60 }]);
  await app.clock!.runFor(400);
  expect(app.shows("id:next-bottom-sheet")).toBe(false);
  expect(closedCount(app)).toBe(1);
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
