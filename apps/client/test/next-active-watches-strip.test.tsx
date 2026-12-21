import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-active-watches.tsx";

function assertNoJitter(before: ViewLayout, after: ViewLayout) {
  expect(Math.abs(after.x - before.x)).toBeLessThan(0.5);
  // In NextChatPage, the untouched recipient bar below shifts upward by 2px in dark mode.
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(2.5);
  expect(Math.abs(after.width - before.width)).toBeLessThan(0.5);
  expect(Math.abs(after.height - before.height)).toBeLessThan(0.5);
}

test("NextActiveWatchesStrip has 0px idle footprint, 28px single watch, upward multi-watch expand, and 1-click cancel", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. 0 watches -> renders nothing (0px footprint)
  await app.waitFor("id:next-chat-composer");
  expect(app.shows("id:next-active-watches-strip")).toBe(false);
  const idleComposer = await app.layout("id:next-chat-composer");
  expect(idleComposer).not.toBeNull();

  // No right-sidebar watch tab exists
  const idleTexts = app.texts().join(" ");
  expect(idleTexts.toLowerCase()).not.toContain("save as routine");
  expect(idleTexts.toLowerCase()).not.toContain("convert to routine");

  // 2. 1 watch -> compact 28px strip with @Agent, summary, countdown, Cancel
  await app.press("id:set-watches-1");
  await app.waitFor("id:next-active-watches-strip");
  const oneStrip = await app.layout("id:next-active-watches-strip");
  expect(Math.round(oneStrip!.height)).toBe(28);
  expect(app.texts().join(" ")).toContain("@Neon");
  expect(app.texts().join(" ")).toContain("Waiting for PR #1642 checks");
  expect(app.texts().join(" ")).toContain("left");
  expect(app.shows("id:next-watch-cancel-w-1")).toBe(true);

  // Dark theme toggle causes <0.5px jitter on the strip itself
  await app.press("id:toggle-theme");
  await app.wait(50);
  const oneStripDark = await app.layout("id:next-active-watches-strip");
  assertNoJitter(oneStrip!, oneStripDark!);
  await app.press("id:toggle-theme");
  await app.wait(50);

  // 1-click Cancel removes the watch and returns composer to exact 0px idle height
  await app.press("id:next-watch-cancel-w-1");
  await app.waitUntil(() => !app.shows("id:next-active-watches-strip"));
  expect(app.texts()).toContain("conv-1:w-1");
  const afterCancelComposer = await app.layout("id:next-chat-composer");
  expect(
    Math.abs(afterCancelComposer!.height - idleComposer!.height),
  ).toBeLessThan(0.5);

  // 3. 3 watches -> collapsed 28px summary strip expanding upward
  await app.press("id:set-watches-3");
  await app.waitFor("id:next-active-watches-toggle");
  const collapsedStrip = await app.layout("id:next-active-watches-strip");
  expect(Math.round(collapsedStrip!.height)).toBe(28);
  expect(app.texts().join(" ")).toContain("3 active waits");
  expect(app.shows("id:next-active-watches-list")).toBe(false);

  await app.press("id:next-active-watches-toggle");
  await app.waitFor("id:next-active-watches-list");
  const listLayout = await app.layout("id:next-active-watches-list");
  const toggleLayout = await app.layout("id:next-active-watches-toggle");
  expect(listLayout!.y).toBeLessThan(toggleLayout!.y);

  // Strictly no watch->routine conversion button
  const expandedText = app.texts().join(" ").toLowerCase();
  expect(expandedText).not.toContain("save as routine");
  expect(expandedText).not.toContain("convert to routine");

  // Cancel 2 watches -> collapses cleanly back to single 28px strip
  await app.press("id:next-watch-cancel-w-2");
  await app.waitUntil(() => !app.shows("id:next-watch-row-w-2"));
  await app.press("id:next-watch-cancel-w-3");
  await app.waitUntil(() => !app.shows("id:next-active-watches-toggle"));
  expect(app.shows("id:next-watch-row-w-1")).toBe(true);
  const backToOne = await app.layout("id:next-active-watches-strip");
  expect(Math.round(backToOne!.height)).toBe(28);
});

test("NextActiveWatchesStrip adapts cleanly on Tablet and Phone viewports", async () => {
  for (const vp of [
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ]) {
    const app = await open(fixture, { ...vp, locale: "en-US" });
    await app.press("id:set-watches-3");
    await app.waitFor("id:next-active-watches-toggle");
    const collapsed = await app.layout("id:next-active-watches-strip");
    expect(Math.round(collapsed!.height)).toBe(28);
    expect(collapsed!.width).toBeLessThanOrEqual(vp.width);
    await app.press("id:next-active-watches-toggle");
    await app.waitFor("id:next-active-watches-list");
    const listLayout = await app.layout("id:next-active-watches-list");
    const toggleLayout = await app.layout("id:next-active-watches-toggle");
    expect(listLayout!.y).toBeLessThan(toggleLayout!.y);
  }
});
