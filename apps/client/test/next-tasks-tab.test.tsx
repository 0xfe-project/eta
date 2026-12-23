import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-tasks-tab.tsx";

const rootTitles = ["Review auth flow", "Parent epic", "Wire login button"];
const orderOf = (texts: string[]) =>
  texts.filter((t) => rootTitles.includes(t));

test("defaults to Needs you first without old status-filter bar", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-tasks-sort-btn");

  const texts = app.texts();
  // Old status-filter bar is gone
  expect(texts).not.toContain("Active");
  // Default sort mode is Needs you first
  expect(texts).toContain("Needs you first");
  expect(texts).toContain("Needs you");
  expect(texts).toContain("Going");
  expect(texts).toContain("Waiting");
  expect(app.shows("id:next-tasks-section-taskNeedsYou")).toBe(true);
  expect(app.shows("id:next-tasks-section-taskSectionGoing")).toBe(true);
  expect(app.shows("id:next-tasks-section-taskSectionWaiting")).toBe(true);
  expect(orderOf(texts)).toEqual([
    "Review auth flow",
    "Parent epic",
    "Wire login button",
  ]);
  // Closed sections start folded
  expect(texts).toContain("Completed 1");
  expect(texts).toContain("Cancelled 1");
  expect(texts).not.toContain("Completed setup");
  expect(texts).not.toContain("Cancelled spike");
});

test("parent/subtask tree folds and unfolds", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-task-toggle-task-1");

  // Parent starts folded with progress and needing-you count
  expect(app.texts()).toContain("1/2");
  expect(app.texts()).toContain("1 needs you");
  expect(app.texts()).not.toContain("Subtask in review");

  // Expand parent
  await app.press("id:next-task-toggle-task-1");
  await app.waitFor("text:Subtask in review");
  expect(app.texts()).toContain("Subtask done");

  // Collapse parent
  await app.press("id:next-task-toggle-task-1");
  expect(app.texts()).not.toContain("Subtask in review");
});

test("switching to Recently updated reorders by latestChange and expands folded sections", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-tasks-sort-btn");

  await app.press("id:next-tasks-sort-btn");
  await app.waitFor("id:next-tasks-sort-updated");
  await app.press("id:next-tasks-sort-updated");

  const texts = app.texts();
  expect(texts).toContain("Recently updated");
  expect(texts).not.toContain("Needs you");
  // #18 (1m ago) -> #10 Parent epic (subtask updated 2m ago) -> #15 (12m ago)
  expect(orderOf(texts)).toEqual([
    "Wire login button",
    "Parent epic",
    "Review auth flow",
  ]);

  // Expand folded Completed section
  await app.press("id:next-tasks-done-toggle");
  await app.waitFor("text:Completed setup");
});

test("persists chosen sort mode across sessions and opens docked task detail", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    storage: { "eta.tasks-panel-sort.v1": "updated" },
  });
  await app.waitFor("text:Recently updated");
  expect(orderOf(app.texts())).toEqual([
    "Wire login button",
    "Parent epic",
    "Review auth flow",
  ]);

  // Open docked task detail (no "Open" jump button to Tasks page, no "Mark done" button above reply input)
  await app.press("id:next-task-row-task-2");
  await app.waitFor("id:next-docked-task-detail");
  await app.waitFor("id:next-docked-reply-input");
  expect(app.texts()).toContain("Bo");
  expect(app.texts()).toContain("Ready for review.");
  expect(app.texts()).not.toContain("Open");
  expect(app.texts()).not.toContain("Mark done");

  await app.press("id:next-docked-task-back");
  await app.waitFor("id:next-task-row-task-2");
});

test("DockedTaskDetail header is borderless and omits redundant executor/run-tag meta", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-tasks-sort-btn");

  // Running task: borderless top bar + clean title block (no Ada avatar/name, no Running tag, no Archived tag)
  await app.press("id:test-open-task-active-run");
  await app.waitFor("id:next-docked-task-detail");
  await app.waitFor("id:next-docked-title-block");

  const topBarRect = app.layout("id:next-docked-top-bar")!;
  expect(topBarRect.height).toBe(40);
  expect(app.shows("id:next-docked-status-btn")).toBe(true);
  expect(app.shows("id:next-docked-actions-btn")).toBe(true);

  expect(
    app.shows("id:next-docked-title-block >> text:Active running task"),
  ).toBe(true);
  expect(app.shows("id:next-docked-title-block >> text:Ada")).toBe(false);
  expect(app.shows("id:next-docked-archived-tag")).toBe(false);
  expect(app.texts().some((t) => t.startsWith("Running"))).toBe(false);

  // Archived task: shows unobtrusive Archived tag, still omits executor in title block
  await app.press("id:test-open-task-archived");
  await app.waitFor("text:Archived task");
  expect(
    app.shows("id:next-docked-title-block >> id:next-docked-archived-tag"),
  ).toBe(true);
  expect(app.shows("id:next-docked-title-block >> text:Archived")).toBe(true);
  expect(app.shows("id:next-docked-title-block >> text:Ada")).toBe(false);
});

