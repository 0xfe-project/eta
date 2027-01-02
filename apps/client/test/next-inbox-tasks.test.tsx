import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-inbox-tasks.tsx";

test("NextInboxPage previews all 5 variants, supports full actions, and jumps to Chat with docked task", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Navigate to Inbox (待处理)
  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-page");

  // All 5 variants are present in the list without decluttered chrome/counters
  expect(app.texts()).toContain("Split PR #1329 into a minimal PR?");
  expect(app.texts()).toContain("Upgrade nsh-file-dialogs to 0.9.0");
  expect(app.texts()).toContain("Windows signing verification failed");
  expect(app.texts()).toContain("nsh-file-dialogs");
  expect(app.texts()).toContain("Nightly Dependency Audit");
  expect(app.shows("id:next-inbox-total-count")).toBe(false);
  expect(app.shows("id:next-inbox-queue-stepper")).toBe(false);
  expect(app.shows("id:next-inbox-prev-btn")).toBe(false);
  expect(app.shows("id:next-inbox-next-btn")).toBe(false);
  expect(app.shows("id:next-inbox-opt-key-1")).toBe(false);
  expect(app.shows("id:next-inbox-shortcuts")).toBe(false);

  // Silent j/k keyboard navigation works without visible keycaps/stepper/footer
  await app.waitFor("id:next-inbox-question-source");
  await app.keyboard.press("j");
  await app.waitFor("id:next-inbox-review-controls");
  expect(
    app.viewStyle("id:next-inbox-row-t:task-810")!.backgroundColor,
  ).toBeTruthy();
  await app.waitFor("id:next-inbox-pr-1398");
  await app.waitFor("id:next-inbox-artifact-art-1");
  expect(app.texts()).not.toContain("交付产物");
  await app.keyboard.press("k");
  await app.waitFor("id:next-inbox-question-source");

  // Variant 1: Question shows SourceContext, reply input aligned under options (above dock), Skip button, and submits silent digit selection + comment
  expect(app.texts()).toContain("Should we split PR #1329?");
  await app.waitFor("id:next-inbox-skip-question");
  const optBox = app.layout("id:next-inbox-opt-Ask author to split")!;
  const replyBox = app.layout("id:next-inbox-reply-input")!;
  const dockBox = app.layout("id:next-inbox-triage-dock")!;
  const skipBox = app.layout("id:next-inbox-skip-question")!;
  expect(replyBox.x).toBe(optBox.x);
  expect(replyBox.width).toBe(optBox.width);
  expect(replyBox.y).toBeGreaterThan(optBox.y);
  expect(replyBox.y + replyBox.height).toBeLessThanOrEqual(dockBox.y);
  expect(skipBox.y).toBeGreaterThanOrEqual(dockBox.y);
  await app.keyboard.press("1");
  await app.type("id:next-inbox-reply-input", "Keep PRs small");
  await app.press("id:next-inbox-submit-answer");
  await app.waitFor("id:next-inbox-review-controls");

  // Variant 2: In Review task shows executor summary, PR #1398 chip, clickable artifact, right-aligned header actions (no duplicate PR button), and safe dock (no inline rework input)
  await app.waitFor("id:next-inbox-task-summary");
  await app.waitFor("id:next-inbox-pr-1398");
  await app.waitFor("id:next-inbox-artifact-art-1");
  expect(app.shows("id:next-inbox-header-pr-btn")).toBe(false);
  expect(app.shows("id:next-inbox-open-tasks-btn")).toBe(true);
  expect(app.shows("id:next-inbox-open-btn")).toBe(true);
  const barBox = app.layout("id:next-inbox-preview-bar")!;
  const openBtnBox = app.layout("id:next-inbox-open-btn")!;
  const previewBox = app.layout("id:next-inbox-preview")!;
  const reviewDockBox = app.layout("id:next-inbox-triage-dock")!;
  expect(openBtnBox.x).toBeGreaterThan(barBox.x + barBox.width / 2);
  expect(
    Math.abs(
      reviewDockBox.y +
        reviewDockBox.height -
        (previewBox.y + previewBox.height),
    ),
  ).toBeLessThanOrEqual(1);
  expect(app.shows("id:next-inbox-mark-done")).toBe(true);
  expect(app.shows("id:next-inbox-review-open-task")).toBe(true);
  expect(app.shows("id:next-inbox-review-input")).toBe(false);
  expect(app.shows("id:next-inbox-send-back")).toBe(false);

  // Variant 3: Blocked task opens rerun confirmation modal and omits inline wake/rework input
  await app.press("id:next-inbox-row-t:task-814");
  await app.waitFor("id:next-inbox-blocked-controls");
  expect(app.shows("id:next-inbox-blocked-open-task")).toBe(true);
  expect(app.shows("id:next-inbox-blocked-input")).toBe(false);
  expect(app.shows("id:next-inbox-blocked-reply")).toBe(false);
  await app.press("id:next-inbox-rerun");
  await app.waitFor("id:next-inbox-rerun-confirm-modal");
  await app.press("id:next-inbox-rerun-confirm-submit");

  // Variant 4: Captain proposal renders structured fields with resolved agent names
  await app.press("id:next-inbox-row-p:op-1");
  await app.waitFor("id:next-inbox-proposal-controls");
  expect(app.texts()).toContain("Neon, Hydrogen");
  expect(app.texts()).toContain("~/Developer/nsh-file-dialogs");

  // Variant 5: Routine alert renders full Markdown report from routines.<id>
  await app.press("id:next-inbox-row-r:r-1");
  await app.waitFor("id:next-inbox-routine-controls");
  await app.waitFor("id:next-inbox-routine-report");
  expect(app.texts()).toContain("2 outdated lockfile entries");

  // Select the In Review task item and click 打开 -> jumps to Chat with docked task
  await app.press("id:next-inbox-row-t:task-810");
  await app.waitFor("id:next-inbox-review-controls");
  await app.press("id:next-inbox-open-btn");
  await app.waitFor("id:next-chat-page");
  await app.waitFor("id:next-docked-task-detail");
  expect(app.texts()).toContain("Upgrade nsh-file-dialogs to 0.9.0");
});

