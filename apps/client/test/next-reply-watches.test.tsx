import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-reply-watches.tsx";

test("NextReplyWatches attaches below the originating reply, opens upward popover, and stops triggers cleanly", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-agent-actions-reply-1");
  // 1. 0 watches -> 0px DOM on both replies and composer strip
  expect(app.shows("id:next-reply-watches-reply-1")).toBe(false);
  expect(app.shows("id:next-reply-watches-reply-2")).toBe(false);
  expect(app.shows("id:next-active-watches-strip")).toBe(false);
  const idleComposer = await app.layout("id:next-chat-composer");
  expect(idleComposer).not.toBeNull();

  // 2. Arm 3 watches bound to reply-1
  await app.press("id:set-watches-3");
  await app.waitFor("id:next-reply-watches-trigger-reply-1");
  expect(app.shows("id:next-reply-watches-reply-2")).toBe(false);
  // No duplicate composer-above strip renders when watches are active
  expect(app.shows("id:next-active-watches-strip")).toBe(false);
  const activeComposer = await app.layout("id:next-chat-composer");
  expect(Math.abs(activeComposer!.height - idleComposer!.height)).toBeLessThan(
    0.5,
  );
  expect(app.texts().join(" ")).toContain("3 triggers running");

  // Trigger sits directly above the bottom action bar of reply-1
  const triggerLayout = await app.layout(
    "id:next-reply-watches-trigger-reply-1",
  );
  const actionsLayout = await app.layout("id:next-agent-actions-reply-1");
  expect(triggerLayout).not.toBeNull();
  expect(actionsLayout).not.toBeNull();
  expect(triggerLayout!.y).toBeLessThan(actionsLayout!.y);

  // Dark theme toggle causes <0.5px jitter on the trigger
  await app.press("id:toggle-theme");
  await app.wait(50);
  const triggerDark = await app.layout("id:next-reply-watches-trigger-reply-1");
  expect(Math.abs(triggerDark!.height - triggerLayout!.height)).toBeLessThan(
    0.5,
  );
  expect(Math.abs(triggerDark!.width - triggerLayout!.width)).toBeLessThan(0.5);
  await app.press("id:toggle-theme");
  await app.wait(50);

  // 3. Pressing trigger opens upward popover listing all 3 triggers newest-first
  await app.press("id:next-reply-watches-trigger-reply-1");
  await app.waitFor("id:next-reply-watches-popover-reply-1");
  const popoverLayout = await app.layout(
    "id:next-reply-watches-popover-reply-1",
  );
  expect(popoverLayout).not.toBeNull();
  expect(popoverLayout!.y).toBeLessThan(triggerLayout!.y);
  const popoverText = app.texts().join(" ");
  expect(popoverText).toContain("Background Triggers");
  expect(popoverText).toContain("Background trigger 3");
  expect(popoverText).toContain("Background trigger 2");
  expect(popoverText).toContain("Background trigger 1");
  // Default collapsed rows show inline countdown ONLY for timer mode; non-timer rows show phase status.
  expect(popoverText).toContain("left");
  expect(popoverText).toContain("CI running");
  expect(popoverText).toContain("Waiting for reply");
  expect(popoverText).not.toContain("Next check in");
  expect(popoverText).not.toContain("Expires in");
  expect(app.shows("id:next-reply-watch-toggle-w-2")).toBe(false);
  expect(app.shows("id:next-reply-watch-details-w-1")).toBe(false);

  // Expanding a polling watch discloses cadence, next check, and expiry timing; toggling again collapses it.
  await app.press("id:next-reply-watch-toggle-w-1");
  await app.waitFor("id:next-reply-watch-details-w-1");
  const expandedText = app.texts().join(" ");
  expect(expandedText).toContain("Every 1m");
  expect(expandedText).toContain("Next check in");
  expect(expandedText).toContain("Expires in");
  await app.press("id:next-reply-watch-toggle-w-1");
  await app.waitUntil(() => !app.shows("id:next-reply-watch-details-w-1"));

  const row3 = await app.layout("id:next-reply-watch-row-w-3");
  const row1 = await app.layout("id:next-reply-watch-row-w-1");
  expect(row3!.y).toBeLessThan(row1!.y);

  // 4. Stopping one watch updates count to 2 triggers running
  await app.press("id:next-reply-watch-stop-w-3");
  await app.waitUntil(() => !app.shows("id:next-reply-watch-row-w-3"));
  expect(app.texts()).toContain("conv-1:w-3");
  expect(app.texts().join(" ")).toContain("2 triggers running");

  // 5. Stopping remaining watches dismisses popover and returns to 0px idle
  await app.press("id:next-reply-watch-stop-w-2");
  await app.waitUntil(() => !app.shows("id:next-reply-watch-row-w-2"));
  expect(app.texts().join(" ")).toContain("1 trigger running");

  await app.press("id:next-reply-watch-stop-w-1");
  await app.waitUntil(() => !app.shows("id:next-reply-watches-reply-1"));
  expect(app.shows("id:next-reply-watches-popover-reply-1")).toBe(false);
  expect(app.shows("id:next-active-watches-strip")).toBe(false);

  // 6. Probe error / backoff details stay disclosed behind row expansion.
  await app.press("id:set-watches-error");
  await app.waitFor("id:next-reply-watches-trigger-reply-1");
  await app.press("id:next-reply-watches-trigger-reply-1");
  await app.waitFor("id:next-reply-watches-popover-reply-1");
  const collapsedErrText = app.texts().join(" ");
  expect(collapsedErrText).toContain("Backing off");
  expect(collapsedErrText).not.toContain("HTTP 502 Bad Gateway");
  await app.press("id:next-reply-watch-toggle-w-1");
  await app.waitFor("id:next-reply-watch-details-w-1");
  const expandedErrText = app.texts().join(" ");
  expect(expandedErrText).toContain("2 failed checks · backing off");
  expect(expandedErrText).toContain("HTTP 502 Bad Gateway");
  expect(expandedErrText).toContain("Next check in");
});

test("NextReplyWatches adapts cleanly on Tablet and Phone viewports", async () => {
  for (const vp of [
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ]) {
    const app = await open(fixture, { ...vp, locale: "en-US" });
    await app.press("id:set-watches-3");
    await app.waitFor("id:next-reply-watches-trigger-reply-1");
    await app.press("id:next-reply-watches-trigger-reply-1");
    await app.waitFor("id:next-reply-watches-popover-reply-1");
    const popover = await app.layout("id:next-reply-watches-popover-reply-1");
    expect(popover).not.toBeNull();
    expect(popover!.width).toBeLessThanOrEqual(vp.width);
  }
});
