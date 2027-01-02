/**
 * M1 Supervised Workers tests (#1907):
 * - Atomic concurrency quota (5 requests -> max 4 admitted)
 * - Request replay idempotency (same requestId returns original worker without consuming quota)
 * - Depth-1 blocking & depth tightening across nesting levels
 * - Read-only mode enforcement (rejects mode="write" & external runtimes; tool allowlist)
 * - Strict owner authorization (cross-agent & cross-conversation rejection, user audit override,
 *   revoked allow_spawn_workers still allows inspect/stop)
 * - Cascade stop, stale generation/runId rejection, late-report-after-stopping coercion
 * - Idempotent internal `worker_callback` Chat delivery via `Engine.wakeParticipant`,
 *   teammate briefing exclusion, preview exclusion, and unreachable owner handling
 * - Startup reconciliation (expired deadlines, running->failed(restart), stopping->stopped,
 *   orphaned queued->stopped, restart-failed callback replay without duplicate trigger rows,
 *   and double-reconcile idempotency)
 */
import type { MessageView } from "@eta/client-contracts";
import type { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { AgentStore } from "../src/agents/store";
import { AttachmentStore } from "../src/conversations/attachments";
import { briefing } from "../src/conversations/briefing";
import { Engine } from "../src/conversations/engine";
import { ConversationPolicies } from "../src/conversations/policy";
import { ConversationStore } from "../src/conversations/store";
import { Timeline } from "../src/conversations/timeline";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { MachineStore } from "../src/machines/store";
import { ProjectStore } from "../src/projects/store";
import { mentionKey, routineKey, taskKey } from "../src/session-owner";
import { TaskStore } from "../src/tasks/store";
import {
  isReadOnlyWorkerToolAllowed,
  workerCallbackMessageId,
  WorkerSupervisor,
  WorkerSupervisorError,
} from "../src/tasks/worker-supervisor";
import { workerSessionTools } from "../src/tasks/worker-tools";

/**
 * Ensures the M1 supervised-workers schema (0089-supervised-workers.sql) is present on `db`.
 * Idempotent: when migration 0089 has already been applied, this is a complete no-op.
 */
function ensureSupervisedWorkersSchema(db: Database): void {
  const hasTable = db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'worker_round'",
    )
    .get();
  if (hasTable !== null) return;

  db.exec(`
    ALTER TABLE task ADD COLUMN visibility TEXT NOT NULL DEFAULT 'board' CHECK (visibility IN ('board', 'ephemeral'));
    ALTER TABLE task ADD COLUMN origin_agent_id TEXT;
    ALTER TABLE task ADD COLUMN origin_message_id TEXT;
    ALTER TABLE task ADD COLUMN origin_task_id TEXT;
    ALTER TABLE task ADD COLUMN worker_depth INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE task ADD COLUMN worker_mode TEXT CHECK (worker_mode IS NULL OR worker_mode IN ('read', 'write'));
    ALTER TABLE task ADD COLUMN worker_role TEXT;
    CREATE INDEX IF NOT EXISTS idx_task_visibility_origin_conv ON task (visibility, origin_conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_task_origin_task ON task (origin_task_id);
    CREATE INDEX IF NOT EXISTS idx_task_origin_agent_vis ON task (origin_agent_id, visibility);

    ALTER TABLE agent ADD COLUMN allow_spawn_workers INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE agent ADD COLUMN max_concurrent_workers INTEGER NOT NULL DEFAULT 4;
    ALTER TABLE agent ADD COLUMN max_worker_depth INTEGER NOT NULL DEFAULT 1;

    CREATE TABLE worker_round (
      task_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
      generation INTEGER NOT NULL,
      root_id TEXT NOT NULL,
      owner_kind TEXT NOT NULL CHECK (owner_kind IN ('chat', 'task')),
      origin_lane TEXT,
      executor_id TEXT NOT NULL,
      model_override TEXT,
      current_run_id TEXT,
      request_id TEXT,
      ownership_version INTEGER NOT NULL DEFAULT 1,
      last_consumed_seq INTEGER NOT NULL DEFAULT 0,
      phase TEXT NOT NULL,
      deadline_at INTEGER,
      stop_reason TEXT,
      outcome TEXT,
      summary TEXT,
      error_code TEXT,
      result_ref TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      settled_at INTEGER,
      PRIMARY KEY (task_id, generation)
    );
    CREATE UNIQUE INDEX idx_worker_round_root_request ON worker_round (root_id, request_id) WHERE request_id IS NOT NULL;

    CREATE TABLE worker_delivery (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
      generation INTEGER NOT NULL,
      kind TEXT NOT NULL,
      dedupe_key TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      target_owner TEXT NOT NULL,
      payload_ref TEXT,
      state TEXT NOT NULL CHECK (state IN ('pending', 'delivered', 'acknowledged', 'undeliverable', 'cancelled')),
      receipt_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (task_id, generation, kind, dedupe_key)
    );

    CREATE TABLE worker_workspace (
      task_id TEXT PRIMARY KEY REFERENCES task(id) ON DELETE CASCADE,
      base_revision TEXT,
      result_revision TEXT,
      delivery_state TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_state IN ('pending', 'delivered', 'accepted', 'discarded', 'not_applicable')),
      cleanup_state TEXT NOT NULL DEFAULT 'retained' CHECK (cleanup_state IN ('retained', 'kept', 'removed', 'absent', 'failed')),
      lease_generation INTEGER NOT NULL DEFAULT 1,
      retain_until INTEGER,
      updated_at INTEGER NOT NULL
    );
  `);
}

