import type {
  BoardTaskView,
  InteractionView,
  RoutineSummary,
  TaskDependencyView,
  TaskRunUsage,
  TaskUsageView,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  buildInboxItems,
  resolveRoutineDeepLink,
  stepInboxSelection,
} from "../src/shared/inbox-items";
import { hitTestDropZone } from "../src/shared/task-drag";
import { canDragBoardTask } from "../src/shared/task-facts";
import {
  buildPlanEdgesSvgUri,
  buildPlanGraph,
  collectParentSubtasks,
  computePlanGeometry,
  groupPlanTasks,
  lastPlanStepIds,
  planStepsRemaining,
} from "../src/shared/task-plan";
import {
  confirmNextTaskMove,
  confirmNextTaskRerun,
  pendingTaskRunConfirm,
  resolveTaskRunConfirm,
  taskMoveCauseKey,
} from "../src/shared/task-run-confirm";
import {
  foldSubtaskUsageRuns,
  formatRunDuration,
  formatRunModelLabel,
  normalizeUsageView,
  ownOnlyUsageView,
  reportedUsageModels,
  runAverageOutputRate,
  runDurationMs,
} from "../src/shared/task-usage";

const now = Date.now();

function depEdge(
  prereq: BoardTaskView,
  requireDone = false,
): TaskDependencyView {
  const done =
    prereq.status === "done" || (!requireDone && prereq.status === "in_review");
  return {
    taskId: prereq.id,
    number: prereq.number,
    title: prereq.title,
    status: prereq.status,
    requireDone,
    state:
      prereq.status === "cancelled"
        ? "cancelled"
        : done
          ? "resolved"
          : "waiting",
  };
}

function makeTask(overrides: Partial<BoardTaskView> = {}): BoardTaskView {
  return {
    id: "t-1",
    number: 1,
    title: "Task",
    status: "todo",
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-1",
    runStatus: null,
    runStartedAt: null,
    comments: 0,
    createdAt: now - 60_000,
    updatedAt: now - 10_000,
    ...overrides,
  };
}

test("shared/task-plan builds layered DAGs, critical paths, parent & standalone groups, geometry, and Bezier SVG URIs", () => {
  const parent = makeTask({ id: "p-1", number: 100, title: "Epic" });
  const sub1 = makeTask({
    id: "s-1",
    number: 101,
    parentId: "p-1",
    status: "done",
  });
  const sub2 = makeTask({
    id: "s-2",
    number: 102,
    parentId: "p-1",
    status: "in_review",
    dependsOn: [depEdge(sub1)],
  });
  const sub3 = makeTask({
    id: "s-3",
    number: 103,
    parentId: "p-1",
    status: "todo",
    dependsOn: [depEdge(sub2, true)],
  });
  const subCancel = makeTask({
    id: "s-c",
    number: 104,
    parentId: "p-1",
    status: "cancelled",
  });

  const chainA = makeTask({ id: "c-1", number: 201, status: "done" });
  const chainB = makeTask({
    id: "c-2",
    number: 202,
    status: "in_progress",
    dependsOn: [depEdge(chainA)],
  });
  const doneChain1 = makeTask({ id: "d-1", number: 50, status: "done" });
  const doneChain2 = makeTask({
    id: "d-2",
    number: 51,
    status: "done",
    dependsOn: [depEdge(doneChain1)],
  });

  const all = [
    parent,
    sub1,
    sub2,
    sub3,
    subCancel,
    chainA,
    chainB,
    doneChain1,
    doneChain2,
  ];
  expect(collectParentSubtasks("p-1", all).map((t) => t.id)).toEqual([
    "s-1",
    "s-2",
    "s-3",
    "s-c",
  ]);

  const grouped = groupPlanTasks(all);
  expect(grouped.activeParents).toHaveLength(1);
  expect(grouped.activeParents[0]!.parent.id).toBe("p-1");
  expect(grouped.activeParents[0]!.remainingSteps).toBe(2);
  expect(grouped.activeChains).toHaveLength(1);
  expect(grouped.completedChains).toHaveLength(1);

  const graph = buildPlanGraph([sub1, sub2, sub3, subCancel]);
  expect(graph.columns.map((col) => col.map((t) => t.id))).toEqual([
    ["s-1"],
    ["s-2"],
    ["s-3"],
  ]);
  expect(lastPlanStepIds(graph)).toEqual(["s-3"]);
  expect(planStepsRemaining(graph)).toBe(2);

  const geom = computePlanGeometry(
    graph,
    {
      left: 12,
      cardsTop: 28,
      cardWidth: 248,
      cardHeight: 56,
      columnGap: 32,
      rowGap: 8,
      tileHeight: 40,
    },
    { includeAddStepTile: true },
  );
  expect(geom.nodes).toHaveLength(3);
  expect(geom.edges).toHaveLength(2);
  expect(geom.addStepTile?.x).toBe(geom.columnXs[2]);
  expect(geom.edges[0]!.d.startsWith("M ")).toBe(true);

  const svgUri = buildPlanEdgesSvgUri({
    width: geom.width,
    height: geom.height,
    edges: geom.edges.map((edge) => ({
      d: edge.d,
      stroke: "#111111",
      strokeWidth: 2,
      opacity: 0.9,
    })),
    draft: { sx: 100, sy: 50, tx: 220, ty: 90, stroke: "#006cb5" },
  });
  expect(svgUri.startsWith("data:image/svg+xml;utf8,")).toBe(true);
  expect(decodeURIComponent(svgUri)).toContain("<path d=");
});

