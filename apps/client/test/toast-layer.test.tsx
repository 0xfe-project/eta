import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/toast-layer.tsx";

async function openLayers() {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    platform: "ios",
    clock: {},
  });
  await app.press("label:Show toast");
  await app.clock!.runFor(400);
  expect(app.shows("id:toast-card")).toBe(true);
  return app;
}

test("a toast leaving its exit keeps the exit going when its view moves to another layer", async () => {
  const app = await openLayers();
  app.clock!.pause();
  await app.press("label:Dismiss toast");
  await app.clock!.runFor(60);
  await app.press("label:Swap layer");
  await app.clock!.runFor(60);
  expect(app.shows("id:toast-card")).toBe(true);
  await app.clock!.runFor(200);
  expect(app.shows("id:toast-card")).toBe(false);
});

test("a leaving toast is removed when its last view goes with no view to take over", async () => {
  const app = await openLayers();
  app.clock!.pause();
  await app.press("label:Dismiss toast");
  await app.press("label:Swap layer");
  await app.press("label:Swap layer");
  await app.clock!.runFor(16);
  expect(app.shows("id:toast-card")).toBe(false);
});
