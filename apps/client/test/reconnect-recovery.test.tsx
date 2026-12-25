import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/reconnect-recovery.tsx";

test("NextReconnectingBanner calls host.reconnect() while retrying and host.retry() once paused", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    storage: { reconnectFixtureMode: "banner" },
  });

  await app.waitFor("text:sockets=1");
  await app.press("Drop and block");
  await app.waitFor("id:next-reconnecting-retry-btn");
  expect(app.shows("text:paused=no")).toBe(true);

  await app.press("id:next-reconnecting-retry-btn");
  await app.waitFor("text:reconnect=1");
  expect(app.shows("text:retry=0")).toBe(true);
  expect(app.shows("text:sockets=2")).toBe(true);

  await app.press("Fail to pause");
  await app.waitFor("text:paused=yes");
  expect(app.shows("text:disconnected=yes")).toBe(true);
  // 1 (initial) + 1 (reconnect) + 4 (failed reconnects before failure #5 closes Wire and pauses; 5th loop iteration is a no-op) = 6.
  expect(app.shows("text:sockets=6")).toBe(true);

  // Clicking Retry after pause creates a fresh Wire instead of hitting closed Wire.retryNow().
  await app.press("id:next-reconnecting-retry-btn");
  await app.waitFor("text:retry=1");
  expect(app.shows("text:reconnect=1")).toBe(true);
  expect(app.shows("text:paused=no")).toBe(true);
  expect(app.shows("text:sockets=7")).toBe(true);
});

test("followSession caches resync per Wire and runs sessions.resync again after host restart or switch", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 600,
    locale: "en-US",
    storage: { reconnectFixtureMode: "resync" },
  });

  await app.waitFor("text:resyncs=s-1");

  // Remounting on the same Wire reuses the cache and does not re-send resync.
  await app.press("Remount probe");
  await app.waitFor("text:resyncs=s-1");

  // Restarting the same host (new Wire) clears the cache scope and re-runs resync.
  await app.press("Restart same host");
  await app.waitFor("text:resyncs=s-1,s-1");

  // Switching hosts (new Wire) re-runs resync again.
  await app.press("Switch host");
  await app.waitFor("text:resyncs=s-1,s-1,s-1");

  // Disconnecting does not trigger a spurious resync against a null host.
  await app.press("Disconnect");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(app.shows("text:resyncs=s-1,s-1,s-1")).toBe(true);
});