test("shared/task-drag hit-tests bounds rectangles and shared/task-facts enforces board draggability", () => {
  const zones = [
    { key: "todo", rect: { x: 10, y: 20, width: 200, height: 400 } },
    { key: "in_progress", rect: { x: 220, y: 20, width: 200, height: 400 } },
  ];
  expect(hitTestDropZone({ x: 50, y: 100 }, zones)).toBe("todo");
  expect(hitTestDropZone({ x: 300, y: 100 }, zones)).toBe("in_progress");
  expect(hitTestDropZone({ x: 215, y: 100 }, zones)).toBeNull();

  const parent = makeTask({ id: "parent" });
  const child = makeTask({ id: "child", parentId: "parent" });
  const archived = makeTask({ id: "arch", archivedAt: now });
  const regular = makeTask({ id: "reg" });
  const all = [parent, child, archived, regular];

  expect(canDragBoardTask(regular, all)).toBe(true);
  expect(canDragBoardTask(child, all)).toBe(true);
  expect(canDragBoardTask(parent, all)).toBe(false);
  expect(canDragBoardTask(archived, all)).toBe(false);
});

test("shared/task-usage normalizes zero tokens, filters own runs, computes rates, and folds >3 subtask runs", () => {
  const mkRun = (id: string, taskId: string, out = 200): TaskRunUsage => ({
    runId: id,
    taskId,
    agentId: "neon",
    mentioned: false,
    status: "completed",
    startedAt: 1000,
    finishedAt: 5000,
    tokens: {
      input: 400,
      output: out,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: null,
      total: 400 + out,
    },
    models: [
      {
        provider: "anthropic",
        model: "claude-sonnet-4",
        tokens: {
          input: 400,
          output: out,
          cacheRead: 0,
          cacheWrite: 0,
          reasoning: null,
          total: 400 + out,
        },
      },
    ],
  });

  const view: TaskUsageView = {
    taskId: "p-1",
    includesSubtasks: true,
    taskIds: ["p-1", "s-1"],
    totals: {
      tokens: {
        input: 800,
        output: 400,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: null,
        total: 1200,
      },
      runs: 5,
      runsWithoutData: 0,
    },
    models: [
      {
        provider: "anthropic",
        model: "claude-sonnet-4",
        tokens: {
          input: 800,
          output: 400,
          cacheRead: 0,
          cacheWrite: 0,
          reasoning: null,
          total: 1200,
        },
        runs: 5,
        runsWithoutData: 0,
      },
      {
        provider: "openai",
        model: "empty-model",
        tokens: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          reasoning: null,
          total: 0,
        },
        runs: 1,
        runsWithoutData: 1,
      },
    ],
    runs: [
      mkRun("r-own", "p-1", 200),
      mkRun("r-s1", "s-1", 100),
      mkRun("r-s2", "s-1", 100),
      mkRun("r-s3", "s-1", 100),
      mkRun("r-s4", "s-1", 100),
    ],
  };

  const normalized = normalizeUsageView(view);
  expect(reportedUsageModels(normalized).map((m) => m.model)).toEqual([
    "claude-sonnet-4",
  ]);
  const own = ownOnlyUsageView(normalized, "p-1");
  expect(own.runs).toHaveLength(1);
  expect(own.totals.tokens?.total).toBe(600);

  expect(runDurationMs(mkRun("x", "p-1"))).toBe(4000);
  expect(formatRunDuration(65_000)).toBe("1m 05s");
  expect(runAverageOutputRate(mkRun("x", "p-1", 200))).toBe(50);
  expect(formatRunModelLabel(mkRun("x", "p-1"))).toBe("claude-sonnet-4");

  const folded = foldSubtaskUsageRuns(normalized.runs, true, []);
  expect(folded).toHaveLength(2);
  expect(folded[1]!.folded).toHaveLength(4);
  expect(foldSubtaskUsageRuns(normalized.runs, true, ["s-1"])).toHaveLength(5);
});

