import { expect, open, test } from "nsh/test";
import { motion } from "../src/shared/motion";

const fixture = "./fixtures/next-inbox-loading.tsx";

test("review and blocked task items show NextDetailSkeleton while tasks.<id> loads, handle missing/offline + Retry recovery, and reset cleanly on item switch", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  await app.waitFor("id:next-inbox-page");
  await app.press("id:next-inbox-row-t:task-810");

  // Header + title + top-bar jump buttons remain visible while action bar + summary stay hidden.
  expect(app.texts()).toContain("Upgrade nsh-file-dialogs to 0.9.0");
  expect(app.shows("id:next-inbox-open-btn")).toBe(true);
  expect(app.shows("id:next-inbox-open-tasks-btn")).toBe(true);
  expect(app.shows("id:next-inbox-mark-done")).toBe(false);
  expect(app.shows("id:next-inbox-task-summary")).toBe(false);
  expect(app.shows("id:next-inbox-review-controls")).toBe(false);

  // Skeleton appears after motion.reveal with non-zero layout bounds.
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading task…")).toBe(true);
  const taskSkeletonLayout = app.layout("label:Loading task…");
  expect(taskSkeletonLayout).not.toBeNull();
  expect(taskSkeletonLayout!.width).toBeGreaterThan(0);
  expect(taskSkeletonLayout!.height).toBeGreaterThan(0);
  expect(app.shows("id:next-inbox-mark-done")).toBe(false);
  expect(app.shows("id:next-inbox-task-summary")).toBe(false);

  // Missing error -> Retry -> loading skeleton returns -> ready recovers.
  await app.press("id:test-task810-missing");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("text:This host doesn't have it.")).toBe(true);
  expect(app.shows("id:next-inbox-task-load-state-retry")).toBe(true);

  await app.press("id:next-inbox-task-load-state-retry");
  expect(app.shows("text:wakes:0 retries:1")).toBe(true);
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading task…")).toBe(true);
  const retriedTaskLayout = app.layout("label:Loading task…");
  expect(retriedTaskLayout).not.toBeNull();
  expect(retriedTaskLayout!.width).toBeGreaterThan(0);
  expect(retriedTaskLayout!.height).toBeGreaterThan(0);

  await app.press("id:test-task810-ready");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-inbox-review-controls")).toBe(true);
  expect(app.shows("id:next-inbox-task-summary")).toBe(true);
  expect(app.shows("id:next-inbox-pr-1398")).toBe(true);
  expect(app.shows("id:next-inbox-artifact-art-1")).toBe(true);
  expect(app.shows("id:next-inbox-mark-done")).toBe(true);

  // Offline error -> Retry -> loading -> ready with summary, PR chip, artifact, and action bar.
  await app.press("id:test-task810-reset");
  await app.press("id:test-task810-offline");
  await app.clock!.runFor(motion.minShown + 50);
  expect(
    app.shows(
      "text:Can't reach the host. Nothing is lost; this fills in once it's connected.",
    ),
  ).toBe(true);
  expect(app.shows("id:next-inbox-task-load-state-retry")).toBe(true);

  await app.press("id:next-inbox-task-load-state-retry");
  expect(app.shows("text:wakes:1 retries:1")).toBe(true);
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading task…")).toBe(true);

  await app.press("id:test-task810-ready");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-inbox-review-controls")).toBe(true);
  expect(app.shows("id:next-inbox-task-summary")).toBe(true);
  expect(app.shows("id:next-inbox-pr-1398")).toBe(true);
  expect(app.shows("id:next-inbox-artifact-art-1")).toBe(true);
  expect(app.shows("id:next-inbox-mark-done")).toBe(true);

  // Switch from loaded review task to unloaded blocked task -> immediately clears ready content.
  await app.press("id:next-inbox-row-t:task-814");
  expect(app.texts()).toContain("Windows signing verification failed");
  expect(app.shows("id:next-inbox-review-controls")).toBe(false);
  expect(app.shows("id:next-inbox-task-summary")).toBe(false);
  expect(app.shows("id:next-inbox-blocked-controls")).toBe(false);
  expect(app.shows("id:next-inbox-rerun")).toBe(false);

  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading task…")).toBe(true);
  const blockedSkeletonLayout = app.layout("label:Loading task…");
  expect(blockedSkeletonLayout).not.toBeNull();
  expect(blockedSkeletonLayout!.width).toBeGreaterThan(0);
  expect(blockedSkeletonLayout!.height).toBeGreaterThan(0);

  await app.press("id:test-task814-ready");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-inbox-blocked-controls")).toBe(true);
  expect(app.shows("id:next-inbox-blocked-reason")).toBe(true);
  expect(app.shows("id:next-inbox-rerun")).toBe(true);

  // Switching from a failed task to an unloaded task shows fresh loading skeleton instead of stale error.
  await app.press("id:test-task810-reset");
  await app.press("id:test-task814-reset");
  await app.press("id:next-inbox-row-t:task-810");
  await app.press("id:test-task810-missing");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("text:This host doesn't have it.")).toBe(true);

  await app.press("id:next-inbox-row-t:task-814");
  expect(app.shows("text:This host doesn't have it.")).toBe(false);
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading task…")).toBe(true);
});

