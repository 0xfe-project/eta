import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-tasks-inbox-stack4.tsx";

function recordedCalls(app: Awaited<ReturnType<typeof open>>) {
  const raw = app.texts().find((t) => t.startsWith("calls:"));
  return raw
    ? (JSON.parse(raw.slice("calls:".length)) as {
        target: string;
        action: string;
        args: Record<string, unknown>;
      }[])
    : [];
}

test("NextTasksPage supports Plan DAG view, Board drag-and-drop -> TaskRunConfirm, Return modal, Usage section, and subtask Plan subgraph", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
  });

  await app.press("id:next-nav-tasks");
  await app.waitFor("id:next-tasks-page");

  // 1. Switch to Plan DAG view via Display popover and close popover, then verify Plan frames & controls.
  await app.press("id:next-tasks-display-btn");
  await app.waitFor("id:next-display-view-plan");
  await app.press("id:next-display-view-plan");
  await app.press("id:next-tasks-display-btn");
  await app.waitFor("id:next-tasks-plan");
  expect(app.shows("id:next-plan-legend")).toBe(true);
  expect(app.shows("id:next-plan-parent-task-800")).toBe(true);
  expect(app.shows("id:next-plan-chain-task-806")).toBe(true);
  expect(app.shows("id:next-plan-completed-toggle")).toBe(true);

  // Completed chain is collapsed by default and reveals when toggled.
  expect(app.shows("id:next-plan-node-task-791")).toBe(false);
  await app.press("id:next-plan-completed-toggle");
  await app.waitFor("id:next-plan-node-task-791");

  // Add dependency fallback modal via handle tap calls tasks.addDependency.
  await app.press("id:next-plan-handle-task-801");
  await app.waitFor("id:next-plan-add-dep-modal");
  await app.press("id:next-plan-dep-candidate-task-803");
  await app.waitUntil(() =>
    recordedCalls(app).some(
      (c) =>
        c.target === "tasks" &&
        c.action === "addDependency" &&
        c.args.taskId === "task-803" &&
        c.args.dependsOn === "task-801",
    ),
  );

  // Add a step at the end pre-populates dependsOn and opens CreateTaskModal.
  await app.press("id:next-plan-parent-task-800 >> id:next-plan-add-step-tile");
  await app.waitFor("id:next-tasks-new-modal");
  await app.press("id:next-create-cancel");

  // 2. Switch to Board view and test drag-and-drop -> TaskRunConfirm.
  await app.press("id:next-tasks-display-btn");
  await app.waitFor("id:next-display-view-board");
  await app.press("id:next-display-view-board");
  await app.press("id:next-tasks-display-btn");
  await app.waitFor("id:next-tasks-board");

  // Parent task card cannot be dragged across columns.
  const parentCard = app.layout("id:next-board-card-task-800")!;
  const reviewCol = app.layout("id:next-board-col-in_review")!;
  await app.drag("id:next-board-card-task-800", {
    x:
      reviewCol.x + reviewCol.width / 2 - (parentCard.x + parentCard.width / 2),
    y: reviewCol.y + 80 - (parentCard.y + parentCard.height / 2),
  });
  expect(
    recordedCalls(app).some(
      (c) =>
        c.target === "tasks" &&
        c.action === "update" &&
        c.args.taskId === "task-800",
    ),
  ).toBe(false);

  // Leaf task-805 dragged from To do -> In progress checks moveAnswer -> opens TaskRunConfirm.
  const leafCard = app.layout("id:next-board-card-task-805")!;
  const progressCol = app.layout("id:next-board-col-in_progress")!;
  await app.drag("id:next-board-card-task-805", {
    x:
      progressCol.x + progressCol.width / 2 - (leafCard.x + leafCard.width / 2),
    y: progressCol.y + 80 - (leafCard.y + leafCard.height / 2),
  });
  await app.waitFor("id:next-task-run-confirm-modal");
  await app.press("id:next-run-confirm-opt-start");
  await app.press("id:next-task-run-confirm-submit");
  await app.waitUntil(() =>
    recordedCalls(app).some(
      (c) =>
        c.target === "tasks" &&
        c.action === "update" &&
        c.args.taskId === "task-805" &&
        c.args.status === "in_progress" &&
        c.args.start === true,
    ),
  );

  // 3. Return/Rework modal on in_review task-802 posts comment + updates status to in_progress.
  await app.press("id:next-board-card-task-802");
  await app.waitFor("id:next-task-detail-return-btn");
  expect(app.layout("id:next-task-detail-pane")!.height).toBeGreaterThan(600);
  await app.press("id:next-task-detail-return-btn");
  await app.waitFor("id:next-task-return-modal");
  await app.type("id:next-task-return-input", "Fix dark border contrast");
  await app.press("id:next-task-return-submit");
  await app.waitUntil(
    () =>
      recordedCalls(app).some(
        (c) =>
          c.target === "tasks" &&
          c.action === "comment" &&
          c.args.taskId === "task-802" &&
          c.args.body === "Fix dark border contrast",
      ) &&
      recordedCalls(app).some(
        (c) =>
          c.target === "tasks" &&
          c.action === "update" &&
          c.args.taskId === "task-802" &&
          c.args.status === "in_progress" &&
          c.args.start === true,
      ),
  );

  // 4. Parent TaskDetailModal renders Subtask Plan subgraph + Usage breakdown with folded >3 runs.
  await app.press("id:next-board-card-task-800");
  await app.waitFor("id:next-task-detail-modal-btn");
  await app.press("id:next-task-detail-modal-btn");
  await app.waitFor("id:next-task-detail-modal");
  expect(app.shows("id:next-task-modal-plan-subgraph")).toBe(true);
  expect(app.shows("id:next-task-usage-section")).toBe(true);
  expect(app.shows("id:next-usage-models")).toBe(true);
  expect(app.shows("id:next-usage-folded-task-801")).toBe(true);
  await app.press("id:next-usage-folded-task-801");
  await app.waitFor("id:next-usage-run-run-801-4");
  await app.press("id:next-modal-close");
});

