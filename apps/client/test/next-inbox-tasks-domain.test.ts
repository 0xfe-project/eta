import type {
  BoardTaskView,
  CaptainOperationView,
  InteractionView,
  RoutineSummary,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { buildInboxItems, filterInboxItems } from "../src/shared/inbox-items";
import {
  boardExecutorIds,
  buildBoardColumns,
  filterBoardTasks,
  formatCompactTokens,
  formatTaskUsage,
  groupBoardTasks,
  taskRunTag,
} from "../src/shared/task-facts";

const now = Date.now();

function makeTask(overrides: Partial<BoardTaskView> = {}): BoardTaskView {
  return {
    id: "t-1",
    number: 811,
    title: "Rebase and merge PR #1322",
    status: "in_progress",
    createdBy: { kind: "agent", agentId: "hydrogen" },
    assigneeAgentId: "hydrogen",
    conversationId: "conv-eta",
    runStatus: "running",
    runStartedAt: now - 180_000,
    comments: 2,
    createdAt: now - 600_000,
    updatedAt: now - 30_000,
    ...overrides,
  };
}

test("shared/task-facts formats real token counts without fabricating currency", () => {
  expect(formatCompactTokens(512)).toBe("512");
  expect(formatCompactTokens(18_420)).toBe("18.4k");
  expect(formatCompactTokens(2_431_906)).toBe("2.4M");

  const withUsage = makeTask({
    usage: {
      tokens: {
        input: 12_000,
        output: 6_400,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: null,
        total: 18_400,
      },
      model: "claude-sonnet-4",
      models: 1,
      runs: 1,
      runsWithoutData: 0,
      liveSessionId: null,
    },
  });
  expect(formatTaskUsage(withUsage)).toBe("18.4k");
  expect(formatTaskUsage(makeTask())).toBe("");
});

test("shared/task-facts filters, groups by status & parent, and builds board columns", () => {
  const parent = makeTask({
    id: "t-parent",
    number: 800,
    title: "nsh 0.9 upgrade",
    status: "in_progress",
    updatedAt: now - 10_000,
  });
  const child = makeTask({
    id: "t-child",
    number: 810,
    title: "Upgrade nsh-file-dialogs",
    status: "in_review",
    parentId: "t-parent",
    assigneeAgentId: "neon",
    runStatus: null,
    updatedAt: now - 20_000,
  });
  const blocked = makeTask({
    id: "t-blocked",
    number: 814,
    title: "Windows signing failed",
    status: "blocked",
    runStatus: "failed",
    updatedAt: now - 40_000,
  });
  const done = makeTask({
    id: "t-done",
    number: 806,
    title: "Fix Windows setup-nsh",
    status: "done",
    runStatus: "completed",
    updatedAt: now - 100_000,
  });
  const all = [parent, child, blocked, done];

  const defaultVisible = filterBoardTasks(all, {
    filter: "all",
    showDone: false,
    agentId: "",
    query: "",
  });
  expect(defaultVisible.map((t) => t.id)).toEqual([
    "t-parent",
    "t-child",
    "t-blocked",
  ]);

  const byAgent = filterBoardTasks(all, {
    filter: "all",
    showDone: true,
    agentId: "neon",
    query: "",
  });
  expect(byAgent.map((t) => t.id)).toEqual(["t-child"]);

  const byQuery = filterBoardTasks(all, {
    filter: "all",
    showDone: true,
    agentId: "",
    query: "#814",
  });
  expect(byQuery.map((t) => t.id)).toEqual(["t-blocked"]);

  const statusGroups = groupBoardTasks(
    defaultVisible,
    all,
    "status",
    "Standalone",
  );
  expect(statusGroups.map((g) => g.key)).toEqual([
    "in_progress",
    "in_review",
    "blocked",
  ]);

  const parentGroups = groupBoardTasks(
    defaultVisible,
    all,
    "parent",
    "Standalone",
  );
  expect(parentGroups.map((g) => g.label)).toContain("#800 nsh 0.9 upgrade");
  expect(parentGroups.map((g) => g.label)).toContain("Standalone");

  expect(buildBoardColumns(defaultVisible, false).map((c) => c.key)).toEqual([
    "todo",
    "in_progress",
    "in_review",
    "blocked",
    "backlog",
    "cancelled",
  ]);
  expect(buildBoardColumns(all, true).map((c) => c.key)).toEqual([
    "todo",
    "in_progress",
    "in_review",
    "blocked",
    "done",
    "backlog",
    "cancelled",
  ]);

  expect(boardExecutorIds(all)).toEqual(["hydrogen", "neon"]);
  expect(taskRunTag(blocked)?.tone).toBe("err");
  expect(taskRunTag(parent)?.tone).toBe("live");
});

test("shared/inbox-items aggregates all 5 real variants and filters by category", () => {
  const question: InteractionView = {
    id: "q-1",
    sessionId: "s-1",
    questionId: "tool-1",
    agentId: "neon",
    conversationId: "conv-eta",
    replyId: null,
    prompt: "Split PR #1329?",
    options: ["Yes", "No"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: now - 10_000,
    updatedAt: now - 10_000,
  };
  const reviewTask = makeTask({
    id: "t-rev",
    number: 810,
    status: "in_review",
    updatedAt: now - 20_000,
  });
  const blockedTask = makeTask({
    id: "t-blk",
    number: 814,
    status: "blocked",
    updatedAt: now - 30_000,
  });
  const proposal: CaptainOperationView = {
    id: "op-1",
    kind: "create_group",
    actorAgentId: null,
    status: "pending",
    requiresApproval: true,
    payload: { name: "nsh-file-dialogs", originConversationId: "conv-eta" },
    result: null,
    error: null,
    createdAt: now - 40_000,
    updatedAt: now - 40_000,
  };
  const routine: RoutineSummary = {
    id: "r-1",
    name: "Nightly Audit",
    schedule: null,
    timezone: "UTC",
    enabled: true,
    nextRunAt: null,
    revising: false,
    unseenReports: 0,
    unseenFailures: 1,
    createdAt: now - 80_000,
    updatedAt: now - 50_000,
    runs: [],
  };

  const items = buildInboxItems({
    pending: [question],
    tasks: [reviewTask, blockedTask, makeTask({ id: "t-ok", status: "todo" })],
    operations: [proposal],
    routines: [routine],
  });

  expect(items.map((i) => i.variant)).toEqual([
    "question",
    "review",
    "blocked",
    "proposal",
    "routine",
  ]);
  expect(filterInboxItems(items, "question")).toHaveLength(1);
  expect(filterInboxItems(items, "task")).toHaveLength(2);
  expect(filterInboxItems(items, "proposal")).toHaveLength(1);
  expect(filterInboxItems(items, "routine")).toHaveLength(1);
});
