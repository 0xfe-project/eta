import type {
  BoardTaskView,
  CaptainOperationView,
  InteractionView,
  MessageView,
  RoutineSummary,
  TaskActivityView,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { inboxItemSubtitle } from "../src/next/pages/inbox/inbox-preview";
import {
  collectPendingChatDecisions,
  filterOffScreenDecisions,
  findStreamEntryIndex,
  isDecisionOnScreen,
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
  extractTaskPulls,
  extractTaskSummaryComment,
  filterInboxItems,
  formatPrShortRef,
  isTaskWaitingOnCancelled,
  latestAttentionRun,
  parsePullRequestUrl,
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

test("parsePullRequestUrl, formatPrShortRef, and extractTaskPulls separate deliverables from referenced PRs", () => {
  expect(
    parsePullRequestUrl(
      "https://github.com/0xfe-project/eta/pull/1594/files#diff-123",
    ),
  ).toEqual({
    url: "https://github.com/0xfe-project/eta/pull/1594",
    repo: "0xfe-project/eta",
    number: 1594,
  });
  expect(parsePullRequestUrl("https://acme.ghe.com/core/api/pull/42")).toEqual({
    url: "https://acme.ghe.com/core/api/pull/42",
    repo: "core/api",
    number: 42,
  });
  expect(
    parsePullRequestUrl("https://github.com/0xfe-project/eta/issues/1"),
  ).toBeNull();

  expect(
    formatPrShortRef(
      { repo: "0xfe-project/eta", number: 1594 },
      "0xfe-project/eta",
    ),
  ).toBe("#1594");
  expect(
    formatPrShortRef(
      { repo: "0xfe-project/nsh", number: 94 },
      "0xfe-project/eta",
    ),
  ).toBe("0xfe-project/nsh#94");

  const result = extractTaskPulls({
    detail: {
      ...makeTask(),
      description:
        "Fix regression from https://github.com/0xfe-project/eta/pull/1510",
      artifacts: [],
      projectId: null,
      workspace: {
        mode: "worktree",
        base: null,
        path: null,
        branch: "eta/task-101",
      },
      originConversationId: null,
      runs: [],
      pullRequests: [
        {
          url: "https://github.com/0xfe-project/eta/pull/1594",
          repo: "0xfe-project/eta",
          number: 1594,
          title: "Redesign Next UI Inbox",
          state: "open",
          headBranch: "eta/task-101",
          baseBranch: "main",
          additions: 412,
          deletions: 128,
          checksSummary: { pass: 14, fail: 0, pending: 0, total: 14 },
          source: "branch",
        },
      ],
    },
    summary:
      "Opened https://github.com/0xfe-project/eta/pull/1594 and companion https://github.com/0xfe-project/nsh/pull/94.",
    description:
      "Fix regression from https://github.com/0xfe-project/eta/pull/1510",
    comments: [
      "Superseded draft https://github.com/0xfe-project/eta/pull/1589",
    ],
  });

  // Deliverables: host-bound PR #1594 (keeps rich metadata) + summary fallback cross-repo #94
  expect(result.deliverables.map((p) => `${p.repo}#${p.number}`)).toEqual([
    "0xfe-project/eta#1594",
    "0xfe-project/nsh#94",
  ]);
  expect(result.deliverables[0]?.title).toBe("Redesign Next UI Inbox");
  expect(result.deliverables[0]?.isCrossRepo).toBe(false);
  expect(result.deliverables[1]?.isCrossRepo).toBe(true);

  // Referenced: description #1510 and older comment #1589 never promoted to deliverables
  expect(result.referenced.map((p) => `${p.repo}#${p.number}`)).toEqual([
    "0xfe-project/eta#1510",
    "0xfe-project/eta#1589",
  ]);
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

test("isDecisionOnScreen and filterOffScreenDecisions handle initial undefined, loaded/unloaded, primary/folded/tail IDs, and partial mixes", () => {
  const mkMsg = (id: string, seq: number): MessageView => ({
    id,
    conversationId: "conv-1",
    seq,
    kind: "message",
    author: "agent",
    agentId: "neon",
    text: `Message ${id}`,
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: now + seq,
    updatedAt: now + seq,
  });

  const turnMsg = mkMsg("m-turn", 10);
  const foldedDraft = makeDraft({
    id: "d-folded",
    seq: 11,
    data: {
      title: "Folded Draft",
      description: "Details",
      workspace: "local",
      status: "todo",
      turnMessageId: "m-turn",
    },
  });
  const proposalMsg: MessageView = {
    ...mkMsg("m-prop-1", 12),
    kind: "system",
    author: "system",
    agentId: null,
    data: {
      event: "captain_proposal",
      kind: "create_group",
      operationId: "op-inline",
      proposal: { name: "lab", originConversationId: "conv-1" },
    },
  };
  const loadedMessages = [turnMsg, foldedDraft, proposalMsg];

  const unloadedDraft = {
    cardKey: "d:d-older",
    kind: "draft" as const,
    title: "Older Unloaded Draft",
    createdAt: now - 10_000,
    targetMessageId: "d-older",
    seq: 1,
  };
  const unloadedQuestion = {
    cardKey: "q:q-older",
    kind: "question" as const,
    title: "Older Unloaded Question",
    createdAt: now - 9_000,
    targetMessageId: "m-old-reply",
    seq: 2,
  };
  const loadedQuestion = {
    cardKey: "q:q-turn",
    kind: "question" as const,
    title: "Loaded Reply Question",
    createdAt: now - 5_000,
    targetMessageId: "m-turn",
    seq: 10,
  };
  const loadedFoldedDraft = {
    cardKey: "d:d-folded",
    kind: "draft" as const,
    title: "Folded Draft",
    createdAt: now - 4_000,
    targetMessageId: "d-folded",
    seq: 11,
  };
  const loadedProposal = {
    cardKey: "p:op-inline",
    kind: "proposal" as const,
    title: "Inline Proposal",
    createdAt: now - 3_000,
    targetMessageId: "m-prop-1",
    seq: 12,
  };
  const tailQuestion = {
    cardKey: "q:q-tail",
    kind: "question" as const,
    title: "Tail Question",
    createdAt: now - 2_000,
    targetMessageId: "tail:question:q-tail",
  };
  const tailProposal = {
    cardKey: "p:op-tail",
    kind: "proposal" as const,
    title: "Tail Proposal",
    createdAt: now - 1_000,
    targetMessageId: "tail:proposal:op-tail",
  };

  const allDecisions = [
    unloadedDraft,
    unloadedQuestion,
    loadedQuestion,
    loadedFoldedDraft,
    loadedProposal,
    tailQuestion,
    tailProposal,
  ];

  // Empty decisions always returns []
  expect(
    filterOffScreenDecisions([], {
      visibleMessageIds: undefined,
      loadedMessages,
    }),
  ).toEqual([]);

  // Before first onViewableItemsChange (visibleMessageIds === undefined):
  // loaded primary, folded draft, inline proposal, and tail cards count as tentatively on-screen,
  // while unloaded older history cards surface immediately.
  const loadedIds = new Set(loadedMessages.map((m) => m.id));
  expect(
    isDecisionOnScreen(loadedQuestion, {
      visibleMessageIds: undefined,
      loadedMessageIds: loadedIds,
    }),
  ).toBe(true);
  expect(
    isDecisionOnScreen(loadedFoldedDraft, {
      visibleMessageIds: undefined,
      loadedMessageIds: loadedIds,
    }),
  ).toBe(true);
  expect(
    isDecisionOnScreen(loadedProposal, {
      visibleMessageIds: undefined,
      loadedMessageIds: loadedIds,
    }),
  ).toBe(true);
  expect(
    isDecisionOnScreen(tailQuestion, {
      visibleMessageIds: undefined,
      loadedMessageIds: loadedIds,
    }),
  ).toBe(true);
  expect(
    isDecisionOnScreen(tailProposal, {
      visibleMessageIds: undefined,
      loadedMessageIds: loadedIds,
    }),
  ).toBe(true);
  expect(
    isDecisionOnScreen(unloadedDraft, {
      visibleMessageIds: undefined,
      loadedMessageIds: loadedIds,
    }),
  ).toBe(false);
  expect(
    isDecisionOnScreen(unloadedQuestion, {
      visibleMessageIds: undefined,
      loadedMessageIds: loadedIds,
    }),
  ).toBe(false);
  expect(
    filterOffScreenDecisions(allDecisions, {
      visibleMessageIds: undefined,
      loadedMessages,
    }).map((d) => d.cardKey),
  ).toEqual(["d:d-older", "q:q-older"]);

  // Once onViewableItemsChange reports an empty Set (e.g., list became empty):
  // every decision is off-screen.
  expect(
    filterOffScreenDecisions(allDecisions, {
      visibleMessageIds: new Set(),
      loadedMessages,
    }).map((d) => d.cardKey),
  ).toEqual(allDecisions.map((d) => d.cardKey));

  // Primary, folded, inline proposal, and tail IDs in visibleMessageIds hide matching decisions.
  const partialVisible = new Set([
    "m-turn",
    "d-folded",
    "tail:question:q-tail",
  ]);
  expect(
    filterOffScreenDecisions(allDecisions, {
      visibleMessageIds: partialVisible,
      loadedMessages,
    }).map((d) => d.cardKey),
  ).toEqual(["d:d-older", "q:q-older", "p:op-inline", "p:op-tail"]);

  // Fallback tail matching: even if targetMessageId pointed to a missing reply/proposal row,
  // matching synthetic tail IDs in visibleMessageIds counts as on-screen.
  expect(
    isDecisionOnScreen(
      {
        cardKey: "q:q-tail",
        kind: "question",
        targetMessageId: "m-missing",
      },
      { visibleMessageIds: new Set(["tail:question:q-tail"]) },
    ),
  ).toBe(true);
  expect(
    isDecisionOnScreen(
      {
        cardKey: "p:op-tail",
        kind: "proposal",
        targetMessageId: "m-missing-prop",
      },
      { visibleMessageIds: new Set(["tail:proposal:op-tail"]) },
    ),
  ).toBe(true);

  // When every pending card is visible on screen, returns [].
  const allVisible = new Set([
    "d-older",
    "m-old-reply",
    "m-turn",
    "d-folded",
    "m-prop-1",
    "tail:question:q-tail",
    "tail:proposal:op-tail",
  ]);
  expect(
    filterOffScreenDecisions(allDecisions, {
      visibleMessageIds: allVisible,
      loadedMessages,
    }),
  ).toEqual([]);
});

test("buildInboxItems propagates taskId on question items and inboxItemSubtitle includes Task #number only when present", () => {
  const baseQuestion: InteractionView = {
    id: "q-base",
    sessionId: "s-1",
    questionId: "qid-1",
    agentId: "ada",
    conversationId: "conv-1",
    replyId: "m-1",
    prompt: "Proceed?",
    options: ["Yes", "No"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: now - 1_000,
    updatedAt: now - 1_000,
  };
  const taskQuestion: InteractionView = {
    ...baseQuestion,
    id: "q-task",
    replyId: null,
    taskId: "task-42",
  };
  const [taskItem, chatItem] = buildInboxItems({
    pending: [
      { ...taskQuestion, updatedAt: now },
      { ...baseQuestion, updatedAt: now - 1_000 },
    ],
    tasks: [],
    operations: [],
    routines: [],
  });
  expect(taskItem?.taskId).toBe("task-42");
  expect(chatItem?.taskId).toBeNull();

  const text = (key: string) =>
    ({
      nextTaskPrefix: "Task",
      nextAgentQuestion: "Agent question",
    })[key] ?? key;

  expect(
    inboxItemSubtitle(taskItem!, text as never, {
      agentName: "Ada",
      convName: "Release Ops",
      taskNumber: 42,
    }),
  ).toBe("Ada · Task #42 · Release Ops");
  expect(
    inboxItemSubtitle(chatItem!, text as never, {
      agentName: "Ada",
      convName: "Release Ops",
    }),
  ).toBe("Ada · Release Ops");
});

test("a request to delete an agent names the agent, in the reader's words", () => {
  const request = {
    id: "op-d",
    kind: "delete_agent",
    actorAgentId: null,
    status: "pending",
    requiresApproval: true,
    payload: { agentId: "neon" },
    result: null,
    error: null,
    createdAt: now,
    updatedAt: now,
  } satisfies CaptainOperationView;
  expect(proposalDisplayTitle(request)).toBe("Delete agent");
  expect(extractProposalFields(request, () => "Neon")).toEqual([
    { key: "agent", value: "Neon", mono: undefined },
  ]);
});

test("a request to change the base instructions says that it reaches every agent", () => {
  const request = {
    id: "op-p",
    kind: "set_prompt",
    actorAgentId: null,
    status: "pending",
    requiresApproval: true,
    payload: { subjectId: "neon", kind: "base", content: "Answer briefly." },
    result: null,
    error: null,
    createdAt: now,
    updatedAt: now,
  } satisfies CaptainOperationView;
  expect(proposalDisplayTitle(request)).toBe(
    "Change every agent's base instructions",
  );
  expect(extractProposalFields(request, () => "Neon")).toEqual([
    { key: "agent", value: "Every agent", mono: undefined },
    { key: "proposalContent", value: "Answer briefly.", mono: undefined },
  ]);
});
