import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/push-transition.tsx";

test("PushStack animates push/pop while preserving leaving snapshot content", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    clock: {},
  });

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

test("PushStack is interruptible mid-flight on push->pop and pop->push", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    clock: {},
  });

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

  // First back pops detail; second back during exit animation reaches parent.
  await app.back();
  await app.clock!.runFor(40);
  await app.back();
  await app.clock!.runFor(300);

  expect(app.shows("id:detail-view")).toBe(false);
  expect(app.shows("text:parent-back:1")).toBe(true);
});

test("PushStack settles immediately without linger when reduceMotion is enabled", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    platform: "android",
    reducedMotion: true,
    clock: {},
  });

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