test("shared/task-run-confirm checks tasks.moveAnswer, resolves choices, and maps causes", async () => {
  expect(taskMoveCauseKey("run_would_start")).toBe("moveWouldStart");
  expect(taskMoveCauseKey("run_going")).toBe("moveCauseRunGoing");

  const plainHost = {
    can: () => true,
    call: async <T>() =>
      ({
        answer: { ambiguous: false, choices: [], causes: [], stopsRuns: false },
      }) as T,
  };
  const plainRes = await confirmNextTaskMove({
    host: plainHost,
    task: makeTask(),
    targetStatus: "todo",
    targetStatusLabel: "To do",
    executorName: "Neon",
  });
  expect(plainRes).toEqual({ confirmed: true, choices: {} });

  const ambiguousHost = {
    can: () => true,
    call: async <T>() =>
      ({
        answer: {
          ambiguous: true,
          choices: ["start"],
          causes: ["run_would_start"],
          stopsRuns: false,
        },
      }) as T,
  };
  const pendingMove = confirmNextTaskMove({
    host: ambiguousHost,
    task: makeTask({ id: "t-amb", number: 42 }),
    targetStatus: "in_progress",
    targetStatusLabel: "In progress",
    executorName: "Neon",
  });
  await Promise.resolve();
  expect(pendingTaskRunConfirm()?.kind).toBe("move");
  resolveTaskRunConfirm({ confirmed: true, choices: { start: true } });
  expect(await pendingMove).toEqual({
    confirmed: true,
    choices: { start: true },
  });

  const pendingRerun = confirmNextTaskRerun({
    task: makeTask({ id: "t-rer", number: 43 }),
    executorName: "Neon",
  });
  expect(pendingTaskRunConfirm()?.kind).toBe("rerun");
  resolveTaskRunConfirm({ confirmed: false, choices: {} });
  expect(await pendingRerun).toBe(false);
});

test("shared/inbox-items steps selection safely and resolves routineId + runId deep links", () => {
  const question: InteractionView = {
    id: "q-1",
    sessionId: "sess-neon",
    questionId: "tool-1",
    conversationId: "conv-1",
    replyId: "msg-1",
    agentId: "neon",
    prompt: "Confirm?",
    options: ["Yes", "No"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: now - 5_000,
    updatedAt: now - 1_000,
  };
  const routine: RoutineSummary = {
    id: "rt-9",
    name: "Nightly Parity",
    schedule: null,
    timezone: "UTC",
    enabled: true,
    nextRunAt: null,
    revising: false,
    unseenReports: 0,
    unseenFailures: 1,
    createdAt: now - 20_000,
    updatedAt: now - 2_000,
    runs: [
      {
        id: "run-fail-9",
        routineId: "rt-9",
        sessionId: null,
        startedBy: "schedule",
        status: "failed",
        title: "Failed",
        startedAt: now - 2_000,
        finishedAt: now - 1_000,
      },
      {
        id: "run-old",
        routineId: "rt-9",
        sessionId: null,
        startedBy: "schedule",
        status: "sent",
        title: "OK",
        startedAt: now - 10_000,
        finishedAt: now - 9_000,
      },
    ],
  };

  const items = buildInboxItems({
    pending: [question],
    tasks: [],
    operations: [],
    routines: [routine],
  });
  expect(items).toHaveLength(2);
  expect(stepInboxSelection(items, items[0]!.id, 1)).toBe(items[1]!.id);
  expect(stepInboxSelection(items, items[1]!.id, 1)).toBe(items[1]!.id);
  expect(stepInboxSelection(items, items[1]!.id, -1)).toBe(items[0]!.id);
  expect(stepInboxSelection([], undefined, 1)).toBeUndefined();

  expect(resolveRoutineDeepLink(items[0])).toBeNull();
  expect(resolveRoutineDeepLink(items[1])).toEqual({
    routineId: "rt-9",
    runId: "run-fail-9",
  });
});
