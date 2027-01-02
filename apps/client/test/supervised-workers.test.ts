import type { AgentView, MessageView } from "@eta/client-contracts";
import type { WorkerSummaryView } from "../src/shared/supervised-workers";
import { expect, test } from "nsh/test";
import { isHiddenTimelineMessage } from "../src/shared/chat-timeline";
import { indexInserts } from "../src/shared/insert-message";
import { buildAgentPatch } from "../src/shared/settings-builders";
import {
  canStopWorker,
  filterAuditWorkers,
  formatWorkerElapsed,
  groupWorkersByOriginMessageId,
  replyWorkersTriggerText,
  workerDetailLines,
} from "../src/shared/supervised-workers";

function makeWorker(
  overrides: Partial<WorkerSummaryView> = {},
): WorkerSummaryView {
  return {
    workerId: "w-1",
    number: 101,
    title: "Inspect keyboard routing",
    visibility: "ephemeral",
    mode: "read",
    role: "investigator",
    depth: 1,
    originAgentId: "neon",
    originConversationId: "conv-1",
    originMessageId: "reply-1",
    originTaskId: null,
    executorAgentId: "neon",
    generation: 1,
    phase: "running",
    status: "in_progress",
    runId: "run-1",
    runStatus: "running",
    deadlineAt: null,
    stopReason: null,
    summary: null,
    errorCode: null,
    createdAt: 10_000,
    updatedAt: 20_000,
    settledAt: null,
    ...overrides,
  };
}

test("groupWorkersByOriginMessageId skips unbound workers and sorts active-first then newest-first", () => {
  const workers = [
    makeWorker({
      workerId: "w-done",
      originMessageId: "reply-1",
      phase: "done",
      createdAt: 30_000,
    }),
    makeWorker({
      workerId: "w-run-old",
      originMessageId: "reply-1",
      phase: "running",
      createdAt: 10_000,
    }),
    makeWorker({
      workerId: "w-run-new",
      originMessageId: "reply-1",
      phase: "queued",
      createdAt: 25_000,
    }),
    makeWorker({
      workerId: "w-unbound",
      originMessageId: null,
    }),
  ];
  const grouped = groupWorkersByOriginMessageId(workers);
  expect(grouped.size).toBe(1);
  expect(grouped.get("reply-1")?.map((w) => w.workerId)).toEqual([
    "w-run-new",
    "w-run-old",
    "w-done",
  ]);
});

test("replyWorkersTriggerText summarizes running, completed, and mixed workers", () => {
  expect(replyWorkersTriggerText([makeWorker({ phase: "running" })])).toContain(
    "1",
  );
  expect(
    replyWorkersTriggerText([
      makeWorker({ phase: "running" }),
      makeWorker({ phase: "done" }),
    ]),
  ).toContain("1");
  expect(
    replyWorkersTriggerText([
      makeWorker({ phase: "done" }),
      makeWorker({ phase: "failed" }),
    ]),
  ).toContain("2");
});

test("formatWorkerElapsed freezes at settledAt for terminal phases", () => {
  const active = makeWorker({
    phase: "running",
    createdAt: 0,
    settledAt: null,
  });
  expect(formatWorkerElapsed(active, 65_000)).toBe("1m 05s");

  const settled = makeWorker({
    phase: "done",
    createdAt: 0,
    settledAt: 42_000,
  });
  expect(formatWorkerElapsed(settled, 120_000)).toBe("42s");
});

test("workerDetailLines includes failure reason and workspace retain state", () => {
  const failed = makeWorker({
    phase: "failed",
    errorCode: "read_only_violation",
    cleanupState: "retained",
    summary: "Stopped on write attempt",
  });
  const lines = workerDetailLines(failed);
  expect(lines.some((l) => l.text.includes("#101"))).toBe(true);
  expect(lines.some((l) => l.text.includes("read_only_violation"))).toBe(true);
  expect(lines.some((l) => l.text.includes("retained"))).toBe(true);
  expect(canStopWorker(failed)).toBe(false);
  expect(canStopWorker(makeWorker({ phase: "blocked" }))).toBe(false);
  expect(
    formatWorkerElapsed(
      makeWorker({ phase: "blocked", createdAt: 0, settledAt: 18_000 }),
      90_000,
    ),
  ).toBe("18s");
  expect(canStopWorker(makeWorker({ phase: "running" }))).toBe(true);
  expect(canStopWorker(makeWorker({ phase: "stopping" }))).toBe(false);
});