test("routine items show headline + NextDetailSkeleton while routines.<id> loads, handle missing + Retry, and reveal report + Mark Read when ready", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  await app.waitFor("id:next-inbox-page");
  await app.press("id:next-inbox-row-r:r-1");

  expect(app.texts()).toContain("Nightly Dependency Audit");
  expect(app.texts()).toContain("2 outdated lockfile entries");
  expect(app.shows("id:next-inbox-routine-seen")).toBe(false);
  expect(app.shows("id:next-inbox-routine-report")).toBe(false);

  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading routine…")).toBe(true);
  const routineSkeletonLayout = app.layout("label:Loading routine…");
  expect(routineSkeletonLayout).not.toBeNull();
  expect(routineSkeletonLayout!.width).toBeGreaterThan(0);
  expect(routineSkeletonLayout!.height).toBeGreaterThan(0);
  expect(app.shows("id:next-inbox-routine-seen")).toBe(false);

  await app.press("id:test-routine-missing");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("text:This host doesn't have it.")).toBe(true);
  expect(app.shows("id:next-inbox-routine-load-state-retry")).toBe(true);

  await app.press("id:next-inbox-routine-load-state-retry");
  expect(app.shows("text:wakes:0 retries:1")).toBe(true);
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading routine…")).toBe(true);
  const retriedRoutineLayout = app.layout("label:Loading routine…");
  expect(retriedRoutineLayout).not.toBeNull();
  expect(retriedRoutineLayout!.width).toBeGreaterThan(0);
  expect(retriedRoutineLayout!.height).toBeGreaterThan(0);

  await app.press("id:test-routine-ready");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-inbox-routine-report")).toBe(true);
  expect(app.shows("id:next-inbox-routine-seen")).toBe(true);
});

test("question items keep options/submit interactive while SourceContext shows inline loading, error + Retry, and timeline when ready", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  await app.waitFor("id:next-inbox-page");
  await app.press("id:next-inbox-row-q:q-1");

  // Question answering controls must be immediately usable without waiting for conversations.<id>.
  expect(app.shows("id:next-inbox-opt-Ask author to split")).toBe(true);
  expect(app.shows("id:next-inbox-reply-input")).toBe(true);
  expect(app.shows("id:next-inbox-skip-question")).toBe(true);
  expect(app.shows("id:next-inbox-submit-answer")).toBe(true);
  await app.press("id:next-inbox-opt-Ask author to split");

  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("id:next-inbox-question-source-loading")).toBe(true);
  expect(app.shows("label:Loading conversation…")).toBe(true);
  const sourceSkeletonLayout = app.layout("label:Loading conversation…");
  expect(sourceSkeletonLayout).not.toBeNull();
  expect(sourceSkeletonLayout!.width).toBeGreaterThan(0);
  expect(sourceSkeletonLayout!.height).toBeGreaterThan(0);
  expect(app.shows("id:next-inbox-submit-answer")).toBe(true);

  await app.press("id:test-conv-missing");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-inbox-question-source-error")).toBe(true);
  expect(app.shows("id:next-inbox-question-source-error-retry")).toBe(true);
  expect(app.shows("id:next-inbox-submit-answer")).toBe(true);

  await app.press("id:next-inbox-question-source-error-retry");
  expect(app.shows("text:wakes:0 retries:1")).toBe(true);
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("id:next-inbox-question-source-loading")).toBe(true);

  await app.press("id:test-conv-ready");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("id:next-inbox-question-source")).toBe(true);
  expect(app.texts()).toContain("Should we split PR #1329?");
  expect(app.shows("id:next-inbox-question-source-loading")).toBe(false);
  expect(app.shows("id:next-inbox-question-source-error")).toBe(false);
});

test("page-level NextInboxPage loading shows NextDetailSkeleton/NextListSkeleton when inbox/tasks pending and recovers on ready", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    clock: {},
  });

  await app.waitFor("id:next-inbox-page");
  await app.press("id:test-page-pending");
  await app.clock!.runFor(motion.reveal + 50);

  expect(app.shows("label:Loading what's waiting…")).toBe(true);
  expect(app.shows("text:All caught up")).toBe(false);

  await app.press("id:test-page-ready-empty");
  await app.clock!.runFor(motion.minShown + 50);
  expect(app.shows("label:Loading what's waiting…")).toBe(false);
  expect(app.shows("text:All caught up")).toBe(true);
});