test("NextTasksPage supports List/Board switching, Display Options, Detail pane, and 560px Modal", async () => {
  const opened: string[] = [];
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
    modules: {
      nsh: {
        openUrl: (url: string) => {
          opened.push(url);
          return { opened: true };
        },
      },
    },
  });

  // Navigate to Tasks (任务). The detail stays closed until a row is opened.
  await app.press("id:next-nav-tasks");
  await app.waitFor("id:next-tasks-page");
  await app.waitFor("id:next-tasks-list");
  await app.waitFor("id:next-tasks-status-tabs");
  await app.waitFor("id:next-tasks-row-task-811");
  expect(app.shows("id:next-task-detail-pane")).toBe(false);

  // Shows active tasks and real token usage (18.4k), hides done by default
  expect(app.texts()).toContain("Rebase and merge #1322");
  expect(app.texts()).toContain("18.4k");
  expect(app.texts()).not.toContain("Fix Windows setup-nsh unzip");

  await app.press("id:next-tasks-row-task-811");
  await app.waitFor("id:next-task-detail-pane");

  expect(
    app.viewStyle("id:next-tasks-row-task-811")!.backgroundColor,
  ).toBeTruthy();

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

  await app.keyboard.press("Escape");
  await app.waitFor("id:next-tasks-display-popover", { state: "gone" });

  // Open 560px Task Detail modal
  await app.press("id:next-task-detail-modal-btn");
  await app.waitFor("id:next-task-detail-modal");
  expect(app.texts()).toContain(
    "Rebase claude/logs-debugging-polish onto origin/main.",
  );
  // Shows external wait (collapsed by default with CI link), subtasks & delete/archive buttons
  await app.waitFor("id:next-modal-external-wait");
  expect(app.shows("id:next-modal-external-wait-details")).toBe(false);
  expect(app.shows("id:next-modal-cancel-watch-btn")).toBe(true);
  await app.press("id:next-modal-external-wait-link");
  expect(opened).toEqual([
    "https://github.com/0xfe-project/eta/pull/1322/checks",
  ]);
  expect(app.shows("id:next-modal-external-wait-details")).toBe(false);
  await app.press("id:next-modal-external-wait-toggle");
  await app.waitFor("id:next-modal-external-wait-details");
  expect(app.texts()).toContain("Waiting for PR #1322 CI checks");
  expect(app.texts()).toContain("PR #1322 (open) · 1 pass, 2 pending");
  expect(
    app.texts().some((t) => t.includes("queued → pending (CI started)")),
  ).toBe(true);
  await app.press("id:next-modal-external-wait-toggle");
  await app.waitFor("id:next-modal-external-wait-details", { state: "gone" });
  await app.waitFor("id:next-modal-archive");
  await app.waitFor("id:next-modal-delete");
  await app.waitFor("id:next-modal-add-subtask-btn");
  await app.waitFor("id:next-modal-add-dep-btn");

  // Delete confirmation modal
  await app.press("id:next-modal-delete");
  await app.waitFor("id:next-modal-delete-confirm");
  await app.press("id:next-modal-delete-confirm >> label:取消");
  await app.waitFor("id:next-modal-delete-confirm", { state: "gone" });
  await app.press("id:next-modal-close");

  // Detail pane: external wait (collapsed by default with CI link + expand), artifact preview, and wake: false comment toggle
  await app.waitFor("id:next-task-pane-external-wait");
  expect(app.shows("id:next-task-pane-external-wait-details")).toBe(false);
  await app.press("id:next-task-pane-external-wait-link");
  expect(opened).toEqual([
    "https://github.com/0xfe-project/eta/pull/1322/checks",
    "https://github.com/0xfe-project/eta/pull/1322/checks",
  ]);
  await app.press("id:next-task-pane-external-wait-toggle");
  await app.waitFor("id:next-task-pane-external-wait-details");
  expect(app.texts()).toContain("Waiting for PR #1322 CI checks");
  expect(app.texts()).toContain("PR #1322 (open) · 1 pass, 2 pending");
  await app.press("id:next-task-pane-external-wait-toggle");
  await app.waitFor("id:next-task-pane-external-wait-details", {
    state: "gone",
  });
  await app.waitFor("id:next-task-artifact-art-1");
  await app.press("id:next-task-detail-note-only-btn");
  expect(app.texts()).toContain("不唤醒任何人");
  await app.type("id:next-task-detail-comment-input", "Quiet note");
  await app.press("id:next-task-detail-send-btn");
  await app.waitFor("text:Quiet note");
  expect(app.texts()).toContain("仅留言");

  // Create Task modal: full fields present
  await app.press("id:next-tasks-create-btn");
  await app.waitFor("id:next-tasks-new-modal");
  await app.waitFor("id:next-create-assignee-btn");
  await app.waitFor("id:next-create-conv-btn");
  await app.waitFor("id:next-create-status-seg");
  await app.waitFor("id:next-create-workspace-seg");
  await app.waitFor("id:next-create-branch");
  await app.press("id:next-create-workspace-seg >> label:本地目录");
  expect(app.shows("id:next-create-branch")).toBe(false);
  await app.press("id:next-create-workspace-seg >> label:独立工作树");
  await app.waitFor("id:next-create-branch");
  await app.waitFor("id:next-create-parent-btn");
  await app.waitFor("id:next-create-deps-btn");
  await app.press("id:next-create-cancel");
});

