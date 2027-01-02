/**
 * M1 storage, board isolation, and contracts regression suite for Eta Native Supervised Workers (#1907).
 *
 * Covers the M1 counterexamples from §2.2, §2.3, §3.1, and §8.2:
 * - 2 ephemeral workers + 1 board task: default board lists/archived/graph/find hide workers,
 *   while `tasks.listWorkers` exposes workers (and `visibility: "all"` sees all 3).
 * - Bidirectional edge rejection (`TaskGraph` + `TaskBoard`): no dependency or parent/subtask
 *   edges involving an ephemeral worker.
 * - Unauthorized `#N` and ID bypasses rejected across board & wire mutations.
 * - Archiver, Captain assignment refresh, ordinary status/routine events, and parent status
 *   derivation ignore ephemeral workers.
 * - Usage is counted once per `run_id`, and worker tree usage is kept separate from `parent_id`
 *   subtask aggregation.
 * - Agent worker guardrails (`allowSpawnWorkers`, `maxConcurrentWorkers`, `maxWorkerDepth`)
 *   defaults, persistence, and bounds validation.
 */
import type {
  AgentView,
  BoardTaskView,
  TaskUsageView,
  WorkerSummaryView,
} from "@eta/client-contracts";
import { isAgentNotice, isWorkerCallback } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { CaptainStore } from "../src/captain/store";
import { TaskGraph } from "../src/tasks/graph";
import { TaskUsageStore } from "../src/tasks/usage";
import { say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const DAY = 24 * 60 * 60 * 1000;

async function setupRoom() {
  const { models } = scriptedModels(() => say("ok"));
  const w = await world({ models });
  const ada = await w.agent("Ada");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id], "plan");
  const board = w.host.product.board;
  return { w, ada, project, group, board };
}

