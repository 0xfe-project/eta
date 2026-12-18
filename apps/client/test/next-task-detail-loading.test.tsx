import { expect, open, test } from "nsh/test";
import { motion } from "../src/shared/motion";
import { ALL_TASK_STATUSES } from "../src/shared/task-facts";

const fixture = "./fixtures/next-task-detail-loading.tsx";

test("NextTaskDetailPane and DockedTaskDetail show NextDetailSkeleton when summary exists but detail is not loaded, handle missing/offline + Retry, and expose 3-zone DockedTaskDetail controls", async () => {
  const app = await open(fixture, {
    width: 600,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  // 1. NextTaskDetailPane: summary is in host.tasks(), detail is NOT loaded yet -> MUST show NextDetailSkeleton
  await app.waitFor("id:next-task-detail-pane");
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading task…")).toBe(true);
  expect(app.shows("id:next-task-detail-comment-input")).toBe(false);

  // Missing error + working Retry
  await app.press("id:test-detail-missing");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("text:This host doesn't have it.")).toBe(true);
  await app.press("id:next-task-detail-empty-retry");
  expect(app.shows("text:wakes:0 retries:1")).toBe(true);

  // Offline error
  await app.press("id:test-detail-offline");
  await app.clock!.runFor(motion.minShown + 50);
  expect(
    app.shows(
      "text:Can't reach the host. Nothing is lost; this fills in once it's connected.",
    ),
  ).toBe(true);

  // 2. Switch to DockedTaskDetail inside NextRightSidebar while detail is STILL not loaded -> MUST show NextDetailSkeleton
  await app.press("id:test-detail-reset");
  await app.press("id:test-mode-docked");
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("id:next-docked-task-loading-shell")).toBe(true);
  expect(app.layout("id:next-docked-top-bar")?.height).toBe(40);
  expect(app.shows("label:Loading task…")).toBe(true);
  expect(app.shows("id:next-docked-reply-input")).toBe(false);

  // Missing error in DockedTaskDetail + Retry
  await app.press("id:test-detail-missing");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("text:This host doesn't have it.")).toBe(true);
  await app.press("id:next-docked-task-empty-retry");
  expect(app.shows("text:wakes:0 retries:2")).toBe(true);

  // 3. Detail arrives -> 3-zone DockedTaskDetail renders with pinned header, scroll body, pinned composer
  await app.press("id:test-detail-ready");
  await app.clock!.runFor(motion.minShown + 50);
  await app.waitFor("id:next-docked-task-detail");
  expect(app.shows("id:next-docked-top-bar")).toBe(true);
  expect(app.layout("id:next-docked-top-bar")?.height).toBe(40);
  expect(app.shows("id:next-docked-scroll")).toBe(true);
  expect(app.shows("id:next-docked-composer-zone")).toBe(true);
  expect(app.shows("id:next-docked-reply-input")).toBe(true);

  // Goal preview (600 chars) + expand/collapse toggle
  expect(app.shows("id:next-docked-goal")).toBe(true);
  expect(app.shows("id:next-docked-goal-toggle")).toBe(true);
  expect(app.texts().join(" ")).not.toContain("end-of-goal");
  await app.press("id:next-docked-goal-toggle");
  expect(app.texts().join(" ")).toContain("end-of-goal");

  // External wait banner docked in Zone C & 1-line graph disclosure strip
  expect(
    app.shows("id:next-docked-composer-zone >> id:next-docked-external-wait"),
  ).toBe(true);
  expect(
    app.shows("id:next-docked-scroll >> id:next-docked-external-wait"),
  ).toBe(false);
  expect(app.shows("id:next-docked-graph-toggle")).toBe(true);
  expect(app.shows("id:next-docked-graph-edge-task-2")).toBe(false);
  await app.press("id:next-docked-graph-toggle");
  await app.waitFor("id:next-docked-graph-edge-task-2");
  expect(app.shows("id:next-docked-graph-edge-task-2")).toBe(true);

  // All 7 statuses in status picker
  await app.press("id:next-docked-status-btn");
  await app.waitFor("id:next-docked-status-picker");
  for (const st of ALL_TASK_STATUSES) {
    expect(app.shows(`id:next-docked-status-${st}`)).toBe(true);
  }
  await app.press("id:next-docked-status-in_review");

  // Actions menu (Edit, Start over/Rerun, Archive, Details, Delete task) - no "Open" to Tasks page
  await app.press("id:next-docked-actions-btn");
  await app.waitFor("id:next-docked-actions-menu");
  expect(app.shows("id:next-docked-action-edit")).toBe(true);
  expect(app.shows("id:next-docked-action-rerun")).toBe(true);
  expect(app.shows("id:next-docked-action-archive")).toBe(true);
  expect(app.shows("id:next-docked-action-details")).toBe(true);
  expect(app.shows("id:next-docked-action-delete")).toBe(true);
});