test("entering Tasks does not restore a task detail opened earlier", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-page");
  await app.press("id:next-inbox-row-t:task-810");
  await app.waitFor("id:next-inbox-open-tasks-btn");
  await app.press("id:next-inbox-open-tasks-btn");
  await app.waitFor("id:next-task-detail-pane");
  expect(app.texts()).toContain("Upgrade nsh-file-dialogs to 0.9.0");

  // Already on Tasks: the sidebar entry has no id, so the detail closes.
  await app.press("id:next-nav-tasks");
  await app.waitFor("id:next-task-detail-pane", { state: "gone" });

  await app.press("id:next-nav-pending");
  await app.press("id:next-inbox-row-t:task-810");
  await app.waitFor("id:next-inbox-open-tasks-btn");
  await app.press("id:next-inbox-open-tasks-btn");
  await app.waitFor("id:next-task-detail-pane");
  await app.press("id:next-task-detail-close-btn");
  await app.waitFor("id:next-task-detail-pane", { state: "gone" });

  await app.press("id:next-nav-pending");
  await app.press("id:next-nav-tasks");
  await app.waitFor("id:next-tasks-page");
  await app.waitFor("id:next-tasks-row-task-811");
  expect(app.shows("id:next-task-detail-pane")).toBe(false);
});