test("NextInboxPage restores ↑↓/1-9/Cmd+Enter triage, modal key guard, and preserves Automation routineId + runId deep-link", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-page");
  await app.waitFor("id:next-inbox-opt-2px inset ring");
  expect(app.shows("id:next-inbox-opt-key-1")).toBe(false);
  expect(app.shows("id:next-inbox-shortcuts")).toBe(false);
  expect(app.shows("id:next-inbox-queue-stepper")).toBe(false);
  expect(app.shows("id:next-inbox-total-count")).toBe(false);

  // Order: [q-1 (1m), #802 review (3m), #806 blocked (5m), Nightly Parity Check (7m)].
  // Move selection down with j/ArrowDown -> shows task-806 blocked controls, k/ArrowUp returns to q-1.
  await app.keyboard.press("j");
  await app.keyboard.press("down");
  await app.waitFor("id:next-inbox-rerun");

  // While NextTaskRunConfirm modal is open, ArrowDown must not navigate the underlying Inbox list.
  await app.press("id:next-inbox-rerun");
  await app.waitFor("id:next-inbox-rerun-confirm-modal");
  await app.keyboard.press("down");
  expect(app.shows("id:next-inbox-rerun-confirm-modal")).toBe(true);
  await app.press("id:next-run-confirm-cancel");

  // Move back up to question q-1, toggle option 1 via digit key, submit via mod+enter.
  await app.keyboard.press("k");
  await app.keyboard.press("up");
  await app.waitFor("id:next-inbox-opt-2px inset ring");
  await app.keyboard.press("1");
  await app.keyboard.press("mod+enter");
  await app.waitUntil(() =>
    recordedCalls(app).some(
      (c) => c.target === "inbox" && c.action === "answer",
    ),
  );

  // Move down to Routine failure item (now 3rd after #802 and #806) and press Enter -> ReportReaderModal on run-latest-fail.
  await app.keyboard.press("down");
  await app.keyboard.press("down");
  await app.waitFor("id:next-inbox-routine-controls");
  await app.keyboard.press("enter");

  await app.waitFor("id:next-automations-page");
  await app.waitUntil(() =>
    app
      .texts()
      .some((txt) =>
        txt.includes("Regression check failed on dark theme contrast"),
      ),
  );
  expect(
    app.texts().some((txt) => txt.includes("Everything passed yesterday")),
  ).toBe(false);
});
