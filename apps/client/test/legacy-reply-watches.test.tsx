import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/legacy-reply-watches.tsx";

test("Legacy ReplyWatches attaches below the originating reply, opens upward popover, and stops triggers cleanly", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:message-reply-1");
  // 1. 0 watches -> 0px DOM on both replies and composer strip
  expect(app.shows("id:legacy-reply-watches-reply-1")).toBe(false);
  expect(app.shows("id:legacy-reply-watches-reply-2")).toBe(false);
  expect(app.shows("id:active-watches-strip")).toBe(false);
  const idleComposer = await app.layout("id:conversation-composer");
  expect(idleComposer).not.toBeNull();

  // 2. Arm 3 watches bound to reply-1
  await app.press("id:set-watches-3");
  await app.waitFor("id:legacy-reply-watches-trigger-reply-1");
  expect(app.shows("id:legacy-reply-watches-reply-2")).toBe(false);
  // No duplicate composer-above strip renders when watches are active
  expect(app.shows("id:active-watches-strip")).toBe(false);
  const activeComposer = await app.layout("id:conversation-composer");
  expect(Math.abs(activeComposer!.height - idleComposer!.height)).toBeLessThan(
    0.5,
  );
  expect(app.texts().join(" ")).toContain("3 triggers running");

  const triggerLayout = await app.layout(
    "id:legacy-reply-watches-trigger-reply-1",
  );
  expect(triggerLayout).not.toBeNull();

  // Dark theme toggle causes <0.5px jitter on the trigger
  await app.press("id:toggle-theme");
  await app.wait(50);
  const triggerDark = await app.layout(
    "id:legacy-reply-watches-trigger-reply-1",
  );
  expect(Math.abs(triggerDark!.height - triggerLayout!.height)).toBeLessThan(
    0.5,
  );
  expect(Math.abs(triggerDark!.width - triggerLayout!.width)).toBeLessThan(0.5);
  await app.press("id:toggle-theme");
  await app.wait(50);

  // 3. Pressing trigger opens upward popover listing all 3 triggers newest-first
  await app.press("id:legacy-reply-watches-trigger-reply-1");
  await app.waitFor("id:legacy-reply-watches-popover-reply-1");
  const popoverLayout = await app.layout(
    "id:legacy-reply-watches-popover-reply-1",
  );
  expect(popoverLayout).not.toBeNull();
  expect(popoverLayout!.y).toBeLessThan(triggerLayout!.y);
  const popoverText = app.texts().join(" ");
  expect(popoverText.toUpperCase()).toContain("BACKGROUND TRIGGERS");
  expect(popoverText).toContain("Background trigger 3");
  expect(popoverText).toContain("Background trigger 1");

  const row3 = await app.layout("id:legacy-reply-watch-row-w-3");
  const row1 = await app.layout("id:legacy-reply-watch-row-w-1");
  expect(row3!.y).toBeLessThan(row1!.y);

  // 4. Stopping watches updates count and cleans up back to 0px idle
  await app.press("id:legacy-reply-watch-stop-w-3");
  await app.waitUntil(() => !app.shows("id:legacy-reply-watch-row-w-3"));
  expect(app.texts()).toContain("conv-1:w-3");
  expect(app.texts().join(" ")).toContain("2 triggers running");

  await app.press("id:legacy-reply-watch-stop-w-2");
  await app.waitUntil(() => !app.shows("id:legacy-reply-watch-row-w-2"));
  expect(app.texts().join(" ")).toContain("1 trigger running");

  await app.press("id:legacy-reply-watch-stop-w-1");
  await app.waitUntil(() => !app.shows("id:legacy-reply-watches-reply-1"));
  expect(app.shows("id:legacy-reply-watches-popover-reply-1")).toBe(false);
  expect(app.shows("id:active-watches-strip")).toBe(false);
});

test("Legacy ReplyWatches adapts cleanly on Tablet and Phone viewports", async () => {
  for (const vp of [
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ]) {
    const app = await open(fixture, { ...vp, locale: "en-US" });
    await app.press("id:set-watches-3");
    await app.waitFor("id:legacy-reply-watches-trigger-reply-1");
    await app.press("id:legacy-reply-watches-trigger-reply-1");
    await app.waitFor("id:legacy-reply-watches-popover-reply-1");
    const popover = await app.layout("id:legacy-reply-watches-popover-reply-1");
    expect(popover).not.toBeNull();
    expect(popover!.width).toBeLessThanOrEqual(vp.width);
  }
});