test("NextTasksPage saves display prefs across reload and resets browse state", async () => {
  const opts = {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
  } as const;
  const app = await open(fixture, opts);
  await app.press("id:next-nav-tasks");
  await app.waitFor("id:next-tasks-page");
  await app.waitFor("id:next-tasks-row-task-811");

  // Search and the active status tab are for this visit only.
  await app.type("id:next-tasks-search", "Rebase");
  await app.press("id:next-tasks-tab-in_progress");

  await app.press("id:next-tasks-display-btn");
  await app.waitFor("id:next-tasks-display-popover");
  await app.press("id:next-display-show-done");
  await app.press("id:next-display-show-archived");
  await app.press("id:next-display-group-seg >> label:父任务");
  await app.press("id:next-display-prop-usage");
  await app.press("id:next-display-view-board");
  await app.waitFor("id:next-tasks-board");
  await app.keyboard.press("Escape");
  await app.waitFor("id:next-tasks-display-popover", { state: "gone" });

  await app.waitUntil(() => Boolean(app.storage()["eta.tasks.display.v1"]));
  expect(JSON.parse(app.storage()["eta.tasks.display.v1"]!)).toMatchObject({
    view: "board",
    groupBy: "parent",
    showDone: true,
    showArchived: true,
    showProps: { run: true, usage: false, time: true },
  });

  const saved = app.storage();
  app.dispose();

  const reopened = await open(fixture, { ...opts, storage: saved });
  await reopened.press("id:next-nav-tasks");
  await reopened.waitFor("id:next-tasks-page");
  await reopened.waitFor("id:next-tasks-board");
  // The old search "Rebase" and status tab are gone, so the done task is shown.
  await reopened.waitFor("id:next-board-card-task-806");
  expect(reopened.texts()).not.toContain("18.4k");

  await reopened.press("id:next-tasks-display-btn");
  await reopened.waitFor("id:next-tasks-display-popover");
  expect(
    String(reopened.accessibility("id:next-display-prop-usage")?.checked),
  ).toBe("false");
  reopened.dispose();
});

test("phone Back leaves no row highlighted in Pending or Tasks", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 390,
    height: 844,
    platform: "android",
    locale: "en-US",
  });

  for (const [tab, row, detail] of [
    ["pending", "id:next-inbox-row-t:task-810", "id:next-inbox-phone-back-bar"],
    ["tasks", "id:next-tasks-row-task-811", "id:next-tasks-phone-back-bar"],
  ] as const) {
    await app.press(`id:next-phone-tab-${tab}`);
    await app.waitFor(row);
    const resting = app.viewStyle(row)!.backgroundColor;
    await app.press(row);
    await app.waitFor(detail);
    await app.press("label:Back");
    await app.waitFor(detail, { state: "gone" });
    await app.waitFor(row);
    expect(app.accessibility(row)?.selected).toBe(true);
    expect(app.viewStyle(row)!.backgroundColor).toBe(resting);
  }
});

