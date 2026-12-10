import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-inbox-tasks.tsx";

test("NextInboxPage previews all 5 variants and jumps to Chat with docked task", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Navigate to Inbox (待处理)
  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-page");

  // All 5 variants are present in the list
  expect(app.texts()).toContain("Split PR #1329 into a minimal PR?");
  expect(app.texts()).toContain("Upgrade nsh-file-dialogs to 0.9.0");
  expect(app.texts()).toContain("Windows signing verification failed");
  expect(app.texts()).toContain("nsh-file-dialogs");
  expect(app.texts()).toContain("Nightly Dependency Audit");

  // Select the In Review task item and click 打开 -> jumps to Chat with docked task
  await app.press("id:next-inbox-row-t:task-810");
  await app.waitFor("id:next-inbox-review-controls");
  await app.press("id:next-inbox-open-btn");
  await app.waitFor("id:next-chat-page");
  await app.waitFor("id:next-docked-task-detail");
  expect(app.texts()).toContain("Upgrade nsh-file-dialogs to 0.9.0");
});

test("NextTasksPage supports List/Board switching, Display Options, Detail pane, and 560px Modal", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Navigate to Tasks (任务)
  await app.press("id:next-nav-tasks");
  await app.waitFor("id:next-tasks-page");
  await app.waitFor("id:next-tasks-list");
  await app.waitFor("id:next-tasks-status-tabs");
  await app.waitFor("id:next-task-detail-pane");

  // Shows active tasks and real token usage (18.4k), hides done by default
  expect(app.texts()).toContain("Rebase and merge #1322");
  expect(app.texts()).toContain("18.4k");
  expect(app.texts()).not.toContain("Fix Windows setup-nsh unzip");

  // Open Display Options popover, toggle Show completed, and switch to Kanban Board
  await app.press("id:next-tasks-display-btn");
  await app.waitFor("id:next-tasks-display-popover");
  await app.press("id:next-display-show-done");
  await app.waitFor("text:Fix Windows setup-nsh unzip");

  // Switch to Board view -> status tabs hidden, board lanes shown
  await app.press("id:next-display-view-board");
  await app.waitFor("id:next-tasks-board");
  await app.waitFor("id:next-board-col-in_progress");
  await app.waitFor("id:next-board-col-done");

  // Open 560px Task Detail modal
  await app.press("id:next-task-detail-modal-btn");
  await app.waitFor("id:next-task-detail-modal");
  expect(app.texts()).toContain(
    "Rebase claude/logs-debugging-polish onto origin/main.",
  );
  expect(app.texts()).toContain("/tmp/worktree-811");
  await app.press("id:next-modal-close");
});
