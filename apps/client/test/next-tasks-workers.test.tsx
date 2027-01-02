import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-tasks-workers.tsx";

test("Tasks Display Options toggles ephemeral workers audit without altering default board counts", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-tasks-header");
  // 1. Default state: audit section hidden, listWorkers not called, board All tab shows 2
  expect(app.shows("id:next-tasks-workers-audit")).toBe(false);
  expect(app.texts()).toContain("calls:0");
  expect(app.texts().join(" ")).toContain("Ship M1 client");
  expect(app.texts().join(" ")).toContain("Review contracts");
  expect(app.texts().join(" ")).not.toContain("Audit shortcut router");

  // 2. Open Display Options and toggle "Show ephemeral workers" ON
  await app.press("id:next-tasks-display-btn");
  await app.waitFor("id:next-display-show-workers");
  expect(app.texts().join(" ")).toContain("Show ephemeral workers");
  await app.press("id:next-display-show-workers");

  // Audit section appears and loads via tasks.listWorkers
  await app.waitFor("id:next-tasks-workers-audit");
  await app.waitFor("id:next-tasks-worker-row-w-101");
  expect(app.texts()).toContain("calls:1");
  expect(app.texts().join(" ")).toContain("Audit shortcut router");
  expect(app.texts().join(" ")).toContain("Inspect selection clear path");

  // Default board tab counts remain untouched (still 2 board tasks, not 4)
  const allTabText = app.texts("id:next-tasks-tab-all").join(" ");
  expect(allTabText).toContain("2");
  expect(allTabText).not.toContain("4");

  // Close Display Options popover before interacting with the audit list
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("id:next-display-show-workers"));

  // 3. Stopping an active worker in audit invokes tasks.stopWorker
  await app.press("id:next-tasks-worker-stop-w-101");
  await app.waitUntil(() => !app.shows("id:next-tasks-worker-stop-w-101"));
  expect(app.texts()).toContain("w-101:g1");

  // 4. Reopen Display Options and toggle OFF: hides audit section cleanly and leaves board intact
  await app.press("id:next-tasks-display-btn");
  await app.waitFor("id:next-display-show-workers");
  await app.press("id:next-display-show-workers");
  await app.waitUntil(() => !app.shows("id:next-tasks-workers-audit"));
  expect(app.texts("id:next-tasks-tab-all").join(" ")).toContain("2");
});