test("NextInboxPage shows Task #number breadcrumb and jumps directly to the task for task-origin questions", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
    platform: "web",
    storage: { mode: "task-question" },
  });

  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-page");
  await app.waitFor("id:next-inbox-row-q:q-task");
  expect(app.texts()).toContain("Hydrogen · 任务 #811 · eta");
  expect(app.texts()).not.toContain("群聊 eta › 任务 #811");
  // Header Open button jumps directly to Tasks, so the duplicate Tasks button is hidden.
  expect(app.shows("id:next-inbox-open-tasks-btn")).toBe(false);

  // 1. Open button -> Tasks page with task #811 detail pane
  await app.press("id:next-inbox-open-btn");
  await app.waitFor("id:next-tasks-page");
  await app.waitFor("id:next-task-detail-pane");
  expect(app.texts()).toContain("Rebase and merge #1322");

  // 2. Enter shortcut -> Tasks page with task #811 detail pane
  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-page");
  await app.press("id:next-inbox-row-q:q-task");
  await app.keyboard.press("enter");
  await app.waitFor("id:next-tasks-page");
  await app.waitFor("id:next-task-detail-pane");
  expect(app.texts()).toContain("Rebase and merge #1322");

  // 3. Sibling ↗ row trigger -> Tasks page with task #811 detail pane
  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-page");
  await app.press("id:next-inbox-row-q:q-task");
  await app.hover("id:next-inbox-row-q:q-task");
  await app.press("id:next-inbox-row-open-q:q-task");
  await app.waitFor("id:next-tasks-page");
  await app.waitFor("id:next-task-detail-pane");
  expect(app.texts()).toContain("Rebase and merge #1322");
});

test("phone Pending keeps the current item's actions beside Back with no second row", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 390,
    height: 844,
    platform: "web",
    locale: "zh-CN",
    storage: { mode: "no-source" },
  });
  await app.press("id:next-phone-tab-pending");

  for (const [id, actions] of [
    ["t:task-810", 2],
    ["t:task-814", 2],
    ["q:q-1", 1],
    ["r:r-1", 1],
    ["p:op-1", 0],
  ] as const) {
    await app.press(`id:next-inbox-row-${id}`);
    await app.waitFor("id:next-inbox-phone-back-bar");
    const bar = app.layout("id:next-inbox-phone-back-bar")!;
    const back = app.layout("label:返回")!;
    const tasks = app.layout("id:next-inbox-open-tasks-btn");
    const openButton = app.layout("id:next-inbox-open-btn");
    expect(app.shows("id:next-inbox-preview-bar")).toBe(false);
    expect(bar.height).toBe(44);
    expect(app.layout("id:next-inbox-preview-body")!.y).toBe(
      bar.y + bar.height,
    );
    expect(Boolean(tasks)).toBe(actions === 2);
    expect(Boolean(openButton)).toBe(actions > 0);
    let right = back.x + back.width;
    for (const button of [tasks, openButton]) {
      if (!button) continue;
      expect(button.x).toBeGreaterThan(right);
      expect(button.y).toBe(back.y);
      expect(button.height).toBe(44);
      expect(button.width).toBeGreaterThanOrEqual(44);
      right = button.x + button.width;
    }
    if (openButton) expect(right).toBe(bar.x + bar.width - 8);
    if (id === "t:task-810") {
      expect(app.shows("id:next-inbox-open-tasks-btn >> text:任务页")).toBe(
        true,
      );
      expect(app.shows("id:next-inbox-open-btn >> text:打开")).toBe(true);
      await app.waitFor("id:next-inbox-pr-1398");
      await app.waitFor("id:next-inbox-mark-done");
    }
    await app.press("label:返回");
    await app.waitFor("id:next-inbox-list");
  }
});