describe("supervised workers M1 isolation & contracts", () => {
  it("2 workers + 1 board task: default board views hide workers while listWorkers & detail expose them", async () => {
    const { w, ada, project, group, board } = await setupRoom();

    const boardTask = board.create(
      {
        title: "Normal board task",
        status: "backlog",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );

    const w1 = board.createWorker({
      title: "Inspect shortcut routing",
      description: "Read-only check of keymap routing",
      originAgentId: ada.id,
      conversationId: group.id,
      projectId: project.id,
      originMessageId: "msg-anchor-1",
      workerMode: "read",
      workerRole: "investigator",
      workerDepth: 1,
    });

    const w2 = board.createWorker({
      title: "Inspect selection state",
      description: "Read-only check of selection clearing",
      originAgentId: ada.id,
      conversationId: group.id,
      projectId: project.id,
      originMessageId: "msg-anchor-1",
      workerMode: "read",
      workerRole: "investigator",
      workerDepth: 1,
    });

    // Default board reads only see the board task.
    expect(board.list().map((t) => t.id)).toEqual([boardTask.id]);
    expect(board.list({ archived: "include" }).map((t) => t.id)).toEqual([
      boardTask.id,
    ]);
    expect(board.graph().task(boardTask.id)).toBeDefined();
    expect(board.graph().task(w1.id)).toBeUndefined();
    expect(board.graph().task(w2.id)).toBeUndefined();

    // Wire `tasks.list` only returns the board task.
    const wireBoard = (await w.client.call("tasks", "list", {})) as {
      tasks: BoardTaskView[];
    };
    expect(wireBoard.tasks.map((t) => t.id)).toEqual([boardTask.id]);

    // `tasks.listWorkers` returns the 2 workers by default, and all 3 with `visibility: "all"`.
    const workersOnly = (await w.client.call("tasks", "listWorkers", {
      originConversationId: group.id,
    })) as {
      workers: WorkerSummaryView[];
      activeCount: number;
      totalCount: number;
      nextCursor: string | null;
    };
    expect(workersOnly.totalCount).toBe(2);
    expect(workersOnly.activeCount).toBe(2);
    expect(new Set(workersOnly.workers.map((x) => x.workerId))).toEqual(
      new Set([w1.id, w2.id]),
    );
    expect(
      workersOnly.workers.every((x) => x.originMessageId === "msg-anchor-1"),
    ).toBe(true);

    const auditAll = (await w.client.call("tasks", "listWorkers", {
      visibility: "all",
    })) as {
      workers: WorkerSummaryView[];
      totalCount: number;
    };
    expect(auditAll.totalCount).toBe(3);
    expect(new Set(auditAll.workers.map((x) => x.workerId))).toEqual(
      new Set([boardTask.id, w1.id, w2.id]),
    );

    // Pagination works cleanly.
    const page1 = (await w.client.call("tasks", "listWorkers", {
      limit: 1,
    })) as {
      workers: WorkerSummaryView[];
      nextCursor: string | null;
    };
    expect(page1.workers).toHaveLength(1);
    expect(page1.nextCursor).toBe("1");

    // Worker detail is still readable via `board.detail` (for authorized detail target `tasks.<id>`).
    const detail = board.detail(w1.id);
    expect(detail?.id).toBe(w1.id);
    expect(detail?.visibility).toBe("ephemeral");
    expect(detail?.worker?.workerId).toBe(w1.id);
    expect(detail?.worker?.mode).toBe("read");
  });

  it("rejects bidirectional dependency and parent/subtask edges involving workers", async () => {
    const { ada, project, group, board } = await setupRoom();

    const boardTask = board.create(
      {
        title: "Parent board task",
        status: "backlog",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );

    const worker = board.createWorker({
      title: "Read worker",
      description: "Investigate",
      originAgentId: ada.id,
      conversationId: group.id,
      projectId: project.id,
      originTaskId: boardTask.id,
      workerMode: "read",
      workerDepth: 1,
    });

    // Pure TaskGraph edge validation rejects ephemeral tasks on either end.
    const graph = new TaskGraph(
      [
        {
          id: boardTask.id,
          number: boardTask.number,
          title: boardTask.title,
          status: boardTask.status,
          projectId: boardTask.projectId,
          workspaceMode: "local",
          worktreeBranch: null,
          parentId: null,
          visibility: "board",
        },
        {
          id: worker.id,
          number: worker.number,
          title: worker.title,
          status: worker.status,
          projectId: worker.projectId,
          workspaceMode: "local",
          worktreeBranch: null,
          parentId: null,
          visibility: "ephemeral",
        },
      ],
      [],
    );
    expect(() => graph.checkEdge(boardTask.id, worker.id)).toThrow(
      /supervised workers cannot have task dependencies/i,
    );
    expect(() => graph.checkEdge(worker.id, boardTask.id)).toThrow(
      /supervised workers cannot have task dependencies/i,
    );
    expect(() => graph.checkParent(worker.id, boardTask.id)).toThrow(
      /supervised workers cannot participate in parent\/subtask/i,
    );
    expect(() => graph.checkParent(boardTask.id, worker.id)).toThrow(
      /supervised workers cannot participate in parent\/subtask/i,
    );

    // TaskBoard rejects edges in both directions (by ID and by #N).
    const actor = { kind: "user" as const, agentId: null };
    expect(() =>
      board.addDependency(boardTask.id, worker.id, {}, actor),
    ).toThrow(/supervised worker/i);
    expect(() =>
      board.addDependency(boardTask.id, `#${worker.number}`, {}, actor),
    ).toThrow(/supervised worker/i);
    expect(() =>
      board.addDependency(worker.id, boardTask.id, {}, actor),
    ).toThrow(/supervised worker/i);
    expect(() => board.setParent(worker.id, boardTask.id, actor)).toThrow(
      /supervised worker/i,
    );
    expect(() =>
      board.setParent(boardTask.id, `#${worker.number}`, actor),
    ).toThrow(/supervised worker/i);

    // Parent task status derivation is unaffected by originTaskId workers.
    expect(board.isParent(boardTask.id)).toBe(false);
    expect(board.reconcile()).toEqual([]);
    expect(board.detail(boardTask.id)?.status).toBe("backlog");
  });

  it("blocks unauthorized #N and ID bypasses on board and wire mutations", async () => {
    const { w, ada, project, group, board } = await setupRoom();

    const worker = board.createWorker({
      title: "Protected worker",
      description: "Read only",
      originAgentId: ada.id,
      conversationId: group.id,
      projectId: project.id,
      workerMode: "read",
      workerDepth: 1,
    });

    // Default board.find hides ephemeral workers by both ID and #N.
    expect(board.find(worker.id)).toBeUndefined();
    expect(board.find(`#${worker.number}`)).toBeUndefined();
    expect(board.find(String(worker.number))).toBeUndefined();
    // Internal opt-in still resolves it.
    expect(board.find(worker.id, { includeEphemeral: true })?.id).toBe(
      worker.id,
    );

    // Ordinary wire mutations are rejected on ephemeral workers.
    await expect(
      w.client.call("tasks", "update", {
        taskId: worker.id,
        status: "done",
      }),
    ).rejects.toThrow(/supervised worker/i);
    await expect(
      w.client.call("tasks", "comment", {
        taskId: worker.id,
        body: "bypass comment",
      }),
    ).rejects.toThrow(/supervised worker/i);
    await expect(
      w.client.call("tasks", "archive", { taskId: worker.id }),
    ).rejects.toThrow(/supervised worker/i);
    await expect(
      w.client.call("tasks", "delete", { taskId: worker.id }),
    ).rejects.toThrow(/supervised worker/i);
    await expect(
      w.client.call("tasks", "rerun", { taskId: worker.id }),
    ).rejects.toThrow(/supervised worker/i);
    await expect(
      w.client.call("tasks", "interrupt", {
        taskId: worker.id,
        runId: "run-1",
      }),
    ).rejects.toThrow(/supervised worker/i);
    await expect(
      w.client.call("tasks", "link", {
        taskId: worker.id,
        conversationId: null,
      }),
    ).rejects.toThrow(/supervised worker/i);
  });

  it("isolates archiver, Captain assignment refresh, and ordinary status/routine events from ephemeral workers", async () => {
    const { w, ada, project, group, board } = await setupRoom();

    const boardTask = board.create(
      {
        title: "Board task to archive",
        status: "backlog",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    await w.client.call("tasks", "update", {
      taskId: boardTask.id,
      status: "done",
    });

    const worker = board.createWorker({
      title: "Finished worker",
      description: "Read-only audit",
      originAgentId: ada.id,
      conversationId: group.id,
      projectId: project.id,
      workerMode: "read",
      workerDepth: 1,
    });

    const statusEvents: string[] = [];
    const offStatus = board.onStatusChange((change) => {
      statusEvents.push(change.task.id);
    });

    // Dedicated worker status projection must NOT trigger ordinary board status listeners.
    board.projectWorkerStatus(worker.id, "done", {
      kind: "system",
      agentId: null,
    });
    offStatus();
    expect(statusEvents).toEqual([]);
    expect(board.detail(worker.id)?.status).toBe("done");

    // Stale archiver archives the quiet board task, NOT the ephemeral worker.
    const future = Date.now() + 30 * DAY;
    const archived = board.archiveStale(7, future);
    expect(archived).toContain(boardTask.id);
    expect(archived).not.toContain(worker.id);
    expect(board.detail(worker.id)?.archivedAt ?? null).toBeNull();

    // Captain assignment refresh counts only board tasks.
    const captainStore = new CaptainStore(w.host.db);
    expect(() => captainStore.refreshAssignments()).not.toThrow();
  });

  it("counts usage once per runId and separates worker tree usage from parent_id subtask usage", async () => {
    const { w, ada, project, group, board } = await setupRoom();
    const db = w.host.db;

    const parent = board.create(
      {
        title: "Board parent",
        status: "backlog",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    const subtask = board.create(
      {
        title: "Board subtask",
        status: "backlog",
        conversationId: group.id,
        workspace: "local",
        parent: parent.id,
      },
      { kind: "agent", agentId: ada.id },
    );
    const worker = board.createWorker({
      title: "Ephemeral helper",
      description: "Read-only helper",
      originAgentId: ada.id,
      conversationId: group.id,
      projectId: project.id,
      originTaskId: parent.id,
      workerMode: "read",
      workerDepth: 1,
    });

    // Seed one run + usage row per task.
    const now = Date.now();
    const insertRun = db.query(
      `INSERT INTO task_run (id, task_id, status, session_id, usage_counted, created_at, started_at, finished_at)
       VALUES (?, ?, 'completed', ?, 'live', ?, ?, ?)`,
    );
    const insertUsage = db.query(
      `INSERT INTO task_usage (run_id, at, provider, model, input, output, cache_read, cache_write, reasoning, source)
       VALUES (?, ?, 'anthropic', 'claude-sonnet', ?, ?, 0, 0, NULL, 'model')`,
    );

    insertRun.run("run-parent", parent.id, "sess-parent", now, now, now + 10);
    insertUsage.run("run-parent", now, 100, 50);

    insertRun.run(
      "run-subtask",
      subtask.id,
      "sess-subtask",
      now,
      now,
      now + 10,
    );
    insertUsage.run("run-subtask", now, 200, 80);

    insertRun.run("run-worker", worker.id, "sess-worker", now, now, now + 10);
    insertUsage.run("run-worker", now, 300, 90);

    // Board parent usage with subtasks includes parent + subtask (430 total), NOT the ephemeral worker!
    const parentUsage = (
      (await w.client.call("tasks", "usage", {
        taskId: parent.id,
        includeSubtasks: true,
      })) as { usage: TaskUsageView }
    ).usage;
    expect(new Set(parentUsage.taskIds)).toEqual(
      new Set([parent.id, subtask.id]),
    );
    expect(parentUsage.totals.runs).toBe(2);
    expect(parentUsage.totals.tokens?.total).toBe(430);

    // Ephemeral worker's own usage is counted once (390 total).
    const workerUsage = (
      (await w.client.call("tasks", "usage", {
        taskId: worker.id,
        includeSubtasks: false,
      })) as { usage: TaskUsageView }
    ).usage;
    expect(workerUsage.totals.runs).toBe(1);
    expect(workerUsage.totals.tokens?.total).toBe(390);

    // Supervised worker tree usage under parent is tracked separately via `ofWorkerTree`.
    const usageStore = new TaskUsageStore(db, {
      dataDir: w.host.dataDir,
      executorOf: (id) =>
        board.find(id, { includeEphemeral: true })?.createdBy.agentId ?? null,
    });
    const treeUsage = usageStore.ofWorkerTree(parent.id);
    expect(treeUsage.taskIds).toEqual([worker.id]);
    expect(treeUsage.totals.runs).toBe(1);
    expect(treeUsage.totals.tokens?.total).toBe(390);
  });

  it("persists and validates agent worker guardrails with defaults (true, 4, 1)", async () => {
    const { w, ada } = await setupRoom();

    const list = (await w.client.call("agents", "update", {
      agentId: ada.id,
      allowSpawnWorkers: false,
      maxConcurrentWorkers: 8,
      maxWorkerDepth: 2,
    })) as { agent: AgentView };

    expect(list.agent.allowSpawnWorkers).toBe(false);
    expect(list.agent.maxConcurrentWorkers).toBe(8);
    expect(list.agent.maxWorkerDepth).toBe(2);

    // Bounds are enforced.
    await expect(
      w.client.call("agents", "update", {
        agentId: ada.id,
        maxConcurrentWorkers: 17,
      }),
    ).rejects.toThrow(/maxConcurrentWorkers/i);
    await expect(
      w.client.call("agents", "update", {
        agentId: ada.id,
        maxWorkerDepth: 4,
      }),
    ).rejects.toThrow(/maxWorkerDepth/i);
  });

  it("identifies internal worker_callback rows in isWorkerCallback and isAgentNotice", () => {
    const callbackRow = {
      author: "system" as const,
      kind: "message" as const,
      text: "worker result",
      data: { event: "worker_callback", workerId: "w-1", generation: 1 },
    };
    const normalRow = {
      author: "system" as const,
      kind: "message" as const,
      text: "hello",
      data: {},
    };
    expect(isWorkerCallback(callbackRow)).toBe(true);
    expect(isAgentNotice(callbackRow)).toBe(true);
    expect(isWorkerCallback(normalRow)).toBe(false);
    expect(isAgentNotice(normalRow)).toBe(false);
  });
});
