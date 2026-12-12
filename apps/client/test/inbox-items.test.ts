import type {
  BoardTaskView,
  CaptainOperationView,
  InteractionView,
  MessageView,
  RoutineSummary,
  TaskActivityView,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  collectPendingChatDecisions,
  findStreamEntryIndex,
  operationForProposalMessage,
} from "../src/shared/chat-decisions";
import { foldConsecutiveAgentCards } from "../src/shared/chat-timeline";
import {
  buildInboxItems,
  buildQuestionResponse,
  countInboxGroups,
  extractProposalFields,
  extractPullRequests,
  extractRecentTaskActivity,
  extractTaskSummaryComment,
  filterInboxItems,
  isTaskWaitingOnCancelled,
  latestAttentionRun,
  proposalDisplayTitle,
  proposalKindKey,
  recentAttentionRuns,
  resolveInboxSelection,
  taskMoveNeedsConfirm,
  taskMoveOptions,
  toggleQuestionOption,
} from "../src/shared/inbox-items";

const now = 1_700_000_000_000;

function makeTask(overrides: Partial<BoardTaskView> = {}): BoardTaskView {
  return {
    id: "task-1",
    number: 101,
    title: "Ship Inbox parity",
    status: "in_review",
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-1",
    runStatus: "completed",
    comments: 1,
    createdAt: now - 10_000,
    updatedAt: now - 2_000,
    ...overrides,
  };
}

function makeRoutine(overrides: Partial<RoutineSummary> = {}): RoutineSummary {
  return {
    id: "rout-1",
    name: "Nightly Audit",
    schedule: null,
    timezone: "UTC",
    enabled: true,
    nextRunAt: null,
    revising: false,
    unseenReports: 1,
    unseenFailures: 0,
    createdAt: now - 50_000,
    updatedAt: now - 10_000,
    runs: [
      {
        id: "run-running",
        routineId: "rout-1",
        sessionId: null,
        startedBy: "schedule",
        status: "running",
        startedAt: now - 1_000,
        finishedAt: null,
        title: null,
      },
      {
        id: "run-sent",
        routineId: "rout-1",
        sessionId: null,
        startedBy: "schedule",
        status: "sent",
        startedAt: now - 5_000,
        finishedAt: now - 4_000,
        title: "Audit complete",
      },
      {
        id: "run-failed",
        routineId: "rout-1",
        sessionId: null,
        startedBy: "schedule",
        status: "failed",
        startedAt: now - 20_000,
        finishedAt: now - 19_000,
        title: "Audit failed",
      },
    ],
    ...overrides,
  };
}

test("latestAttentionRun and recentAttentionRuns ignore running/skipped runs", () => {
  const routine = makeRoutine();
  expect(latestAttentionRun(routine)?.id).toBe("run-sent");
  expect(recentAttentionRuns(routine, 2).map((r) => r.id)).toEqual([
    "run-sent",
    "run-failed",
  ]);
});

