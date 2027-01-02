import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-reply-workers.tsx";

test("NextReplyWorkers collapses under originMessageId, expands details, opens task, and stops workers", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-agent-actions-reply-1");
  // 1. 0 workers -> 0px DOM on both replies
  expect(app.shows("id:next-reply-workers-reply-1")).toBe(false);
  expect(app.shows("id:next-reply-workers-reply-2")).toBe(false);

  // 2. Attach 2 workers (1 running, 1 failed+retained) to reply-1
  await app.press("id:set-workers-2");
  await app.waitFor("id:next-reply-workers-trigger-reply-1");
  expect(app.shows("id:next-reply-workers-reply-2")).toBe(false);
  expect(app.texts().join(" ")).toContain("1 running · 2 workers");

  // Trigger sits directly above the bottom action bar of reply-1
  const triggerLayout = await app.layout(
    "id:next-reply-workers-trigger-reply-1",
  );
  const actionsLayout = await app.layout("id:next-agent-actions-reply-1");
  expect(triggerLayout).not.toBeNull();
  expect(actionsLayout).not.toBeNull();
  expect(triggerLayout!.y).toBeLessThan(actionsLayout!.y);

  // Dark theme toggle causes <0.5px jitter on the trigger
  await app.press("id:toggle-theme");
  await app.wait(50);
  const triggerDark = await app.layout("id:next-reply-workers-trigger-reply-1");
  expect(Math.abs(triggerDark!.height - triggerLayout!.height)).toBeLessThan(
    0.5,
  );
  expect(Math.abs(triggerDark!.width - triggerLayout!.width)).toBeLessThan(0.5);
  await app.press("id:toggle-theme");
  await app.wait(50);

  // 3. Pressing trigger opens upward popover listing both workers
  await app.press("id:next-reply-workers-trigger-reply-1");
  await app.waitFor("id:next-reply-workers-popover-reply-1");
  const popoverLayout = await app.layout(
    "id:next-reply-workers-popover-reply-1",
  );
  expect(popoverLayout).not.toBeNull();
  expect(popoverLayout!.y).toBeLessThan(triggerLayout!.y);
  const popoverText = app.texts().join(" ");
  expect(popoverText).toContain("Supervised Workers");
  expect(popoverText).toContain("Supervised worker 1");
  expect(popoverText).toContain("Supervised worker 2");
  expect(popoverText).toContain("investigator");
  expect(popoverText).toContain("reviewer");

  // Active worker has stop button; failed worker does not
  expect(app.shows("id:next-reply-worker-stop-w-1")).toBe(true);
  expect(app.shows("id:next-reply-worker-stop-w-2")).toBe(false);

  // 4. Expanding failed worker discloses error & retain reason + View details link
  await app.press("id:next-reply-worker-toggle-w-2");
  await app.waitFor("id:next-reply-worker-details-w-2");
  const expandedText = app.texts().join(" ");
  expect(expandedText).toContain("read_only_violation");
  expect(expandedText).toContain("retained");
  expect(expandedText).toContain("View details");

  // 5. Clicking stop on w-1 calls tasks.stopWorker and transitions it to stopped
  await app.press("id:next-reply-worker-stop-w-1");
  await app.waitUntil(() => !app.shows("id:next-reply-worker-stop-w-1"));
  expect(app.texts()).toContain("w-1:g1");
  expect(app.texts().join(" ")).toContain("2 workers");

  // 6. Clicking View details invokes onOpenTask with workerId
  await app.press("id:next-reply-worker-open-w-2");
  await app.waitUntil(() => app.texts().includes("w-2"));
});

test("NextReplyWorkers adapts cleanly on Tablet and Phone viewports", async () => {
  for (const vp of [
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ]) {
    const app = await open(fixture, { ...vp, locale: "en-US" });
    await app.press("id:set-workers-2");
    await app.waitFor("id:next-reply-workers-trigger-reply-1");
    await app.press("id:next-reply-workers-trigger-reply-1");
    await app.waitFor("id:next-reply-workers-popover-reply-1");
    const popover = await app.layout("id:next-reply-workers-popover-reply-1");
    expect(popover).not.toBeNull();
    expect(popover!.width).toBeLessThanOrEqual(vp.width);
  }
});