test("DockedTaskDetail renders active external wait and blocked strips in Zone C directly above the composer", async () => {
  const opened: string[] = [];
  const app = await open(fixture, {
    width: 292,
    height: 800,
    locale: "en-US",
    modules: {
      nsh: {
        openUrl: (url: string) => {
          opened.push(url);
          return { opened: true };
        },
      },
    },
  });
  await app.waitFor("id:next-tasks-sort-btn");

  // 1. Active external wait sits inside Zone C above reply input, collapsed by default
  await app.press("id:test-open-task-wait-active");
  await app.waitFor("id:next-docked-external-wait");

  expect(
    app.shows("id:next-docked-composer-zone >> id:next-docked-external-wait"),
  ).toBe(true);
  expect(
    app.shows("id:next-docked-scroll >> id:next-docked-external-wait"),
  ).toBe(false);
  expect(app.texts()).toContain("External wait · Watching PR");
  expect(app.texts()).toContain("CI ↗");
  expect(
    app.layout("id:next-docked-external-wait-toggle")!.width,
  ).toBeGreaterThanOrEqual(130);
  // Collapsed by default: summary, check times, probe summary, and error are hidden.
  expect(app.texts()).not.toContain("Waiting for CI checks");
  expect(app.texts().some((t) => t.includes("Next check:"))).toBe(false);
  expect(app.texts().some((t) => t.includes("PR #1694 (open)"))).toBe(false);
  expect(app.texts()).not.toContain("Transient timeout on previous check");

  // Clicking CI link opens the checks URL directly without expanding details.
  await app.press("id:next-docked-external-wait-link");
  expect(opened).toEqual([
    "https://github.com/0xfe-project/eta/pull/1694/checks",
  ]);
  expect(app.shows("id:next-docked-external-wait-details")).toBe(false);

  // Expanding reveals full summary, timestamps, probe summary, and lastError.
  await app.press("id:next-docked-external-wait-toggle");
  await app.waitFor("id:next-docked-external-wait-details");
  expect(app.texts()).toContain("Waiting for CI checks");
  expect(app.texts().some((t) => t.includes("Next check:"))).toBe(true);
  expect(app.texts().some((t) => t.includes("Expires:"))).toBe(true);
  expect(app.texts()).toContain("PR #1694 (open) · 2 pass, 1 pending");
  expect(app.texts()).toContain("Transient timeout on previous check");

  // Collapsing hides details again.
  await app.press("id:next-docked-external-wait-toggle");
  await app.waitFor("id:next-docked-external-wait-details", { state: "gone" });

  const waitRect = app.layout("id:next-docked-external-wait")!;
  const inputRect = app.layout("id:next-docked-reply-input")!;
  expect(waitRect.y + waitRect.height).toBeLessThanOrEqual(inputRect.y);

  await app.press("id:next-docked-cancel-watch-btn");
  await app.waitUntil(() =>
    app.texts().some((t) => t.includes("tasks.cancelWatch")),
  );
  const callText = app.texts().find((t) => t.startsWith("calls:")) ?? "";
  expect(callText).toContain('tasks.cancelWatch:{"taskId":"task-wait-active"}');

  // 2. Settled (woken) & cancelled historical watches do NOT show active banners
  await app.press("id:test-open-task-wait-settled");
  await app.waitFor("text:Settled watch task");
  expect(app.shows("id:next-docked-external-wait")).toBe(false);

  await app.press("id:test-open-task-wait-cancelled");
  await app.waitFor("text:Cancelled watch task");
  expect(app.shows("id:next-docked-external-wait")).toBe(false);

  // 3. Blocked alert sits inside Zone C above reply input, not in Zone B scroll
  await app.press("id:test-open-task-blocked");
  await app.waitFor("id:next-docked-blocked");

  expect(
    app.shows("id:next-docked-composer-zone >> id:next-docked-blocked"),
  ).toBe(true);
  expect(app.shows("id:next-docked-scroll >> id:next-docked-blocked")).toBe(
    false,
  );
  // The block names the agent whose run failed (Ada, the executor), not whoever made the task.
  expect(app.texts()).toContain("Blocked · Ada · Missing API credentials");

  const blockedRect = app.layout("id:next-docked-blocked")!;
  const blockedInputRect = app.layout("id:next-docked-reply-input")!;
  expect(blockedRect.y + blockedRect.height).toBeLessThanOrEqual(
    blockedInputRect.y,
  );
});