test("narrow phone task shortcuts stay separate and open the same task at large text sizes", async () => {
  for (const fontScale of [1, 2]) {
    const app = await open(fixture, {
      reducedMotion: true,
      width: 320,
      height: 640,
      platform: "android",
      locale: "en-US",
      fontScale,
    });
    await app.press("id:next-phone-tab-pending");
    await app.press("id:next-inbox-row-t:task-810");
    await app.waitFor("id:next-inbox-open-btn");
    const back = app.layout("label:Back")!;
    const tasks = app.layout("id:next-inbox-open-tasks-btn")!;
    const openButton = app.layout("id:next-inbox-open-btn")!;
    expect(tasks.x).toBeGreaterThan(back.x + back.width);
    expect(openButton.x).toBeGreaterThan(tasks.x + tasks.width);
    expect(openButton.x + openButton.width).toBeLessThanOrEqual(320);
    expect(tasks.y).toBe(back.y);
    expect(openButton.y).toBe(back.y);
    expect(app.shows("id:next-inbox-open-tasks-btn >> text:Tasks")).toBe(
      fontScale === 1,
    );
    expect(app.shows("id:next-inbox-open-btn >> text:Open")).toBe(
      fontScale === 1,
    );

    await app.press("id:next-inbox-open-tasks-btn");
    await app.waitFor("id:next-task-detail-pane");
    expect(app.texts()).toContain("#810");
    await app.press("id:next-phone-tab-pending");
    await app.press("id:next-inbox-row-t:task-810");
    await app.press("id:next-inbox-open-btn");
    await app.waitFor("id:next-chat-page");
    await app.press("id:next-chat-rail-toggle");
    await app.waitFor("id:next-docked-task-detail");
    expect(app.texts()).toContain("Upgrade nsh-file-dialogs to 0.9.0");
    app.dispose();
  }
});

test("tablet task previews drop the quick-open bar but keep Back, the dock and question links", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 768,
    height: 900,
    locale: "en-US",
    storage: { mode: "task-question" },
    modules: { "nsh-extra": { "Share.available": () => true } },
  });
  await app.press("id:next-nav-pending");
  await app.press("id:next-inbox-row-t:task-810");
  await app.waitFor("id:next-inbox-pr-1398");
  expect(app.shows("id:next-inbox-preview-bar")).toBe(false);
  expect(app.shows("id:next-inbox-phone-back-bar")).toBe(true);
  expect(app.shows("id:next-inbox-mark-done")).toBe(true);
  expect(app.shows("id:next-inbox-review-open-task")).toBe(true);
  expect(app.shows("id:next-inbox-share-task")).toBe(true);

  await app.press("label:Back");
  await app.press("id:next-inbox-row-q:q-task");
  await app.waitFor("id:next-inbox-open-btn");
  expect(app.shows("id:next-inbox-open-tasks-btn")).toBe(false);

  await app.setViewport(390, 844);
  await app.press("id:next-inbox-row-t:task-810");
  await app.waitFor("id:next-inbox-open-tasks-btn");
  expect(app.shows("id:next-inbox-open-btn")).toBe(true);
});

test("in a narrow window the buttons under a blocked task stay on the screen", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 768,
    height: 800,
    locale: "en-US",
  });
  await app.press("id:next-nav-pending");
  await app.waitFor("text:Windows signing verification failed");
  await app.press("text:Windows signing verification failed");
  await app.waitFor("id:next-inbox-rerun");
  expect(app.shows("id:next-inbox-preview-bar")).toBe(false);
  expect(app.shows("id:next-inbox-blocked-open-task")).toBe(true);
  const rerun = app.layout("id:next-inbox-rerun")!;
  expect(rerun.x + rerun.width).toBeLessThan(769);
});
