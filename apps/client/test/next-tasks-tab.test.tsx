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
  expect(texts).toContain("Needs you 1");
  expect(texts).toContain("Going 1");
  expect(texts).toContain("Waiting 1");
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
  expect(texts).not.toContain("Needs you 1");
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