test("NextTaskLiveRunStrip hides finished/delivered runs and only shows active runs in DockedTaskDetail and NextTaskDetailPane", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-tasks-sort-btn");

  // 1. DockedTaskDetail: in_review with completed executor run -> zero strips above input
  await app.press("id:test-open-task-in-review-delivered");
  await app.waitFor("text:Delivered review task");
  expect(app.shows("id:next-task-live-run-strips")).toBe(false);
  expect(app.shows("id:next-docked-external-wait")).toBe(false);
  expect(app.shows("id:next-docked-blocked")).toBe(false);
  expect(app.texts().some((t) => t.includes("delivered this turn"))).toBe(
    false,
  );
  expect(app.texts()).not.toContain("Stop");

  // Also check task-2 (Review auth flow) with completed executor run
  await app.press("id:next-docked-task-back");
  await app.waitFor("id:next-task-row-task-2");
  await app.press("id:next-task-row-task-2");
  await app.waitFor("text:Review auth flow");
  expect(app.shows("id:next-task-live-run-strips")).toBe(false);
  expect(app.texts().some((t) => t.includes("delivered this turn"))).toBe(
    false,
  );

  // 2. Done & cancelled tasks -> zero live-run strips
  await app.press("id:test-open-task-done-finished");
  await app.waitFor("text:Done finished task");
  expect(app.shows("id:next-task-live-run-strips")).toBe(false);

  await app.press("id:test-open-task-cancelled-finished");
  await app.waitFor("text:Cancelled finished task");
  expect(app.shows("id:next-task-live-run-strips")).toBe(false);

  // 3. Active running task -> renders live strip with Execution log & Stop
  await app.press("id:test-open-task-active-run");
  await app.waitFor("id:next-task-live-run-strips");
  expect(app.shows("id:next-task-live-run-run-live")).toBe(true);
  expect(app.shows("id:next-task-live-log-run-live")).toBe(true);
  expect(app.shows("id:next-task-live-stop-run-live")).toBe(true);
  expect(app.texts()).toContain("Ada is working");

  // 4. in_review with completed executor run + active mentioned Bo run -> only Bo's active strip shows
  await app.press("id:test-open-task-in-review-mention");
  await app.waitFor("text:Review with active mention");
  expect(app.shows("id:next-task-live-run-strips")).toBe(true);
  expect(app.shows("id:next-task-live-run-run-delivered-m")).toBe(false);
  expect(app.shows("id:next-task-live-run-run-mention")).toBe(true);
  expect(app.texts().some((t) => t.includes("delivered this turn"))).toBe(
    false,
  );

  // 5. NextTaskDetailPane parity: hides delivered in_review run, shows active running run
  await app.press("id:test-open-task-in-review-delivered");
  await app.press("id:test-mode-pane");
  await app.waitFor("id:next-task-detail-pane");
  await app.waitFor("text:Delivered review task");
  expect(app.shows("id:next-task-live-run-strips")).toBe(false);
  expect(app.texts().some((t) => t.includes("delivered this turn"))).toBe(
    false,
  );

  await app.press("id:test-open-task-active-run");
  await app.waitFor("id:next-task-live-run-run-live");
  expect(app.shows("id:next-task-live-log-run-live")).toBe(true);
  expect(app.shows("id:next-task-live-stop-run-live")).toBe(true);
});

test("section card rows sit flush against card top/bottom edges with toolbar alignment", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-tasks-toolbar");

  const toolbar = app.layout("id:next-tasks-toolbar")!;
  const needsCard = app.layout("id:next-tasks-section-taskNeedsYou-card")!;
  const needsRow = app.layout("id:next-task-row-task-2")!;
  expect(needsRow.y).toBe(needsCard.y);
  expect(needsRow.y + needsRow.height).toBe(needsCard.y + needsCard.height);
  expect(needsRow.x).toBe(needsCard.x);
  expect(needsRow.width).toBe(needsCard.width);
  expect(needsRow.x).toBe(toolbar.x);

  // Switch to Recently updated and expand Completed section
  await app.press("id:next-tasks-sort-btn");
  await app.waitFor("id:next-tasks-sort-updated");
  await app.press("id:next-tasks-sort-updated");
  await app.waitFor("id:next-tasks-updated-card");

  const updatedCard = app.layout("id:next-tasks-updated-card")!;
  const firstUpdatedRow = app.layout("id:next-task-row-task-3")!;
  const lastUpdatedRow = app.layout("id:next-task-row-task-2")!;
  expect(firstUpdatedRow.y).toBe(updatedCard.y);
  expect(lastUpdatedRow.y + lastUpdatedRow.height).toBe(
    updatedCard.y + updatedCard.height,
  );
  expect(firstUpdatedRow.x).toBe(toolbar.x);

  await app.press("id:next-tasks-done-toggle");
  await app.waitFor("id:next-tasks-done-card");
  const doneCard = app.layout("id:next-tasks-done-card")!;
  const doneRow = app.layout("id:next-task-row-task-4")!;
  expect(doneRow.y).toBe(doneCard.y);
  expect(doneRow.y + doneRow.height).toBe(doneCard.y + doneCard.height);
  expect(doneRow.x).toBe(toolbar.x);
});