test("buildInboxItems aggregates 5 variants, counts groups, and preserves in-place selection", () => {
  const question: InteractionView = {
    id: "q-1",
    sessionId: "s-1",
    questionId: "qid-1",
    agentId: "neon",
    conversationId: "conv-1",
    replyId: "msg-2",
    prompt: "Merge now?",
    options: ["Yes", "No"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: now - 1_000,
    updatedAt: now - 1_000,
  };
  const proposal: CaptainOperationView = {
    id: "op-1",
    kind: "create_group",
    actorAgentId: null,
    status: "pending",
    requiresApproval: true,
    payload: { name: "eta-next", originConversationId: "conv-1" },
    result: null,
    error: null,
    createdAt: now - 6_000,
    updatedAt: now - 6_000,
  };

  const items = buildInboxItems({
    pending: [question],
    tasks: [
      makeTask({ id: "t-review", status: "in_review", updatedAt: now - 2_000 }),
      makeTask({ id: "t-blocked", status: "blocked", updatedAt: now - 3_000 }),
      makeTask({ id: "t-done", status: "done", updatedAt: now }),
    ],
    operations: [proposal],
    routines: [makeRoutine()],
  });

  expect(items.map((it) => it.id)).toEqual([
    "q:q-1",
    "t:t-review",
    "t:t-blocked",
    "r:rout-1",
    "p:op-1",
  ]);

  expect(countInboxGroups(items)).toEqual({
    all: 5,
    question: 1,
    task: 2,
    other: 2,
  });

  expect(filterInboxItems(items, "task").map((it) => it.id)).toEqual([
    "t:t-review",
    "t:t-blocked",
  ]);

  // Simulate resolving index 2 ("t:t-blocked") -> selection stays at index 2 ("r:rout-1")
  const remaining = items.filter((it) => it.id !== "t:t-blocked");
  const resolved = resolveInboxSelection(remaining, "t:t-blocked", 2);
  expect(resolved.selected?.id).toBe("r:rout-1");
  expect(resolved.nextIndex).toBe(2);

  // Resolving last item clamps to new last index
  const withoutLast = items.slice(0, 4);
  const resolvedEnd = resolveInboxSelection(withoutLast, "p:op-1", 4);
  expect(resolvedEnd.selected?.id).toBe("r:rout-1");
  expect(resolvedEnd.nextIndex).toBe(3);
});

test("toggleQuestionOption and buildQuestionResponse handle single, multi, deselect, comment, and freeform", () => {
  expect(toggleQuestionOption([], "A", false)).toEqual(["A"]);
  expect(toggleQuestionOption(["A"], "B", false)).toEqual(["B"]);
  expect(toggleQuestionOption(["B"], "B", false)).toEqual([]);

  expect(toggleQuestionOption([], "A", true)).toEqual(["A"]);
  expect(toggleQuestionOption(["A"], "B", true)).toEqual(["A", "B"]);
  expect(toggleQuestionOption(["A", "B"], "A", true)).toEqual(["B"]);

  expect(buildQuestionResponse([], "   ")).toBeNull();
  expect(buildQuestionResponse([], "Custom answer")).toEqual({
    kind: "freeform",
    text: "Custom answer",
  });
  expect(buildQuestionResponse(["A"], "  ")).toEqual({
    kind: "selection",
    selections: ["A"],
    comment: undefined,
  });
  expect(buildQuestionResponse(["A", "B"], "with note")).toEqual({
    kind: "selection",
    selections: ["A", "B"],
    comment: "with note",
  });
});

test("extractTaskSummaryComment, extractRecentTaskActivity, extractPullRequests, and isTaskWaitingOnCancelled", () => {
  const task = makeTask({ status: "in_review", assigneeAgentId: "hydrogen" });
  const activity: TaskActivityView[] = [
    {
      id: "a1",
      kind: "comment",
      runId: null,
      actor: { kind: "user", agentId: null },
      body: "Please check https://github.com/0xfe-project/eta/pull/1398",
      data: {},
      createdAt: now - 5_000,
    },
    {
      id: "a2",
      kind: "comment",
      runId: null,
      actor: { kind: "agent", agentId: "hydrogen" },
      body: "Finished! See https://github.com/0xfe-project/eta/pull/1398 and https://github.com/0xfe-project/eta/pull/1399.",
      data: {},
      createdAt: now - 4_000,
    },
    {
      id: "a3",
      kind: "status",
      runId: null,
      actor: { kind: "agent", agentId: "hydrogen" },
      body: null,
      data: { from: "in_progress", to: "in_review" },
      createdAt: now - 3_000,
    },
    {
      id: "a4",
      kind: "artifact",
      runId: null,
      actor: { kind: "agent", agentId: "hydrogen" },
      body: null,
      data: { artifactId: "art-1", title: "Report", version: 1 },
      createdAt: now - 2_000,
    },
  ];

  const summary = extractTaskSummaryComment(activity, task);
  expect(summary?.id).toBe("a2");
  expect(
    extractRecentTaskActivity(activity, summary?.id).map((e) => e.id),
  ).toEqual(["a1", "a4"]);

  expect(extractPullRequests(activity.map((e) => e.body))).toEqual([
    { url: "https://github.com/0xfe-project/eta/pull/1398", number: 1398 },
    { url: "https://github.com/0xfe-project/eta/pull/1399", number: 1399 },
  ]);

  expect(
    isTaskWaitingOnCancelled(
      makeTask({
        status: "blocked",
        waitingOn: [
          {
            taskId: "t-0",
            number: 100,
            title: "Prereq",
            status: "cancelled",
            state: "cancelled",
            via: null,
          },
        ],
      }),
    ),
  ).toBe(true);
  expect(isTaskWaitingOnCancelled(makeTask({ status: "blocked" }))).toBe(false);
});

test("extractProposalFields formats create_group and create_routine cleanly", () => {
  const opGroup: CaptainOperationView = {
    id: "op-g",
    kind: "create_group",
    actorAgentId: null,
    status: "pending",
    requiresApproval: true,
    payload: {
      name: "eta-next",
      path: "~/Developer/eta",
      memberIds: ["neon", "hydrogen"],
      stewardId: "neon",
    },
    result: null,
    error: null,
    createdAt: now,
    updatedAt: now,
  };
  expect(proposalDisplayTitle(opGroup)).toBe("eta-next");
  expect(proposalKindKey(opGroup.kind)).toBe("proposalNewGroup");

  const agentMap: Record<string, string> = {
    neon: "Neon",
    hydrogen: "Hydrogen",
  };
  expect(extractProposalFields(opGroup, (id) => agentMap[id])).toEqual([
    { key: "proposalDirectory", value: "~/Developer/eta", mono: true },
    { key: "proposalMembers", value: "Neon, Hydrogen", mono: undefined },
    { key: "proposalSteward", value: "Neon", mono: undefined },
  ]);

  expect(
    taskMoveNeedsConfirm({
      ambiguous: false,
      stopsRuns: true,
      choices: [],
      causes: ["run_going"],
    }),
  ).toBe(true);
  expect(
    taskMoveOptions({
      ambiguous: true,
      stopsRuns: false,
      choices: ["start"],
      causes: ["run_would_continue"],
    }),
  ).toEqual([
    { key: "start", continuesRun: true, choices: { start: true } },
    { key: "only", choices: {} },
  ]);
});

function makeDraft(overrides: Partial<MessageView> = {}): MessageView {
  return {
    id: "m-draft-1",
    conversationId: "conv-1",
    seq: 4,
    kind: "task_draft",
    author: "agent",
    agentId: "neon",
    text: "",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      title: "Draft Inbox Task",
      description: "## Goal\n\nShip draft in inbox",
      workspace: "local",
      status: "todo",
      assignee: "hydrogen",
    },
    createdAt: now - 1_500,
    updatedAt: now - 1_500,
    ...overrides,
  };
}

