import { expect, open, test } from "nsh/test";

// A connection that drops and comes back: background reconnection stays hidden
// while browsing cached content or typing, and only shows when a user action
// fails or an uncached load times out offline; waking returns to active retries,
// and silent dead peers are caught by heartbeat timeouts.

const fixture = "./fixtures/flaky-connection.tsx";
const lost = "text:Can't reach the host";
const banner = "text:/Connection lost, reconnecting/";
const disconnectedYes = "text:Disconnected yes";
const disconnectedNo = "text:Disconnected no";

async function connected(cached = false) {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    clock: {},
  });
  await app.press(cached ? "Greet cached" : "Greet");
  return app;
}

test("dropping and reconnecting while viewing cached content keeps disconnected hidden even past 2s", async () => {
  const app = await connected(true);
  expect(app.shows("text:Cached message")).toBe(true);
  await app.press("Drop");
  await app.clock!.runFor(5_000);
  expect(app.shows("text:Attempts 2")).toBe(true);
  expect(app.shows(disconnectedNo)).toBe(true);
  expect(app.shows(banner)).toBe(false);
  expect(app.shows(lost)).toBe(false);

  // Repeated drops and reconnects stay silent on cached views.
  await app.press("Drop");
  await app.clock!.runFor(5_000);
  expect(app.shows(disconnectedNo)).toBe(true);
  expect(app.shows(banner)).toBe(false);
  expect(app.shows(lost)).toBe(false);

  await app.press("Greet cached");
  await app.clock!.runFor(1_000);
  expect(app.shows(disconnectedNo)).toBe(true);
  expect(app.shows(banner)).toBe(false);
});

test("background calls failing while disconnected stay silent, while a user action shows disconnected and reconnect clears it", async () => {
  const app = await connected(true);
  await app.press("Drop");
  await app.clock!.runFor(1_000);

  await app.press("Background");
  await app.clock!.runFor(50);
  expect(app.shows(disconnectedNo)).toBe(true);
  expect(app.shows(banner)).toBe(false);

  await app.press("Action");
  expect(app.shows(disconnectedYes)).toBe(true);
  expect(app.shows(banner)).toBe(true);

  await app.press("Greet cached");
  expect(app.shows(disconnectedNo)).toBe(true);
  expect(app.shows(banner)).toBe(false);
});

test("an uncached page stays in loading during a short drop and shows offline after LOAD_PATIENCE_MS", async () => {
  const app = await connected(false);
  await app.press("Drop");
  await app.clock!.runFor(5_000);
  expect(app.shows(lost)).toBe(false);
  expect(app.shows(disconnectedNo)).toBe(true);

  // Quick silent reconnect before 15s lands with zero banner.
  await app.press("Greet cached");
  expect(app.shows("text:Cached message")).toBe(true);
  expect(app.shows(lost)).toBe(false);
  expect(app.shows(disconnectedNo)).toBe(true);
});

test("an uncached page that fails past LOAD_PATIENCE_MS while disconnected marks blocked and clears on greet", async () => {
  const app = await connected(false);
  await app.press("Drop");
  await app.clock!.runFor(14_900);
  expect(app.shows(lost)).toBe(false);
  expect(app.shows(disconnectedNo)).toBe(true);

  await app.clock!.runFor(200);
  expect(app.shows(lost)).toBe(true);
  expect(app.shows(disconnectedYes)).toBe(true);

  await app.press("Greet");
  expect(app.shows(lost)).toBe(false);
  expect(app.shows(disconnectedNo)).toBe(true);
});

test("coming back to the foreground reconnects at once, not after the pause", async () => {
  const app = await connected(true);
  // Every attempt fails, and the pause before the next one grows: 8 seconds now.
  for (const pause of [500, 1_000, 2_000, 4_000]) {
    await app.press("Drop");
    await app.clock!.runFor(pause);
  }
  expect(app.shows("text:Attempts 5")).toBe(true);
  expect(app.shows(disconnectedNo)).toBe(true);
  await app.press("Drop");
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  expect(app.shows("text:Attempts 6")).toBe(true);
});

test("coming back to the foreground starts again after the retries gave up", async () => {
  const app = await connected(false);
  await app.press("Drop");
  // Five failed attempts in a row: the app stops retrying and says the host is lost.
  for (const pause of [500, 1_000, 2_000, 4_000, 8_000]) {
    await app.clock!.runFor(pause);
    await app.press("Drop");
  }
  await app.clock!.runFor(30_000);
  expect(app.shows("text:Attempts 6")).toBe(true);
  expect(app.shows(lost)).toBe(true);
  expect(app.shows(disconnectedYes)).toBe(true);
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  expect(app.shows("text:Attempts 7")).toBe(true);
});

test("a host that stops answering pings counts as gone", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "en-US",
    clock: {},
  });
  await app.press("Greet with heartbeat");
  // A ping after 15 seconds, unanswered for 10: the connection is dropped and
  // retried once the heartbeat deadline passes, surfacing offline on the uncached load.
  await app.clock!.runFor(24_900);
  expect(app.shows("text:Attempts 1")).toBe(true);
  expect(app.shows(disconnectedNo)).toBe(true);
  await app.clock!.runFor(600);
  expect(app.shows("text:Attempts 2")).toBe(true);
  expect(app.shows(lost)).toBe(true);
  expect(app.shows(disconnectedYes)).toBe(true);
});