test("filterAuditWorkers filters by agentId and query without mutating input", () => {
  const workers = [
    makeWorker({
      workerId: "w-1",
      number: 11,
      title: "Audit auth routes",
      executorAgentId: "neon",
    }),
    makeWorker({
      workerId: "w-2",
      number: 12,
      title: "Check CSS tokens",
      executorAgentId: "hydrogen",
      originAgentId: "hydrogen",
    }),
  ];
  expect(filterAuditWorkers(workers, { agentId: "neon" }).length).toBe(1);
  expect(filterAuditWorkers(workers, { query: "#12" })[0]?.workerId).toBe(
    "w-2",
  );
  expect(filterAuditWorkers(workers, { query: "auth" })[0]?.workerId).toBe(
    "w-1",
  );
});

test("buildAgentPatch emits worker guardrails on create and minimal diff on update", () => {
  const baseDraft = {
    name: "Neon",
    instructions: "",
    model: "openai:gpt-5",
    runtime: "eta" as const,
    plugins: [],
    persona: "",
    machineId: null,
    thinkingLevel: null,
    allowSpawnWorkers: false,
    maxConcurrentWorkers: 8,
    maxWorkerDepth: 2,
  };
  const created = buildAgentPatch(undefined, baseDraft);
  expect(created.allowSpawnWorkers).toBe(false);
  expect(created.maxConcurrentWorkers).toBe(8);
  expect(created.maxWorkerDepth).toBe(2);

  const saved = {
    id: "neon",
    name: "Neon",
    instructions: "",
    persona: "",
    runtime: "eta",
    model: "openai:gpt-5",
    thinkingLevel: null,
    machineId: null,
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    avatarSeed: null,
    avatarSeeds: [],
    home: "/tmp/neon",
    homeProjectId: "p-1",
    status: "idle",
    createdAt: 1,
    updatedAt: 1,
  } as AgentView;

  // Defaults (true, 4, 1) produce an empty diff on an older host without explicit worker fields
  const noDiff = buildAgentPatch(saved, {
    ...baseDraft,
    allowSpawnWorkers: true,
    maxConcurrentWorkers: 4,
    maxWorkerDepth: 1,
  });
  expect(noDiff).toEqual({});

  // Changing guardrails produces only the changed fields
  const changed = buildAgentPatch(saved, baseDraft);
  expect(changed).toEqual({
    allowSpawnWorkers: false,
    maxConcurrentWorkers: 8,
    maxWorkerDepth: 2,
  });
});

test("internal worker_callback messages are hidden from chat timeline and insert-message rows", () => {
  const userMsg: MessageView = {
    id: "m-user",
    conversationId: "conv-1",
    seq: 1,
    kind: "message",
    author: "user",
    agentId: null,
    text: "Check the logs",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: 1000,
    updatedAt: 1000,
  };
  const callbackMsg: MessageView = {
    id: "worker-cb:w-1:1:result:settlement",
    conversationId: "conv-1",
    seq: 2,
    kind: "message",
    author: "system",
    agentId: null,
    text: 'Supervised worker #1 "Inspect" finished with outcome: done.',
    thinking: "",
    status: "done",
    revision: 1,
    mentions: ["neon"],
    rootMessageId: null,
    replyToId: null,
    data: {
      event: "worker_callback",
      workerCallback: {
        workerId: "w-1",
        number: 1,
        generation: 1,
        outcome: "done",
      },
    },
    createdAt: 2000,
    updatedAt: 2000,
  };

  expect(isHiddenTimelineMessage(userMsg)).toBe(false);
  expect(isHiddenTimelineMessage(callbackMsg)).toBe(true);

  const indexed = indexInserts([userMsg, callbackMsg]);
  expect(indexed.rows.map((m) => m.id)).toEqual(["m-user"]);
});
