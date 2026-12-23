import type { MessageView, RoutineSummary } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { collectPendingChatDecisions } from "../src/shared/chat-decisions";
import { buildInboxItems } from "../src/shared/inbox-items";
import { automationHref } from "../src/shared/routes";
import {
  groupRoutinesOf,
  routineReportDeliveryOf,
} from "../src/shared/routines/automations";
import { buildRoutineDraftDryRunSpine } from "../src/shared/routines/spine";

function makeRoutine(overrides: Partial<RoutineSummary> = {}): RoutineSummary {
  return {
    id: "r1",
    name: "Deploy Watch",
    enabled: true,
    conversationId: "g1",
    schedule: { kind: "daily", time: "09:00" },
    trigger: null,
    execution: { mode: "prompt" },
    timezone: "UTC",
    nextRunAt: null,
    revising: false,
    unseenReports: 0,
    unseenFailures: 0,
    runs: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeRoutineDraft(overrides: Partial<MessageView> = {}): MessageView {
  return {
    id: "rd1",
    conversationId: "g1",
    seq: 4,
    kind: "routine_draft",
    author: "agent",
    status: "done",
    revision: 1,
    agentId: "a1",
    text: "Draft routine",
    thinking: "",
    rootMessageId: null,
    replyToId: null,
    mentions: [],
    createdAt: 2000,
    updatedAt: 2000,
    data: {
      name: "Nightly Audit",
      brief: "Audit PRs and report.",
      schedule: { kind: "daily", time: "22:00" },
      scheduleText: "every day at 22:00",
      triggerSummary: null,
      modeBadge: "guard_agent",
      conversationId: "g1",
      timezone: "UTC",
      dryRunSteps: [
        {
          id: "s1",
          idx: 0,
          title: "Scan PRs",
          kind: "code",
          status: "done",
          commands: [],
          startedAt: 1000,
          finishedAt: 1240,
        },
      ],
      proposedWrites: ["tasks.comment"],
    },
    ...overrides,
  };
}

test("builds /automations/<routineId>?run=<runId> links", () => {
  expect(automationHref("r-1", "run-9")).toBe("/automations/r-1?run=run-9");
  expect(automationHref("r-1")).toBe("/automations/r-1");
});

test("filters groupRoutinesOf strictly by conversationId and returns [] for Captain DM", () => {
  const list = [
    makeRoutine({ id: "r-g1", conversationId: "g1" }),
    makeRoutine({ id: "r-g2", conversationId: "g2" }),
    makeRoutine({ id: "r-global", conversationId: null }),
  ];
  expect(groupRoutinesOf(list, "g1", false).map((r) => r.id)).toEqual(["r-g1"]);
  expect(groupRoutinesOf(list, "g-empty", false)).toEqual([]);
  expect(groupRoutinesOf(list, "g1", true)).toEqual([]);
  expect(groupRoutinesOf(list, undefined, false)).toEqual([]);
});

test("extracts routineReportDeliveryOf with live name and compact duration", () => {
  const routines = [makeRoutine({ id: "r1", name: "Live Name" })];
  const msg: MessageView = {
    ...makeRoutineDraft(),
    kind: "system",
    author: "system",
    data: {
      event: "routine_report",
      routineId: "r1",
      routineName: "Old Name",
      runId: "run-7",
      title: "Three PRs merged",
      durationMs: 2400,
    },
  };
  expect(routineReportDeliveryOf(msg, routines)).toEqual({
    routineId: "r1",
    runId: "run-7",
    routineName: "Live Name",
    title: "Three PRs merged",
    durationLabel: "2.4s",
  });
  expect(
    routineReportDeliveryOf(
      {
        kind: "system",
        text: "Legacy report",
        data: { event: "routine_report", routineName: "Old", title: "Hi" },
      },
      routines,
    ),
  ).toEqual({
    routineId: null,
    runId: null,
    routineName: "Old",
    title: "Hi",
    durationLabel: null,
  });
});

test("registers pending routine_draft rows in chat-decisions and inbox-items", () => {
  const active = makeRoutineDraft();
  const discarded = makeRoutineDraft({
    id: "rd2",
    data: { ...active.data, discarded: true },
  });
  const decisions = collectPendingChatDecisions({
    conversationId: "g1",
    isCaptainConversation: false,
    pendingQuestions: [],
    operations: [],
    publishedDrafts: [],
    publishedRoutineDrafts: [active, discarded],
    loadedMessages: [],
    historyExhausted: false,
  });
  expect(decisions).toHaveLength(1);
  expect(decisions[0]).toMatchObject({
    cardKey: "rd:rd1",
    kind: "routine_draft",
    title: "Nightly Audit",
  });

  const inbox = buildInboxItems({
    pending: [],
    tasks: [],
    drafts: [],
    routineDrafts: [active, discarded],
    operations: [],
    routines: [],
  });
  expect(inbox).toHaveLength(1);
  expect(inbox[0]).toMatchObject({
    id: "rd:rd1",
    group: "other",
    variant: "routine_draft",
    conversationId: "g1",
  });
});

test("builds a compact PipelineSpineVM from routine_draft dryRunSteps", () => {
  const spine = buildRoutineDraftDryRunSpine(makeRoutineDraft().data as never);
  expect(spine.items).toHaveLength(1);
  expect(spine.items[0]?.type).toBe("step");
  if (spine.items[0]?.type === "step") {
    expect(spine.items[0].step.title).toBe("Scan PRs");
  }
});