interface TestFixture {
  db: Database;
  agents: AgentStore;
  machines: MachineStore;
  projects: ProjectStore;
  conversations: ConversationStore;
  timeline: Timeline;
  tasks: TaskStore;
  engine: Engine;
  supervisor: WorkerSupervisor;
  clock: { now: number };
  enqueued: { workerId: string; generation: number }[];
  aborted: { workerId: string; runId: string | null; reason: string }[];
  messagedEvents: MessageView[];
  alice: ReturnType<AgentStore["create"]>;
  bob: ReturnType<AgentStore["create"]>;
  captain: ReturnType<AgentStore["create"]>;
  externalAgent: ReturnType<AgentStore["create"]>;
  conv1: ReturnType<ConversationStore["create"]>;
  conv2: ReturnType<ConversationStore["create"]>;
  cleanup: () => void;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function createFixture(options?: {
  rootBudget?: number;
  allowTaskOwners?: boolean;
  isLocalPrimaryExecutor?: (
    agent: { id: string },
    projectId: string | null,
  ) => boolean;
}): TestFixture {
  const db = openDatabase(":memory:");
  applyMigrations(db, loadMigrations());
  ensureSupervisedWorkersSchema(db);

  const clock = { now: 1_750_000_000_000 };
  const agents = new AgentStore(db);
  const machines = new MachineStore(db);
  const projects = new ProjectStore(db);
  const conversations = new ConversationStore(db);
  const timeline = new Timeline(db);
  const attachments = new AttachmentStore(db, "/tmp/eta-sw-test-attachments");
  const tasks = new TaskStore(db);

  const primary = machines.ensurePrimary({
    name: "local",
    home: "/tmp",
    os: "darwin",
  });
  const project = projects.create({
    name: "Test Project",
    path: "/tmp/eta-sw-test-project",
    machineId: primary.id,
  });

  const alice = agents.create({ name: "Alice", runtime: "eta" });
  const bob = agents.create({ name: "Bob", runtime: "eta" });
  const captain = agents.create({
    name: "Captain",
    runtime: "eta",
    systemRole: "captain",
  });
  const externalAgent = agents.create({
    name: "CodexExt",
    runtime: "codex",
  });

  const conv1 = conversations.create({
    projectId: project.id,
    name: "Group 1",
    kind: "group",
    agentIds: [alice.id, bob.id],
  });
  const conv2 = conversations.create({
    projectId: project.id,
    name: "Group 2",
    kind: "group",
    agentIds: [alice.id, bob.id],
  });

  const messagedEvents: MessageView[] = [];
  const engine = new Engine({
    db,
    agents,
    machines,
    projects,
    conversations,
    policies: new ConversationPolicies(),
    timeline,
    attachments,
    changed: () => {},
    warn: () => {},
    messaged: (msg) => {
      messagedEvents.push(msg);
    },
  });

  const enqueued: { workerId: string; generation: number }[] = [];
  const aborted: { workerId: string; runId: string | null; reason: string }[] =
    [];

  const supervisor = new WorkerSupervisor({
    db,
    agents,
    conversations,
    wakeParticipant: (input) => engine.wakeParticipant(input),
    getMessage: (id) => timeline.get(id),
    enqueueWorker: (workerId, generation) => {
      enqueued.push({ workerId, generation });
    },
    abortWorkerRun: (workerId, runId, reason) => {
      aborted.push({ workerId, runId, reason });
    },
    rootDelegationBudget: options?.rootBudget,
    allowTaskOwners: options?.allowTaskOwners,
    isLocalPrimaryExecutor: options?.isLocalPrimaryExecutor,
    now: () => clock.now,
  });

  const cleanup = () => {
    supervisor.dispose();
    db.close();
  };
  cleanups.push(cleanup);

  return {
    db,
    agents,
    machines,
    projects,
    conversations,
    timeline,
    tasks,
    engine,
    supervisor,
    clock,
    enqueued,
    aborted,
    messagedEvents,
    alice,
    bob,
    captain,
    externalAgent,
    conv1,
    conv2,
    cleanup,
  };
}

describe("supervised workers M1", () => {
  it("enforces concurrent quota atomically (5 requests -> max 4 admitted) and frees slot on settlement", () => {
    const f = createFixture();
    const caller = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.alice.id,
      originMessageId: "msg-anchor-1",
    };

    const admitted = [];
    for (let i = 1; i <= 4; i++) {
      admitted.push(
        f.supervisor.spawnWorker(caller, {
          title: `Investigate part ${i}`,
          spec: `Inspect module ${i} read-only.`,
          role: "investigator",
          requestId: `req-${i}`,
        }),
      );
    }
    expect(admitted).toHaveLength(4);
    expect(admitted[3]!.quota).toEqual({ active: 4, limit: 4 });

    // 5th concurrent spawn must be rejected without creating a 5th row or consuming a slot.
    expect(() =>
      f.supervisor.spawnWorker(caller, {
        title: "Investigate part 5",
        spec: "Should be blocked by quota.",
        requestId: "req-5",
      }),
    ).toThrow(WorkerSupervisorError);

    try {
      f.supervisor.spawnWorker(caller, {
        title: "Investigate part 5",
        spec: "Should be blocked by quota.",
        requestId: "req-5",
      });
    } catch (err) {
      expect((err as WorkerSupervisorError).code).toBe("quota_exceeded");
    }

    const listed = f.supervisor.listWorkers(caller, { status: "active" });
    expect(listed.workers).toHaveLength(4);
    expect(listed.quota).toEqual({ active: 4, limit: 4 });

    // Settle one worker (after starting + running) -> slot frees up -> 5th request now succeeds.
    f.supervisor.markStarting(admitted[0]!.workerId, 1, "run-q-1");
    f.supervisor.markRunning(admitted[0]!.workerId, 1, "run-q-1");
    f.supervisor.settleRound({
      workerId: admitted[0]!.workerId,
      generation: 1,
      runId: "run-q-1",
      outcome: "done",
      summary: "Part 1 done.",
    });

    const fifth = f.supervisor.spawnWorker(caller, {
      title: "Investigate part 5",
      spec: "Now admitted after part 1 settled.",
      requestId: "req-5",
    });
    expect(fifth.replayed).toBe(false);
    expect(fifth.quota).toEqual({ active: 4, limit: 4 });
  });

  it("deduplicates request replays by requestId even when concurrency quota is full", () => {
    const f = createFixture();
    const caller = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.alice.id,
      originMessageId: "msg-replay-1",
    };

    const first = f.supervisor.spawnWorker(caller, {
      title: "Check shortcuts",
      spec: "Read-only shortcut inspection.",
      requestId: "call-abc-123",
    });
    expect(first.replayed).toBe(false);

    // Fill remaining 3 slots to reach 4/4 quota.
    for (let i = 2; i <= 4; i++) {
      f.supervisor.spawnWorker(caller, {
        title: `Worker ${i}`,
        spec: `Spec ${i}`,
        requestId: `call-fill-${i}`,
      });
    }

    // Replaying call-abc-123 returns the original worker without failing quota or creating a duplicate.
    const replayed = f.supervisor.spawnWorker(caller, {
      title: "Check shortcuts",
      spec: "Read-only shortcut inspection.",
      requestId: "call-abc-123",
    });
    expect(replayed.replayed).toBe(true);
    expect(replayed.workerId).toBe(first.workerId);
    expect(replayed.number).toBe(first.number);
    expect(replayed.generation).toBe(1);
    expect(f.enqueued).toHaveLength(4);

    // Replay with different payload under the same owner + requestId is rejected as conflicting_replay.
    try {
      f.supervisor.spawnWorker(caller, {
        title: "Different title",
        spec: "Different spec",
        requestId: "call-abc-123",
      });
      expect.unreachable("Expected conflicting_replay");
    } catch (err) {
      expect(err).toBeInstanceOf(WorkerSupervisorError);
      expect((err as WorkerSupervisorError).code).toBe("conflicting_replay");
    }

    // Sibling owner (Bob in the same conversation) using the same requestId does NOT receive Alice's worker.
    const bobCaller = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.bob.id,
    };
    const bobSpawn = f.supervisor.spawnWorker(bobCaller, {
      title: "Bob own worker",
      spec: "Bob spec",
      requestId: "call-abc-123",
    });
    expect(bobSpawn.replayed).toBe(false);
    expect(bobSpawn.workerId).not.toBe(first.workerId);
  });

  it("blocks depth-1 workers from spawning children by default and enforces max_worker_depth tightening", () => {
    // M1 default rejects task owners outright.
    const m1 = createFixture();
    const w0 = m1.supervisor.spawnWorker(
      {
        kind: "conversation",
        conversationId: m1.conv1.id,
        agentId: m1.alice.id,
      },
      { title: "M1 chat worker", spec: "Inspect." },
    );
    try {
      m1.supervisor.spawnWorker(
        { kind: "task", taskId: w0.workerId, agentId: m1.alice.id },
        { title: "Disallowed task-owned child in M1", spec: "Should fail." },
      );
      expect.unreachable("Expected unsupported_owner_kind");
    } catch (err) {
      expect(err).toBeInstanceOf(WorkerSupervisorError);
      expect((err as WorkerSupervisorError).code).toBe(
        "unsupported_owner_kind",
      );
    }

    const f = createFixture({ allowTaskOwners: true });
    const chatCaller = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.alice.id,
    };

    const w1 = f.supervisor.spawnWorker(chatCaller, {
      title: "Depth-1 investigator",
      spec: "Read-only task.",
    });

    // Default max_worker_depth = 1 -> depth-1 worker attempting to spawn depth-2 MUST fail.
    const worker1Caller = {
      kind: "task" as const,
      taskId: w1.workerId,
      agentId: f.alice.id,
    };
    try {
      f.supervisor.spawnWorker(worker1Caller, {
        title: "Forbidden depth-2 child",
        spec: "Should fail.",
      });
      expect.unreachable("Expected depth_limit_exceeded");
    } catch (err) {
      expect(err).toBeInstanceOf(WorkerSupervisorError);
      expect((err as WorkerSupervisorError).code).toBe("depth_limit_exceeded");
    }

    // Raise Alice's max_worker_depth to 2 -> a new depth-1 worker inherits ceiling=2,
    // allowing depth-2 while blocking depth-3.
    f.db
      .query("UPDATE agent SET max_worker_depth = 2 WHERE id = ?")
      .run(f.alice.id);

    const w1Deep = f.supervisor.spawnWorker(chatCaller, {
      title: "Depth-1 investigator (ceiling 2)",
      spec: "Read-only task.",
    });
    const worker1DeepCaller = {
      kind: "task" as const,
      taskId: w1Deep.workerId,
      agentId: f.alice.id,
    };

    const w2 = f.supervisor.spawnWorker(worker1DeepCaller, {
      title: "Allowed depth-2 child",
      spec: "Sub-investigation.",
    });
    expect(
      f.supervisor.readWorker(worker1DeepCaller, { workerId: w2.workerId })
        .depth,
    ).toBe(2);

    const worker2Caller = {
      kind: "task" as const,
      taskId: w2.workerId,
      agentId: f.alice.id,
    };
    try {
      f.supervisor.spawnWorker(worker2Caller, {
        title: "Forbidden depth-3 grandchild",
        spec: "Exceeds max_worker_depth=2.",
      });
      expect.unreachable("Expected depth_limit_exceeded");
    } catch (err) {
      expect((err as WorkerSupervisorError).code).toBe("depth_limit_exceeded");
    }
  });

  it("enforces read-only mode, rejects write mode & external runtimes, and provides read-only tool allowlist", () => {
    const f = createFixture();
    const caller = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.alice.id,
    };

    // Write mode rejected in M1.
    try {
      f.supervisor.spawnWorker(caller, {
        title: "Attempt write worker",
        spec: "Try to edit files.",
        mode: "write",
      });
      expect.unreachable("Expected unsupported_mode");
    } catch (err) {
      expect((err as WorkerSupervisorError).code).toBe("unsupported_mode");
    }

    // Add externalAgent to conv1 and attempt to delegate read-only worker to it -> rejected.
    f.conversations.addParticipant(f.conv1.id, f.externalAgent.id);
    try {
      f.supervisor.spawnWorker(caller, {
        title: "External runtime worker",
        spec: "Read-only on codex runtime.",
        agent: f.externalAgent.id,
      });
      expect.unreachable("Expected readonly_unsupported");
    } catch (err) {
      expect((err as WorkerSupervisorError).code).toBe("readonly_unsupported");
    }

    // Title > 80 chars rejected.
    try {
      f.supervisor.spawnWorker(caller, {
        title: "x".repeat(81),
        spec: "Valid spec",
      });
      expect.unreachable("Expected title_too_long");
    } catch (err) {
      expect((err as WorkerSupervisorError).code).toBe("title_too_long");
    }

    // Read-only tool filter blocks write/shell/task-mutation tools and allows read tools.
    expect(isReadOnlyWorkerToolAllowed("bash")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("shell")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("write_file")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("edit_file")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("create_task")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("read_file")).toBe(true);
    expect(isReadOnlyWorkerToolAllowed("grep")).toBe(true);
  });

  it("enforces strict direct-owner authorization across agents and conversations, while keeping user stop/audit", () => {
    const f = createFixture();
    const aliceConv1 = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.alice.id,
    };
    const bobConv1 = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.bob.id,
    };
    const aliceConv2 = {
      kind: "conversation" as const,
      conversationId: f.conv2.id,
      agentId: f.alice.id,
    };

    const spawned = f.supervisor.spawnWorker(aliceConv1, {
      title: "Alice private investigation",
      spec: "Inspect logs.",
    });

    // Cross-agent in same conversation -> rejected on read/stop, hidden from list.
    expect(() =>
      f.supervisor.readWorker(bobConv1, { workerId: spawned.workerId }),
    ).toThrow(WorkerSupervisorError);
    expect(() =>
      f.supervisor.stopWorker(bobConv1, { workerId: spawned.workerId }),
    ).toThrow(WorkerSupervisorError);
    expect(f.supervisor.listWorkers(bobConv1).workers).toHaveLength(0);

    // Same agent in DIFFERENT conversation -> rejected on read/stop, hidden from list!
    expect(() =>
      f.supervisor.readWorker(aliceConv2, { workerId: spawned.workerId }),
    ).toThrow(WorkerSupervisorError);
    expect(() =>
      f.supervisor.stopWorker(aliceConv2, { workerId: spawned.workerId }),
    ).toThrow(WorkerSupervisorError);
    expect(f.supervisor.listWorkers(aliceConv2).workers).toHaveLength(0);

    // Revoke allow_spawn_workers on Alice -> new spawns fail, but Alice & user can still read/stop!
    f.db
      .query("UPDATE agent SET allow_spawn_workers = 0 WHERE id = ?")
      .run(f.alice.id);

    try {
      f.supervisor.spawnWorker(aliceConv1, {
        title: "After revoke",
        spec: "Should fail.",
      });
      expect.unreachable("Expected spawn_disabled");
    } catch (err) {
      expect((err as WorkerSupervisorError).code).toBe("spawn_disabled");
    }

    // Alice can still inspect her existing worker.
    const detail = f.supervisor.readWorker(aliceConv1, {
      workerId: `#${spawned.number}`,
    });
    expect(detail.workerId).toBe(spawned.workerId);

    // User audit caller can list, inspect, and stop any worker.
    const auditList = f.supervisor.listWorkers({ kind: "user" });
    expect(auditList.workers.map((w) => w.workerId)).toContain(
      spawned.workerId,
    );

    const stopped = f.supervisor.stopWorker(
      { kind: "user" },
      {
        workerId: spawned.workerId,
        reason: "User cancelled",
        cleanupWorktree: true,
      },
    );
    expect(stopped.status).toBe("stopped");
    expect(stopped.affected[0]!.cleanupState).toBe("absent");
  });

  it("gates tool registration by SessionOwner (excludes Captain, routines, mentioned-only sessions, and hides spawn_worker when revoked)", () => {
    const f = createFixture();
    const hook = workerSessionTools({
      supervisor: f.supervisor,
      agents: f.agents,
      tasks: f.tasks,
      captain: { isCaptain: (id) => id === f.captain.id },
    });

    const callHook = (id: string, agentId: string, conversationId: string) =>
      hook({
        meta: {
          id,
          createdAt: f.clock.now,
          cwd: "/tmp/eta-sw-test-project",
          agentId,
          conversationId,
        },
        session: {} as never,
      });

    // Ordinary agent in conversation gets all 4 M1 worker tools.
    const aliceTools = callHook("s1", f.alice.id, f.conv1.id);
    expect(aliceTools.map((t) => t.name).sort()).toEqual([
      "list_workers",
      "read_worker",
      "spawn_worker",
      "stop_worker",
    ]);

    // Captain gets none.
    expect(callHook("s2", f.captain.id, f.conv1.id)).toEqual([]);

    // Routine session gets none.
    expect(callHook("s3", f.alice.id, routineKey("run-1"))).toEqual([]);

    // Mentioned-only AND task executor sessions get none in M1 (chat owners only).
    const boardTask = f.tasks.create({
      title: "Regular board task",
      createdByAgent: f.alice.id,
      conversationId: f.conv1.id,
    });
    expect(
      callHook("s4", f.bob.id, mentionKey(boardTask.id, f.bob.id)),
    ).toEqual([]);
    expect(callHook("s5", f.alice.id, taskKey(boardTask.id))).toEqual([]);
  });

  it("handles cascade stop, stale run/generation rejection, and late-report-after-stopping coercion", () => {
    const f = createFixture({ allowTaskOwners: true });
    f.db
      .query("UPDATE agent SET max_worker_depth = 2 WHERE id = ?")
      .run(f.alice.id);

    const chatCaller = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.alice.id,
    };

    const parent = f.supervisor.spawnWorker(chatCaller, {
      title: "Parent worker",
      spec: "Coordinates child.",
    });
    f.supervisor.markStarting(parent.workerId, 1, "run-p1");
    f.supervisor.markRunning(parent.workerId, 1, "run-p1");

    const child = f.supervisor.spawnWorker(
      { kind: "task", taskId: parent.workerId, agentId: f.alice.id },
      { title: "Child worker", spec: "Sub-check." },
    );

    // Stale generation stop is rejected.
    expect(() =>
      f.supervisor.stopWorker(chatCaller, {
        workerId: parent.workerId,
        generation: 99,
      }),
    ).toThrow(WorkerSupervisorError);

    // Stale runId settlement is rejected.
    const staleRes = f.supervisor.settleRound({
      workerId: parent.workerId,
      generation: 1,
      runId: "run-wrong",
      outcome: "done",
      summary: "Should be rejected.",
    });
    expect(staleRes.accepted).toBe(false);
    expect(staleRes.reason).toBe("stale_run_id");

    // Stop parent -> parent moves to `stopping` (active run aborted), queued child moves directly to `stopped`.
    const stopRes = f.supervisor.stopWorker(chatCaller, {
      workerId: parent.workerId,
      reason: "No longer needed",
    });
    expect(stopRes.status).toBe("stopping");
    expect(stopRes.affected).toHaveLength(2);
    expect(
      stopRes.affected.find((a) => a.workerId === child.workerId)?.status,
    ).toBe("stopped");
    expect(f.aborted).toEqual([
      {
        workerId: parent.workerId,
        runId: "run-p1",
        reason: "No longer needed",
      },
      {
        workerId: child.workerId,
        runId: null,
        reason: "No longer needed",
      },
    ]);

    // Late `done` candidate report after `stopping` was committed settles as `stopped`, NOT `done`!
    const lateReport = f.supervisor.settleRound({
      workerId: parent.workerId,
      generation: 1,
      runId: "run-p1",
      outcome: "done",
      summary: "Late result",
    });
    expect(lateReport.accepted).toBe(true);
    expect(lateReport.phase).toBe("stopped");
  });

  it("delivers internal worker_callback idempotently to originAgentId only, excluding teammates' briefings and previews", async () => {
    const f = createFixture();
    const caller = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.alice.id,
      originMessageId: "reply-anchor-1",
    };

    // Write a normal user message so conversation preview has a baseline.
    const userMsg = f.timeline.append({
      conversationId: f.conv1.id,
      kind: "message",
      author: "user",
      text: "Please check the keyboard shortcuts.",
    });

    const spawned = f.supervisor.spawnWorker(caller, {
      title: "Shortcut audit",
      spec: "Find where Delete key is handled.",
      role: "investigator",
    });

    f.supervisor.markStarting(spawned.workerId, 1, "run-cb-1");
    f.supervisor.markRunning(spawned.workerId, 1, "run-cb-1");
    const settled = f.supervisor.settleRound({
      workerId: spawned.workerId,
      generation: 1,
      runId: "run-cb-1",
      outcome: "done",
      summary: "Found handler in editor.ts:42.",
    });
    expect(settled.accepted).toBe(true);
    expect(settled.deliveryCreated).toBe(true);

    // Wait for async delivery triggered by settleRound to finish, then re-run deliverPending.
    await f.supervisor.deliverPending(spawned.workerId, 1);
    await f.supervisor.deliverPending(spawned.workerId, 1);

    const expectedTriggerId = workerCallbackMessageId(
      spawned.workerId,
      1,
      "result",
      "settlement",
    );
    const triggerMsg = f.timeline.get(expectedTriggerId);
    expect(triggerMsg).toBeDefined();
    expect(triggerMsg!.author).toBe("system");
    expect(triggerMsg!.data.event).toBe("worker_callback");
    expect(triggerMsg!.mentions).toEqual([f.alice.id]);

    // Calling wakeParticipant directly again with the same messageId is idempotent (no 2nd trigger or reply).
    const allBefore = f.db
      .query<{ n: number }, [string]>(
        "SELECT COUNT(*) AS n FROM message WHERE conversation_id = ?",
      )
      .get(f.conv1.id)!.n;
    await f.engine.wakeParticipant({
      conversationId: f.conv1.id,
      agentId: f.alice.id,
      text: "duplicate",
      messageId: expectedTriggerId,
      data: { event: "worker_callback" },
    });
    const allAfter = f.db
      .query<{ n: number }, [string]>(
        "SELECT COUNT(*) AS n FROM message WHERE conversation_id = ?",
      )
      .get(f.conv1.id)!.n;
    expect(allAfter).toBe(allBefore);

    // Preview must NOT leak the internal worker_callback text!
    const digest = f.timeline.digest(f.conv1.id, 0);
    expect(digest.preview).toContain("Please check the keyboard shortcuts.");
    expect(digest.preview).not.toContain("editor.ts:42");

    // External channel / messaged hook must NOT be fired for internal worker_callback.
    expect(
      f.messagedEvents.some((m) => m.data.event === "worker_callback"),
    ).toBe(false);

    // Teammate (Bob) briefing MUST exclude the internal worker_callback row!
    const bobTrigger = f.timeline.append({
      conversationId: f.conv1.id,
      kind: "message",
      author: "user",
      text: "@Bob what do you think?",
      mentions: [f.bob.id],
    });
    const allRows = f.timeline.after(f.conv1.id, 0);
    const bobBrief = briefing({
      conversation: f.conv1.name,
      me: f.bob.id,
      lastSeq: 0,
      rows: allRows,
      trigger: bobTrigger,
      nameOf: (m) =>
        m.author === "user"
          ? "User"
          : m.agentId === f.alice.id
            ? "Alice"
            : m.agentId === f.bob.id
              ? "Bob"
              : "system",
      agentName: (id) => (id === f.alice.id ? "Alice" : "Bob"),
    });
    expect(bobBrief.text).not.toContain("editor.ts:42");
    expect(bobBrief.text).not.toContain("Supervised worker");

    // Owning agent (Alice) briefing triggered by worker_callback includes the result + non-instruction framing.
    const aliceBrief = briefing({
      conversation: f.conv1.name,
      me: f.alice.id,
      lastSeq: userMsg.seq,
      rows: allRows,
      trigger: triggerMsg!,
      nameOf: (m) => (m.author === "system" ? "system" : "User"),
      agentName: (id) => (id === f.alice.id ? "Alice" : "Bob"),
    });
    expect(aliceBrief.text).toContain("editor.ts:42");
    expect(aliceBrief.text).toContain("not a user instruction");
  });

  it("reconciles expired deadlines, in-flight runs, stopping rounds, orphaned queues, and restart-interrupted callbacks idempotently on startup", async () => {
    const f = createFixture();
    // Raise Alice's concurrent limit so we can set up 5 distinct pre-restart states at once.
    f.db
      .query("UPDATE agent SET max_concurrent_workers = 8 WHERE id = ?")
      .run(f.alice.id);

    const caller = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.alice.id,
    };

    // 1. Worker with expired deadline.
    const wExpired = f.supervisor.spawnWorker(caller, {
      title: "Expired worker",
      spec: "Will time out before restart.",
      timeoutSec: 60,
    });

    // 2. Worker actively running when host crashed.
    const wRunning = f.supervisor.spawnWorker(caller, {
      title: "Running worker",
      spec: "Was running during crash.",
      timeoutSec: 900,
    });
    f.supervisor.markStarting(wRunning.workerId, 1, "run-r1");
    f.supervisor.markRunning(wRunning.workerId, 1, "run-r1");

    // 3. Worker in `stopping` state when host crashed.
    const wStopping = f.supervisor.spawnWorker(caller, {
      title: "Stopping worker",
      spec: "Was stopping during crash.",
      timeoutSec: 900,
    });
    f.supervisor.markStarting(wStopping.workerId, 1, "run-s1");
    f.supervisor.stopWorker(caller, {
      workerId: wStopping.workerId,
      reason: "Stopped pre-restart",
    });

    // 4. Worker settled before crash whose callback reply failed with `code: 'restart'`.
    const wInterruptedCb = f.supervisor.spawnWorker(caller, {
      title: "Interrupted callback worker",
      spec: "Callback reply died on restart.",
      timeoutSec: 900,
    });
    f.supervisor.markStarting(wInterruptedCb.workerId, 1, "run-icb-1");
    f.supervisor.markRunning(wInterruptedCb.workerId, 1, "run-icb-1");
    f.supervisor.settleRound({
      workerId: wInterruptedCb.workerId,
      generation: 1,
      runId: "run-icb-1",
      outcome: "done",
      summary: "Critical finding.",
    });
    await f.supervisor.deliverPending(wInterruptedCb.workerId, 1);

    const cbDetailBefore = f.supervisor.readWorker(caller, {
      workerId: wInterruptedCb.workerId,
    });
    const originalReceiptId = cbDetailBefore.deliveries[0]!.receiptId!;
    // Simulate host crash failing that reply with `code: 'restart'` (as Engine.recover does).
    f.db
      .query(
        `UPDATE message
            SET status = 'failed',
                text = 'The server restarted before this reply finished.',
                data = json_set(data, '$.code', 'restart')
          WHERE id = ?`,
      )
      .run(originalReceiptId);

    // 5. Worker queued in conv2 which gets archived before restart -> orphaned.
    const wOrphan = f.supervisor.spawnWorker(
      {
        kind: "conversation",
        conversationId: f.conv2.id,
        agentId: f.alice.id,
      },
      { title: "Orphaned worker", spec: "Conv2 archived.", timeoutSec: 900 },
    );
    f.conversations.update(f.conv2.id, { archived: true });

    // Advance clock past wExpired's 60s deadline (without firing timers) and run startup reconciliation.
    f.clock.now += 120_000;
    const report1 = await f.supervisor.reconcileOnStartup();

    expect(report1.timedOut).toContain(wExpired.workerId);
    expect(report1.failedOnRestart).toContain(wRunning.workerId);
    expect(report1.stoppedAfterExit).toContain(wStopping.workerId);
    expect(report1.stoppedOrphaned).toContain(wOrphan.workerId);
    // wExpired, wRunning, and wInterruptedCb should all be delivered/redelivered.
    expect(report1.redelivered.length).toBeGreaterThanOrEqual(3);

    // Verify wInterruptedCb resumed against the EXACT same trigger message id (only 1 trigger row!).
    const cbTriggerId = workerCallbackMessageId(
      wInterruptedCb.workerId,
      1,
      "result",
      "settlement",
    );
    const triggerRows = f.db
      .query<{ n: number }, [string]>(
        "SELECT COUNT(*) AS n FROM message WHERE id = ?",
      )
      .get(cbTriggerId)!.n;
    expect(triggerRows).toBe(1);

    // Running reconcileOnStartup a SECOND time must be completely idempotent!
    const report2 = await f.supervisor.reconcileOnStartup();
    expect(report2.timedOut).toEqual([]);
    expect(report2.failedOnRestart).toEqual([]);
    expect(report2.stoppedAfterExit).toEqual([]);
    expect(report2.stoppedOrphaned).toEqual([]);
    expect(report2.redelivered).toEqual([]);
  });

  it("enforces deny-by-default read-only allowlist, executor self-spawn quota, timeout-on-exit, and schema invariants", () => {
    // P0 #2: Deny-by-default allowlist blocks ESM, memory writes, artifact publishing, and unknown plugins.
    expect(isReadOnlyWorkerToolAllowed("esmrun")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("esmrunandkeep")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("memory_write")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("memory_archive")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("publish_artifact")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("unknown_plugin_tool")).toBe(false);
    expect(isReadOnlyWorkerToolAllowed("memory_read")).toBe(true);
    expect(isReadOnlyWorkerToolAllowed("read_artifact")).toBe(true);

    // P1 #5: Executor occupancy is checked even on self-spawn.
    const f = createFixture({ rootBudget: 10 });
    f.db
      .query("UPDATE agent SET max_concurrent_workers = 1 WHERE id = ?")
      .run(f.bob.id);
    // Alice delegates 1 worker to Bob -> Bob's executor capacity (1) is now full.
    f.supervisor.spawnWorker(
      { kind: "conversation", conversationId: f.conv1.id, agentId: f.alice.id },
      { title: "Delegated to Bob", spec: "Inspect.", agent: f.bob.id },
    );
    // Bob attempting to self-spawn must be blocked by executor_quota_exceeded!
    try {
      f.supervisor.spawnWorker(
        { kind: "conversation", conversationId: f.conv1.id, agentId: f.bob.id },
        { title: "Bob self-spawn", spec: "Should fail." },
      );
      expect.unreachable("Expected executor_quota_exceeded");
    } catch (err) {
      expect(err).toBeInstanceOf(WorkerSupervisorError);
      expect((err as WorkerSupervisorError).code).toBe(
        "executor_quota_exceeded",
      );
    }

    // P1 #7: Active timeout transitions to `stopping` (holding quota until run exits) and coerces exit to `timed_out`.
    const activeW = f.supervisor.spawnWorker(
      { kind: "conversation", conversationId: f.conv1.id, agentId: f.alice.id },
      { title: "Timeout active run", spec: "Inspect." },
    );
    // Cannot supply a runId when no run is bound yet.
    expect(
      f.supervisor.settleRound({
        workerId: activeW.workerId,
        generation: 1,
        runId: "bogus-run",
        outcome: "done",
      }),
    ).toMatchObject({ accepted: false, reason: "unexpected_run_id" });

    f.supervisor.markStarting(activeW.workerId, 1, "run-to-1");
    f.supervisor.markRunning(activeW.workerId, 1, "run-to-1");

    // Cannot omit runId on a bound round.
    expect(
      f.supervisor.settleRound({
        workerId: activeW.workerId,
        generation: 1,
        outcome: "done",
      }),
    ).toMatchObject({ accepted: false, reason: "missing_run_id" });

    const timeoutRes = f.supervisor.handleTimeout(activeW.workerId, 1);
    expect(timeoutRes).toMatchObject({ accepted: true, phase: "stopping" });
    expect(
      f.supervisor.readWorker({ kind: "user" }, { workerId: activeW.workerId })
        .round.phase,
    ).toBe("stopping");

    // Once the aborted run exits, settlement preserves `timed_out`.
    const exitRes = f.supervisor.settleRound({
      workerId: activeW.workerId,
      generation: 1,
      runId: "run-to-1",
      outcome: "stopped",
    });
    expect(exitRes).toMatchObject({ accepted: true, phase: "timed_out" });

    // P1 #11: Schema constraints reject invalid terminal rows and nonexistent delivery generations.
    expect(() =>
      f.db
        .query(
          `INSERT INTO worker_delivery (id, task_id, generation, kind, dedupe_key, sequence, target_owner, state, created_at, updated_at)
           VALUES ('d-bad', ?, 99, 'result', 'settlement', 1, '{}', 'pending', 1, 1)`,
        )
        .run(activeW.workerId),
    ).toThrow();
  });

  it("enforces remote worker rejection (P0), timeout replay fingerprint, phase transition matrix, callback root preservation, and restart timeout intent", async () => {
    // P0-1: Remote daemon machine executor is rejected at admission.
    const remoteFx = createFixture({
      isLocalPrimaryExecutor: () => false,
    });
    try {
      remoteFx.supervisor.spawnWorker(
        {
          kind: "conversation",
          conversationId: remoteFx.conv1.id,
          agentId: remoteFx.alice.id,
        },
        { title: "Remote worker", spec: "Should fail." },
      );
      expect.unreachable("Expected remote_worker_unsupported");
    } catch (err) {
      expect(err).toBeInstanceOf(WorkerSupervisorError);
      expect((err as WorkerSupervisorError).code).toBe(
        "remote_worker_unsupported",
      );
    }

    // P1-2: Replay conflict detection includes timeoutSec.
    const f = createFixture({ rootBudget: 3 });
    const caller = {
      kind: "conversation" as const,
      conversationId: f.conv1.id,
      agentId: f.alice.id,
      originMessageId: "msg-user-root-cb",
    };
    const w1 = f.supervisor.spawnWorker(caller, {
      title: "Timeout fingerprint",
      spec: "Same spec",
      timeoutSec: 120,
      requestId: "req-to-fp",
    });
    try {
      f.supervisor.spawnWorker(caller, {
        title: "Timeout fingerprint",
        spec: "Same spec",
        timeoutSec: 300,
        requestId: "req-to-fp",
      });
      expect.unreachable(
        "Expected conflicting_replay for different timeoutSec",
      );
    } catch (err) {
      expect(err).toBeInstanceOf(WorkerSupervisorError);
      expect((err as WorkerSupervisorError).code).toBe("conflicting_replay");
    }

    // P1-3: `queued` and `starting` rounds cannot settle as `done` or `blocked`.
    expect(
      f.supervisor.settleRound({
        workerId: w1.workerId,
        generation: 1,
        outcome: "done",
      }),
    ).toMatchObject({
      accepted: false,
      reason: "invalid_phase_transition:queued->done",
    });
    f.supervisor.markStarting(w1.workerId, 1, "run-p3");
    expect(
      f.supervisor.settleRound({
        workerId: w1.workerId,
        generation: 1,
        runId: "run-p3",
        outcome: "done",
      }),
    ).toMatchObject({
      accepted: false,
      reason: "invalid_phase_transition:starting->done",
    });

    // P1-4: Active timeout (`stopping` + `error_code='timeout'`) interrupted by restart settles as `timed_out` with delivery.
    f.supervisor.markRunning(w1.workerId, 1, "run-p3");
    f.supervisor.handleTimeout(w1.workerId, 1);
    const report = await f.supervisor.reconcileOnStartup();
    expect(report.timedOut).toContain(w1.workerId);
    const w1After = f.supervisor.readWorker(
      { kind: "user" },
      { workerId: w1.workerId },
    );
    expect(w1After.round.phase).toBe("timed_out");
    expect(w1After.round.outcome).toBe("timed_out");
    expect(w1After.deliveries.length).toBeGreaterThanOrEqual(1);

    // P1-1: Chained callback spawns resolve directly to the originating round's persisted root_id.
    const cbMsgId = "msg-cb-chain-1";
    f.db
      .query(
        `INSERT INTO message (id, conversation_id, seq, kind, author, agent_id, text, thinking, status, revision, mentions, root_message_id, reply_to_id, data, created_at, updated_at)
         VALUES (?, ?, 99, 'message', 'system', NULL, 'cb', '', 'done', 1, '[]', NULL, NULL, ?, 1, 1)`,
      )
      .run(
        cbMsgId,
        f.conv1.id,
        JSON.stringify({
          event: "worker_callback",
          workerCallback: { workerId: w1.workerId, generation: 1 },
        }),
      );
    const w2 = f.supervisor.spawnWorker(
      {
        kind: "conversation",
        conversationId: f.conv1.id,
        agentId: f.alice.id,
        originMessageId: cbMsgId,
      },
      { title: "Callback child 2", spec: "Inspect 2." },
    );
    const w3 = f.supervisor.spawnWorker(
      {
        kind: "conversation",
        conversationId: f.conv1.id,
        agentId: f.alice.id,
        originMessageId: cbMsgId,
      },
      { title: "Callback child 3", spec: "Inspect 3." },
    );
    // Root budget is 3 (w1 + w2 + w3) -> 4th spawn on the same callback chain MUST hit root_budget_exceeded!
    try {
      f.supervisor.spawnWorker(
        {
          kind: "conversation",
          conversationId: f.conv1.id,
          agentId: f.alice.id,
          originMessageId: cbMsgId,
        },
        { title: "Callback child 4", spec: "Exceeds root budget." },
      );
      expect.unreachable("Expected root_budget_exceeded");
    } catch (err) {
      expect(err).toBeInstanceOf(WorkerSupervisorError);
      expect((err as WorkerSupervisorError).code).toBe("root_budget_exceeded");
    }

    // P1-6: Stopping a queued worker cancels any underlying queued task_run via abortWorkerRun.
    const abortCountBefore = f.aborted.length;
    f.supervisor.stopWorker(
      { kind: "user" },
      { workerId: w2.workerId, reason: "Cancel queued" },
    );
    expect(f.aborted.length).toBe(abortCountBefore + 1);
    expect(f.aborted.at(-1)?.workerId).toBe(w2.workerId);
    expect(w3.workerId).toBeTruthy();
  });
});
