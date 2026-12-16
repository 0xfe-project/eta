import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { nextElevation, palette } from "../src/shared/theme";

const fixture = "./fixtures/next-tasks-tab.tsx";

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

function assertNoHoverJitter(
  before: Record<string, ViewLayout>,
  after: Record<string, ViewLayout>,
) {
  for (const [selector, b] of Object.entries(before)) {
    const a = after[selector];
    expect(a).not.toBeNull();
    expect(Math.abs(a!.x - b.x)).toBeLessThan(0.5);
    expect(Math.abs(a!.y - b.y)).toBeLessThan(0.5);
    expect(Math.abs(a!.width - b.width)).toBeLessThan(0.5);
    expect(Math.abs(a!.height - b.height)).toBeLessThan(0.5);
  }
}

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
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-tasks-sort-btn");

  // 1. Active external wait sits inside Zone C above reply input, not in Zone B scroll
  await app.press("id:test-open-task-wait-active");
  await app.waitFor("id:next-docked-external-wait");

  expect(
    app.shows("id:next-docked-composer-zone >> id:next-docked-external-wait"),
  ).toBe(true);
  expect(
    app.shows("id:next-docked-scroll >> id:next-docked-external-wait"),
  ).toBe(false);
  expect(app.texts()).toContain("External wait · Watching PR");
  expect(app.texts()).toContain("Waiting for CI checks");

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
  expect(app.texts()).toContain("Blocked · Missing API credentials");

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

test("aligns NextTasksTab and DockedTaskDetail outer edges to a unified 12px rail", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("id:next-tasks-toolbar");
  await app.waitFor("id:next-task-row-task-2");

  const toolbar = app.layout("id:next-tasks-toolbar")!;
  const section = app.layout("id:next-tasks-section-taskNeedsYou")!;
  const row2 = app.layout("id:next-task-row-task-2")!;
  expect(Math.abs(toolbar.x - section.x)).toBeLessThan(0.5);
  expect(Math.abs(toolbar.x - row2.x)).toBeLessThan(0.5);
  expect(
    Math.abs(toolbar.x + toolbar.width - (row2.x + row2.width)),
  ).toBeLessThan(0.5);

  await app.press("id:next-task-row-task-2");
  await app.waitFor("id:next-docked-task-detail");
  await app.waitFor("id:next-docked-goal");
  await app.waitFor("id:next-task-comment-box");

  const back = app.layout("id:next-docked-task-back")!;
  const title = app.layout("id:next-docked-title-block")!;
  const goal = app.layout("id:next-docked-goal")!;
  const composer = app.layout("id:next-task-comment-box")!;
  expect(Math.abs(back.x - title.x)).toBeLessThan(0.5);
  expect(Math.abs(goal.x - title.x)).toBeLessThan(0.5);
  expect(Math.abs(composer.x - title.x)).toBeLessThan(0.5);
  expect(Math.abs(title.x - toolbar.x - 12)).toBeLessThan(0.5);
  expect(
    Math.abs(goal.x + goal.width - (composer.x + composer.width)),
  ).toBeLessThan(0.5);
});

for (const scheme of ["light", "dark"] as const) {
  test(`Tasks list, docked rows, and inline artifact links use calm selectedSoft hover without lift or jitter (${scheme})`, async () => {
    const pal = palette(scheme);
    const el = nextElevation(pal);
    const app = await open(fixture, {
      platform: "macos",
      width: 1280,
      height: 800,
      locale: "en-US",
      colorScheme: scheme,
    });

    await app.waitFor("id:next-tasks-toolbar");
    await app.waitFor("id:next-task-row-task-1");
    await app.waitFor("id:next-task-row-task-2");

    // Resting task row is transparent on recessed and aligned to the 12px rail
    expect(
      app.viewStyle("id:next-task-row-task-2")?.backgroundColor ?? null,
    ).toBeNull();
    const toolbar = app.layout("id:next-tasks-toolbar")!;
    const row2Rest = app.layout("id:next-task-row-task-2")!;
    expect(Math.abs(toolbar.x - row2Rest.x)).toBeLessThan(0.5);
    expect(
      Math.abs(toolbar.x + toolbar.width - (row2Rest.x + row2Rest.width)),
    ).toBeLessThan(0.5);

    const listTracked = [
      "id:next-tasks-toolbar",
      "id:next-task-row-task-1",
      "id:next-task-row-task-2",
    ];
    const listBefore = Object.fromEntries(
      listTracked.map((s) => [s, app.layout(s)!]),
    );
    await app.hover("id:next-task-row-task-2");
    expect(app.viewStyle("id:next-task-row-task-2")?.backgroundColor).toBe(
      rgbaHex(pal.selectedSoft),
    );
    expect(app.viewStyle("id:next-task-row-task-2")?.backgroundColor).not.toBe(
      rgbaHex(el.card),
    );
    const listAfter = Object.fromEntries(
      listTracked.map((s) => [s, app.layout(s)!]),
    );
    assertNoHoverJitter(listBefore, listAfter);

    // Docked task detail: parent, subtask, dependency rows, and the inline artifact link
    await app.press("id:test-open-task-hover-rich");
    await app.waitFor("id:next-docked-task-detail");
    const dockedRows = [
      "id:next-docked-parent-task-1",
      "id:next-docked-subtask-task-1a",
      "id:next-docked-edge-task-3",
      "id:next-task-artifact-art-task-1",
    ] as const;
    for (const sel of dockedRows) {
      await app.waitFor(sel);
    }

    // Resting fills: all transparent; the artifact event is a plain activity line, not a card
    expect(
      app.viewStyle("id:next-docked-parent-task-1")?.backgroundColor ?? null,
    ).toBeNull();
    expect(
      app.viewStyle("id:next-docked-subtask-task-1a")?.backgroundColor ?? null,
    ).toBeNull();
    expect(
      app.viewStyle("id:next-docked-edge-task-3")?.backgroundColor ?? null,
    ).toBeNull();
    expect(
      app.viewStyle("id:next-task-artifact-art-task-1")?.backgroundColor ??
        null,
    ).toBeNull();
    expect(
      app.viewStyle("id:next-task-event-ev-art-1")?.backgroundColor ?? null,
    ).toBeNull();

    for (const target of dockedRows) {
      const before = Object.fromEntries(
        dockedRows.map((s) => [s, app.layout(s)!]),
      );
      await app.hover(target);
      expect(app.viewStyle(target)?.backgroundColor).toBe(
        rgbaHex(pal.selectedSoft),
      );
      expect(app.viewStyle(target)?.backgroundColor).not.toBe(rgbaHex(el.card));
      const after = Object.fromEntries(
        dockedRows.map((s) => [s, app.layout(s)!]),
      );
      assertNoHoverJitter(before, after);
    }
  });
}