test("buildInboxItems supports pending task_drafts and preserves 4-field compatibility", () => {
  const pendingDraft = makeDraft({ id: "d-active", updatedAt: now - 500 });
  const discardedDraft = makeDraft({
    id: "d-discarded",
    data: { title: "Discarded", discarded: true },
  });
  const cardRow = makeDraft({
    id: "d-confirmed",
    kind: "task_card",
  });

  const items = buildInboxItems({
    pending: [],
    tasks: [
      makeTask({ id: "t-review", status: "in_review", updatedAt: now - 2_000 }),
    ],
    drafts: [pendingDraft, discardedDraft, cardRow],
    operations: [],
    routines: [],
  });

  expect(items.map((it) => it.id)).toEqual(["d:d-active", "t:t-review"]);
  expect(items[0]).toMatchObject({
    id: "d:d-active",
    group: "task",
    variant: "draft",
    agentId: "hydrogen",
    conversationId: "conv-1",
  });
  expect(countInboxGroups(items)).toEqual({
    all: 2,
    question: 0,
    task: 2,
    other: 0,
  });
});

test("collectPendingChatDecisions, findStreamEntryIndex, and operationForProposalMessage resolve inline, folded, and tail decisions", () => {
  const proposalRow: MessageView = {
    id: "m-prop-1",
    conversationId: "conv-captain",
    seq: 2,
    kind: "system",
    author: "system",
    agentId: null,
    text: "Captain proposal",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      event: "captain_proposal",
      kind: "create_group",
      operationId: "op-fallback",
      proposal: { name: "design-lab", originConversationId: "conv-captain" },
    },
    createdAt: now - 5_000,
    updatedAt: now - 5_000,
  };

  const fallbackOp = operationForProposalMessage(proposalRow, []);
  expect(fallbackOp).toMatchObject({
    id: "op-fallback",
    kind: "create_group",
    status: "pending",
    requiresApproval: true,
    payload: { name: "design-lab" },
  });

  const turnMsg: MessageView = {
    id: "m-turn",
    conversationId: "conv-1",
    seq: 3,
    kind: "message",
    author: "agent",
    agentId: "neon",
    text: "Drafting now",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: now - 4_000,
    updatedAt: now - 4_000,
  };
  const foldedDraft = makeDraft({
    id: "d-folded",
    seq: 4,
    createdAt: now - 3_000,
    data: {
      title: "Folded Draft",
      description: "Details",
      workspace: "local",
      status: "todo",
      turnMessageId: "m-turn",
    },
  });
  const olderDraft = makeDraft({
    id: "d-older",
    seq: 1,
    createdAt: now - 10_000,
    data: {
      title: "Older Unloaded Draft",
      description: "",
      workspace: "local",
      status: "todo",
    },
  });
  const tailQuestion: InteractionView = {
    id: "q-tail",
    sessionId: "s-1",
    questionId: "qid-tail",
    agentId: "neon",
    conversationId: "conv-1",
    replyId: null,
    prompt: "Which target?",
    options: ["A", "B"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: now - 1_000,
    updatedAt: now - 1_000,
  };

  const decisions = collectPendingChatDecisions({
    conversationId: "conv-1",
    isCaptainConversation: false,
    pendingQuestions: [tailQuestion],
    operations: [],
    publishedDrafts: [olderDraft, foldedDraft],
    loadedMessages: [turnMsg, foldedDraft],
    historyExhausted: false,
  });

  expect(decisions.map((d) => [d.cardKey, d.targetMessageId])).toEqual([
    ["d:d-older", "d-older"],
    ["d:d-folded", "d-folded"],
    ["q:q-tail", "tail:question:q-tail"],
  ]);

  const folded = foldConsecutiveAgentCards([turnMsg, foldedDraft]);
  expect(folded).toHaveLength(1);
  expect(findStreamEntryIndex(folded, { messageId: "d-folded" })).toBe(0);
  expect(findStreamEntryIndex(folded, { seq: 4 })).toBe(0);
});
