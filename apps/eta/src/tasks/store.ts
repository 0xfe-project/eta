import type {
  BoardTaskStatus,
  BoardTaskView,
  TaskActivityKind,
  TaskActivityView,
  TaskActor,
  TaskRunStatus,
  TaskVisibility,
  TaskWorkspaceMode,
  WorkerMode,
  WorkerOwnerKind,
  WorkerPhase,
  WorkerWorkspaceCleanupState,
} from "@eta/client-contracts";
/**
 * The task board's rows.
 *
 * A task is a number, a title, a status, an executor and a timeline. The timeline is the record:
 * every change writes its activity in the same transaction as the change, so "what happened to
 * this" is a read and not a reconstruction, and a card can show the last thing that happened
 * without asking anyone.
 */
import type { Database } from "bun:sqlite";
import { dedupeBranchName, resolveTaskBranch, shortTaskId } from "./branch";
import { defaultWorkspaceRegistry } from "./workspaces";

/** A task as stored: the view, and the description only its own page shows. */
export interface TaskRecord extends BoardTaskView {
  description: string;
  projectId: string | null;
  workspaceMode: TaskWorkspaceMode;
  /** Concrete workspace adapter id (`git-twig`, `git-worktree`, `layerfs`, `local`, …); null on legacy rows. */
  workspaceAdapter: string | null;
  /** The branch or commit the worktree starts at, as the proposer named it; null is the checkout's HEAD. */
  baseBranch: string | null;
  captainAssignmentId: string | null;
  captainMessageId: string | null;
  /** The task it is a subtask of. */
  parentId: string | null;
  /** The agent that executes it, when that is not the maker; null is the maker. */
  assigneeAgentId: string | null;
  worktreePath: string | null;
  worktreeBranch: string | null;
  originConversationId: string | null;
  visibility: TaskVisibility;
  originAgentId: string | null;
  originMessageId: string | null;
  originTaskId: string | null;
  workerDepth: number;
  workerMode: WorkerMode | null;
  workerRole: string | null;
}

export interface WorkerStoreFilter {
  originConversationId?: string | undefined;
  originMessageId?: string | undefined;
  originTaskId?: string | undefined;
  originAgentId?: string | undefined;
  visibility?: "ephemeral" | "all" | undefined;
}

export interface WorkerRoundSnapshot {
  taskId: string;
  generation: number;
  rootId: string;
  ownerKind: WorkerOwnerKind;
  originLane: string | null;
  executorId: string | null;
  modelOverride: string | null;
  currentRunId: string | null;
  requestId: string | null;
  ownershipVersion: number;
  lastConsumedSeq: number;
  phase: WorkerPhase;
  deadlineAt: number | null;
  stopReason: string | null;
  outcome: string | null;
  summary: string | null;
  errorCode: string | null;
  resultRef: string | null;
  createdAt: number;
  updatedAt: number;
  settledAt: number | null;
  cleanupState?: WorkerWorkspaceCleanupState;
}

/**
 * The agent that executes a task — runs it, on whose machine, in whose session: the assignee when
 * one was named, else the maker. A task the user made has only its assignee; a task made before
 * assignees existed has only its maker. Everything that asks "who runs this" asks here.
 */
export function executorOf(task: {
  assigneeAgentId: string | null;
  createdBy: { agentId: string | null };
}): string | null {
  return task.assigneeAgentId ?? task.createdBy.agentId;
}

/**
 * The agent that works in a run: a mentioned agent's own (`agentId`), else the task's executor.
 * Null for a task no agent executes. What a run's events are by, and what a run record carries
 * (`TaskRunView.workingAgentId`), so no reader has to work out who ran it.
 */
export function workingAgentOf(
  task: {
    assigneeAgentId: string | null;
    createdBy: { agentId: string | null };
  },
  run: { agentId: string | null },
): string | null {
  return run.agentId ?? executorOf(task);
}

export interface NewTask {
  title: string;
  description?: string | undefined;
  status?: BoardTaskStatus | undefined;
  /** The agent that makes it, and executes it unless someone else is assigned; absent is the user (a task that cannot run). */
  createdByAgent?: string | undefined;
  /** The agent that executes it, when that is not the maker. */
  assigneeAgent?: string | undefined;
  /** The branch or commit its worktree starts at; null is the project checkout's HEAD. */
  baseBranch?: string | null | undefined;
  /** Optional requested semantic git branch for `worktree` mode; resolved and deduped on create. */
  worktreeBranch?: string | null | undefined;
  captainAssignmentId?: string | null | undefined;
  captainMessageId?: string | null | undefined;
  /** The task it is a subtask of; checking it is the graph's. */
  parentId?: string | null | undefined;
  /** Where it is discussed, and, for good, where it came from. */
  conversationId?: string | undefined;
  projectId?: string | undefined;
  workspaceMode?: TaskWorkspaceMode | undefined;
  /** Optional concrete workspace adapter id persisted alongside `workspaceMode`. */
  workspaceAdapter?: string | null | undefined;
  /** More for the `created` entry, e.g. the draft this task was confirmed from. */
  origin?: Record<string, unknown> | undefined;
  /** Board visibility (`"board"` default; `"ephemeral"` for supervised workers). */
  visibility?: TaskVisibility | undefined;
  /** Supervising agent that spawned this worker. */
  originAgentId?: string | null | undefined;
  /** Originating chat reply message id anchor (if spawned from chat). */
  originMessageId?: string | null | undefined;
  /** Originating parent task id (if spawned from a task/worker). */
  originTaskId?: string | null | undefined;
  /** Nesting depth (`0` for board tasks, `1..3` for supervised workers). */
  workerDepth?: number | undefined;
  /** Supervised worker execution mode (`"read"` | `"write"`). */
  workerMode?: WorkerMode | null | undefined;
  /** Optional short worker role label (e.g. `"investigator"`, `"reviewer"`). */
  workerRole?: string | null | undefined;
}

export interface TaskChanges {
  title?: string | undefined;
  description?: string | undefined;
  status?: BoardTaskStatus | undefined;
  /** Null unlinks. */
  conversationId?: string | null | undefined;
  /**
   * Why the status changed, kept on its entry, when the system moved it for a reason a later
   * change has to recognize (`dependency_cancelled`).
   */
  statusReason?: string | undefined;
  /** More about that reason, kept beside it on the entry (a failed run's `runId` and `error`). */
  statusData?: Record<string, unknown> | undefined;
}

/** One edge of the graph as stored: `taskId` waits for `dependsOnId`. */
export interface DependencyRecord {
  taskId: string;
  dependsOnId: string;
  requireDone: boolean;
  createdAt: number;
}

interface DependencyRow {
  task_id: string;
  depends_on_id: string;
  require_done: number;
  created_at: number;
}

const dependencyOf = (row: DependencyRow): DependencyRecord => ({
  taskId: row.task_id,
  dependsOnId: row.depends_on_id,
  requireDone: row.require_done === 1,
  createdAt: row.created_at,
});

interface TaskRow {
  number: number;
  id: string;
  title: string;
  description: string;
  status: string;
  created_by_agent: string | null;
  conversation_id: string | null;
  project_id: string | null;
  workspace_mode: string;
  workspace_adapter: string | null;
  base_branch: string | null;
  captain_assignment_id: string | null;
  captain_message_id: string | null;
  parent_id: string | null;
  assignee_agent: string | null;
  worktree_path: string | null;
  worktree_branch: string | null;
  origin_conversation_id: string | null;
  visibility: string;
  origin_agent_id: string | null;
  origin_message_id: string | null;
  origin_task_id: string | null;
  worker_depth: number;
  worker_mode: string | null;
  worker_role: string | null;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
  archived_by: string | null;
  comments: number;
  run_status: string | null;
  run_started_at: number | null;
}

interface ActivityRow {
  id: string;
  task_id: string;
  run_id: string | null;
  kind: string;
  actor: string;
  actor_agent: string | null;
  body: string | null;
  data: string;
  created_at: number;
}

const recordOf = (row: TaskRow): TaskRecord => ({
  id: row.id,
  number: row.number,
  title: row.title,
  description: row.description,
  status: row.status as BoardTaskStatus,
  projectId: row.project_id,
  workspaceMode: row.workspace_mode as TaskWorkspaceMode,
  workspaceAdapter: row.workspace_adapter ?? null,
  baseBranch: row.base_branch,
  captainAssignmentId: row.captain_assignment_id,
  captainMessageId: row.captain_message_id,
  parentId: row.parent_id,
  assigneeAgentId: row.assignee_agent,
  worktreePath: row.worktree_path,
  worktreeBranch: row.worktree_branch,
  originConversationId: row.origin_conversation_id,
  visibility: (row.visibility === "ephemeral"
    ? "ephemeral"
    : "board") as TaskVisibility,
  originAgentId: row.origin_agent_id ?? null,
  originMessageId: row.origin_message_id ?? null,
  originTaskId: row.origin_task_id ?? null,
  workerDepth: row.worker_depth ?? 0,
  workerMode: (row.worker_mode as WorkerMode | null) ?? null,
  workerRole: row.worker_role ?? null,
  runStatus: row.run_status as TaskRunStatus | null,
  runStartedAt: row.run_started_at,
  createdBy:
    row.created_by_agent === null
      ? { kind: "user", agentId: null }
      : { kind: "agent", agentId: row.created_by_agent },
  conversationId: row.conversation_id,
  comments: row.comments,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  archivedAt: row.archived_at,
  archivedBy: row.archived_by,
});

const activityOf = (row: ActivityRow): TaskActivityView => {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(row.data);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    // A column that holds JSON can hold anything; a bad one degrades to empty.
  }
  return {
    id: row.id,
    kind: row.kind as TaskActivityKind,
    runId: row.run_id,
    actor: { kind: row.actor as TaskActor["kind"], agentId: row.actor_agent },
    body: row.body,
    data,
    createdAt: row.created_at,
  };
};

/**
 * A task with its comment count and its executor's newest run's status and start, which the board
 * and every card show: a mentioned agent answering is not the task running.
 */
const SELECT_TASK = `
  SELECT t.*,
         (SELECT COUNT(*) FROM task_activity a WHERE a.task_id = t.id AND a.kind = 'comment') AS comments,
         (SELECT r.status FROM task_run r WHERE r.task_id = t.id AND r.agent_id IS NULL ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1) AS run_status,
         (SELECT COALESCE(r.started_at, r.created_at) FROM task_run r WHERE r.task_id = t.id AND r.agent_id IS NULL ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1) AS run_started_at
    FROM task t`;

/** The kinds that put a task away and bring it back: the only entries that do not bring it back. */
const ARCHIVE_KINDS: readonly TaskActivityKind[] = ["archived", "unarchived"];

/** The ends of a run: the one an archive stopped does not bring its task back. */
const RUN_ENDS: readonly TaskActivityKind[] = [
  "run_completed",
  "run_failed",
  "run_interrupted",
];

export class TaskStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /**
   * Make a task, with its number and its first entry, in one write: a task whose timeline starts
   * in the middle is wrong, and so is a number given out twice.
   */
  create(input: NewTask): TaskRecord {
    const id = crypto.randomUUID();
    const now = Date.now();
    const status = input.status ?? "todo";
    const visibility: TaskVisibility = input.visibility ?? "board";
    const originAgentId = input.originAgentId ?? null;
    const originMessageId = input.originMessageId ?? null;
    const originTaskId = input.originTaskId ?? null;
    const workerMode = input.workerMode ?? null;
    const workerRole = input.workerRole ?? null;
    const workerDepth =
      visibility === "ephemeral" ? (input.workerDepth ?? 1) : 0;
    if (visibility === "ephemeral") {
      if (input.parentId !== undefined && input.parentId !== null) {
        throw new Error("supervised workers cannot have a parent task");
      }
      if (
        (input.captainAssignmentId !== undefined &&
          input.captainAssignmentId !== null) ||
        (input.captainMessageId !== undefined &&
          input.captainMessageId !== null)
      ) {
        throw new Error(
          "supervised workers cannot inherit a Captain assignment",
        );
      }
      if (workerMode !== "read" && workerMode !== "write") {
        throw new Error(
          'supervised workers require workerMode ("read" or "write")',
        );
      }
      if (originAgentId === null || originAgentId.trim() === "") {
        throw new Error("supervised workers require originAgentId");
      }
      if (
        !Number.isInteger(workerDepth) ||
        workerDepth < 1 ||
        workerDepth > 3
      ) {
        throw new RangeError("supervised worker depth must be between 1 and 3");
      }
      if (originTaskId === null && input.conversationId === undefined) {
        throw new Error(
          "supervised workers require a valid owner (originTaskId or conversationId)",
        );
      }
    }
    const workspaceMode = input.workspaceMode ?? "local";
    const workspaceAdapter =
      input.workspaceAdapter ?? (workspaceMode === "local" ? "local" : null);
    this.#db.transaction(() => {
      let worktreeBranch: string | null = null;
      if (workspaceMode === "worktree") {
        const rawCandidate = resolveTaskBranch({
          requestedBranch: input.worktreeBranch,
          title: input.title,
          taskId: id,
          base: input.baseBranch,
        });
        const normalizer =
          workspaceAdapter === null
            ? undefined
            : defaultWorkspaceRegistry.get(workspaceAdapter)?.normalizeBranch;
        const candidate =
          normalizer === undefined
            ? rawCandidate
            : normalizer(rawCandidate, shortTaskId(id));
        const taken = new Set<string>();
        if (input.projectId !== undefined && input.projectId !== null) {
          for (const row of this.#db
            .query<{ worktree_branch: string }, [string]>(
              "SELECT worktree_branch FROM task WHERE project_id = ? AND worktree_branch IS NOT NULL",
            )
            .all(input.projectId)) {
            taken.add(row.worktree_branch);
          }
        }
        if (normalizer !== undefined) {
          let chosen = candidate;
          if (taken.has(chosen)) {
            for (let suffix = 2; suffix < 10_000; suffix += 1) {
              const probe = normalizer(
                `${candidate}-${suffix}`,
                shortTaskId(id),
              );
              if (!taken.has(probe)) {
                chosen = probe;
                break;
              }
            }
          }
          worktreeBranch = chosen;
        } else {
          worktreeBranch = dedupeBranchName(candidate, taken, {
            base: input.baseBranch,
            taskId: id,
          });
        }
      }
      this.#db
        .query(
          `INSERT INTO task
             (id, title, description, status, created_by_agent, assignee_agent, conversation_id, origin_conversation_id,
              project_id, workspace_mode, workspace_adapter, base_branch, worktree_branch, captain_assignment_id, captain_message_id,
              parent_id, visibility, origin_agent_id, origin_message_id, origin_task_id, worker_depth, worker_mode, worker_role,
              created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.title,
          input.description ?? "",
          status,
          input.createdByAgent ?? null,
          input.assigneeAgent ?? null,
          input.conversationId ?? null,
          input.conversationId ?? null,
          input.projectId ?? null,
          workspaceMode,
          workspaceAdapter,
          input.baseBranch ?? null,
          worktreeBranch,
          input.captainAssignmentId ?? null,
          input.captainMessageId ?? null,
          input.parentId ?? null,
          visibility,
          originAgentId,
          originMessageId,
          originTaskId,
          workerDepth,
          workerMode,
          workerRole,
          now,
          now,
        );
      this.#log(
        id,
        "created",
        input.createdByAgent === undefined
          ? { kind: "user", agentId: null }
          : { kind: "agent", agentId: input.createdByAgent },
        { data: { status, ...input.origin } },
      );
    })();
    return this.get(id)!;
  }

  get(id: string): TaskRecord | undefined {
    const row = this.#db
      .query<TaskRow, [string]>(`${SELECT_TASK} WHERE t.id = ?`)
      .get(id);
    return row === null ? undefined : recordOf(row);
  }

  /** A board task by id; returns undefined for ephemeral supervised workers. */
  getBoard(id: string): TaskRecord | undefined {
    const row = this.#db
      .query<TaskRow, [string]>(
        `${SELECT_TASK} WHERE t.id = ? AND t.visibility = 'board'`,
      )
      .get(id);
    return row === null ? undefined : recordOf(row);
  }

  /** A task by id or by number across all visibilities (internal lookup). */
  find(idOrNumber: string): TaskRecord | undefined {
    const byId = this.get(idOrNumber);
    if (byId !== undefined) return byId;
    if (!/^#?\d+$/.test(idOrNumber)) return undefined;
    const row = this.#db
      .query<TaskRow, [number]>(`${SELECT_TASK} WHERE t.number = ?`)
      .get(Number(idOrNumber.replace("#", "")));
    return row === null ? undefined : recordOf(row);
  }

  /** A board task by id or number; ignores ephemeral supervised workers. */
  findBoard(idOrNumber: string): TaskRecord | undefined {
    const task = this.find(idOrNumber);
    return task?.visibility === "board" ? task : undefined;
  }

  /** An ephemeral supervised worker by id or number; ignores ordinary board tasks. */
  findWorker(idOrNumber: string): TaskRecord | undefined {
    const task = this.find(idOrNumber);
    return task?.visibility === "ephemeral" ? task : undefined;
  }

  /** The board (board visibility only): the task touched last first. */
  list(): TaskRecord[] {
    return this.listBoard();
  }

  /** Explicit board-only read path (`visibility = 'board'`). */
  listBoard(): TaskRecord[] {
    return this.#db
      .query<TaskRow, []>(
        `${SELECT_TASK} WHERE t.visibility = 'board' ORDER BY t.updated_at DESC, t.number DESC`,
      )
      .all()
      .map(recordOf);
  }

  /** Explicit worker read path (`visibility = 'ephemeral'` by default, or `'all'` when auditing). */
  listWorkers(filter: WorkerStoreFilter = {}): TaskRecord[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filter.visibility !== "all") {
      clauses.push("t.visibility = 'ephemeral'");
    }
    if (filter.originConversationId !== undefined) {
      clauses.push("t.origin_conversation_id = ?");
      params.push(filter.originConversationId);
    }
    if (filter.originMessageId !== undefined) {
      clauses.push("t.origin_message_id = ?");
      params.push(filter.originMessageId);
    }
    if (filter.originTaskId !== undefined) {
      clauses.push("t.origin_task_id = ?");
      params.push(filter.originTaskId);
    }
    if (filter.originAgentId !== undefined) {
      clauses.push("t.origin_agent_id = ?");
      params.push(filter.originAgentId);
    }
    const where = clauses.length === 0 ? "" : `WHERE ${clauses.join(" AND ")}`;
    return this.#db
      .query<TaskRow, (string | number)[]>(
        `${SELECT_TASK} ${where} ORDER BY t.created_at DESC, t.number DESC`,
      )
      .all(...params)
      .map(recordOf);
  }

  /** Internal full read path across both board tasks and ephemeral workers. */
  listAll(): TaskRecord[] {
    return this.#db
      .query<TaskRow, []>(
        `${SELECT_TASK} ORDER BY t.updated_at DESC, t.number DESC`,
      )
      .all()
      .map(recordOf);
  }

  /** Switch a task's visibility (e.g. when promoting a supervised worker to the board). */
  setVisibility(id: string, visibility: TaskVisibility): void {
    this.#db
      .query("UPDATE task SET visibility = ?, updated_at = ? WHERE id = ?")
      .run(visibility, Date.now(), id);
  }

  /** Read the latest `worker_round` (highest generation) and workspace cleanup state per worker task id. */
  latestWorkerRounds(
    taskIds?: readonly string[],
  ): Map<string, WorkerRoundSnapshot> {
    if (taskIds !== undefined && taskIds.length === 0) return new Map();
    const filterSql =
      taskIds === undefined
        ? ""
        : `WHERE wr.task_id IN (${taskIds.map(() => "?").join(", ")})`;
    const rows = this.#db
      .query<
        {
          task_id: string;
          generation: number;
          root_id: string;
          owner_kind: string;
          origin_lane: string | null;
          executor_id: string | null;
          model_override: string | null;
          current_run_id: string | null;
          request_id: string | null;
          ownership_version: number;
          last_consumed_seq: number;
          phase: string;
          deadline_at: number | null;
          stop_reason: string | null;
          outcome: string | null;
          summary: string | null;
          error_code: string | null;
          result_ref: string | null;
          created_at: number;
          updated_at: number;
          settled_at: number | null;
          cleanup_state: string | null;
        },
        string[]
      >(
        `SELECT wr.*, ww.cleanup_state
           FROM worker_round wr
           LEFT JOIN worker_workspace ww ON ww.task_id = wr.task_id
           ${filterSql}
          ORDER BY wr.task_id, wr.generation DESC`,
      )
      .all(...(taskIds ?? []));
    const out = new Map<string, WorkerRoundSnapshot>();
    for (const row of rows) {
      if (out.has(row.task_id)) continue;
      out.set(row.task_id, {
        taskId: row.task_id,
        generation: row.generation,
        rootId: row.root_id,
        ownerKind: row.owner_kind as WorkerOwnerKind,
        originLane: row.origin_lane,
        executorId: row.executor_id,
        modelOverride: row.model_override,
        currentRunId: row.current_run_id,
        requestId: row.request_id,
        ownershipVersion: row.ownership_version,
        lastConsumedSeq: row.last_consumed_seq,
        phase: row.phase as WorkerPhase,
        deadlineAt: row.deadline_at,
        stopReason: row.stop_reason,
        outcome: row.outcome,
        summary: row.summary,
        errorCode: row.error_code,
        resultRef: row.result_ref,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        settledAt: row.settled_at,
        ...(row.cleanup_state === null
          ? {}
          : {
              cleanupState: row.cleanup_state as WorkerWorkspaceCleanupState,
            }),
      });
    }
    return out;
  }

  /**
   * Change a task, one entry per field that really changed: "status, title" as one entry cannot
   * answer when it moved to review. A change that changes nothing writes nothing and does not
   * touch the task.
   */
  update(
    id: string,
    changes: TaskChanges,
    actor: TaskActor,
  ): TaskRecord | undefined {
    const before = this.get(id);
    if (before === undefined) return undefined;
    const next = {
      title: changes.title ?? before.title,
      description: changes.description ?? before.description,
      status: changes.status ?? before.status,
      conversationId:
        changes.conversationId === undefined
          ? before.conversationId
          : changes.conversationId,
    };
    const entries: [TaskActivityKind, Record<string, unknown>][] = [];
    if (next.title !== before.title)
      entries.push(["title", { from: before.title, to: next.title }]);
    if (next.description !== before.description)
      entries.push(["description", {}]);
    if (next.status !== before.status)
      entries.push([
        "status",
        {
          from: before.status,
          to: next.status,
          ...(changes.statusReason === undefined
            ? {}
            : { reason: changes.statusReason }),
          ...changes.statusData,
        },
      ]);
    if (next.conversationId !== before.conversationId) {
      entries.push([
        "conversation",
        { from: before.conversationId, to: next.conversationId },
      ]);
    }
    if (entries.length === 0) return before;
    this.#db.transaction(() => {
      this.#db
        .query(
          `UPDATE task
              SET title = ?, description = ?, status = ?, conversation_id = ?, updated_at = ?
            WHERE id = ?`,
        )
        .run(
          next.title,
          next.description,
          next.status,
          next.conversationId,
          Date.now(),
          id,
        );
      for (const [kind, data] of entries) this.#log(id, kind, actor, { data });
    })();
    return this.get(id);
  }

  /** The worktree a run made for the task: kept for the next run, and shown on the task. */
  setWorktree(
    id: string,
    path: string,
    branch: string,
    adapter?: string | null,
  ): void {
    if (adapter !== undefined) {
      this.#db
        .query(
          "UPDATE task SET worktree_path = ?, worktree_branch = ?, workspace_adapter = ?, updated_at = ? WHERE id = ?",
        )
        .run(path, branch, adapter, Date.now(), id);
      return;
    }
    this.#db
      .query(
        "UPDATE task SET worktree_path = ?, worktree_branch = ?, updated_at = ? WHERE id = ?",
      )
      .run(path, branch, Date.now(), id);
  }

  /** Persist the resolved concrete workspace adapter id without touching `worktree_path`. */
  setWorkspaceAdapter(id: string, adapter: string | null): void {
    this.#db
      .query(
        "UPDATE task SET workspace_adapter = ?, updated_at = ? WHERE id = ?",
      )
      .run(adapter, Date.now(), id);
  }

  /** Persist a validated compensating workspace switch or rollback snapshot before a run starts. */
  setWorkspaceConfig(
    id: string,
    config: {
      workspaceMode: TaskWorkspaceMode;
      workspaceAdapter: string | null;
      worktreeBranch: string | null;
    },
  ): void {
    this.#db
      .query(
        "UPDATE task SET workspace_mode = ?, workspace_adapter = ?, worktree_branch = ?, updated_at = ? WHERE id = ?",
      )
      .run(
        config.workspaceMode,
        config.workspaceAdapter,
        config.worktreeBranch,
        Date.now(),
        id,
      );
  }

  /** Compute the deduplicated branch name for a task switching to `(workspaceMode, workspaceAdapter)`. */
  computeBranchForAdapter(
    task: TaskRecord,
    workspaceMode: TaskWorkspaceMode,
    workspaceAdapter: string | null,
  ): string | null {
    if (workspaceMode === "local") return null;
    const rawCandidate =
      task.worktreeBranch?.trim() ||
      resolveTaskBranch({
        title: task.title,
        taskId: task.id,
        base: task.baseBranch,
      });
    const normalizer =
      workspaceAdapter === null
        ? undefined
        : defaultWorkspaceRegistry.get(workspaceAdapter)?.normalizeBranch;
    const candidate =
      normalizer === undefined
        ? rawCandidate
        : normalizer(rawCandidate, shortTaskId(task.id));
    const taken = new Set<string>();
    if (task.projectId !== null) {
      for (const row of this.#db
        .query<{ worktree_branch: string }, [string, string]>(
          "SELECT worktree_branch FROM task WHERE project_id = ? AND id != ? AND worktree_branch IS NOT NULL",
        )
        .all(task.projectId, task.id)) {
        taken.add(row.worktree_branch);
      }
    }
    if (normalizer !== undefined) {
      let chosen = candidate;
      if (taken.has(chosen)) {
        for (let suffix = 2; suffix < 10_000; suffix += 1) {
          const probe = normalizer(
            `${candidate}-${suffix}`,
            shortTaskId(task.id),
          );
          if (!taken.has(probe)) {
            chosen = probe;
            break;
          }
        }
      }
      return chosen;
    }
    return dedupeBranchName(candidate, taken, {
      base: task.baseBranch,
      taskId: task.id,
    });
  }

  /** Read the `created` activity `data` payload (e.g. `draftId` and `draftSnapshot`). */
  createdOrigin(taskId: string): Record<string, unknown> | undefined {
    const row = this.#db
      .query<{ data: string }, [string]>(
        "SELECT data FROM task_activity WHERE task_id = ? AND kind = 'created' ORDER BY rowid ASC LIMIT 1",
      )
      .get(taskId);
    if (row === null) return undefined;
    try {
      return JSON.parse(row.data) as Record<string, unknown>;
    } catch {
      return undefined;
    }
  }

  /** Distinct workspace adapter ids recorded on failed `status` activity entries for a task. */
  failedWorkspaceAdapters(taskId: string): string[] {
    const rows = this.#db
      .query<{ data: string }, [string]>(
        "SELECT data FROM task_activity WHERE task_id = ? AND kind = 'status' ORDER BY rowid ASC",
      )
      .all(taskId);
    const seen = new Set<string>();
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.data) as Record<string, unknown>;
        if (
          parsed.workspacePrepareFailed === true &&
          typeof parsed.failedAdapter === "string" &&
          parsed.failedAdapter.trim() !== ""
        ) {
          seen.add(parsed.failedAdapter.trim());
        }
      } catch {
        // Ignore malformed activity data rows.
      }
    }
    return [...seen];
  }

  /** Something that happened to a task besides a change to its fields; it counts as touching it. */
  record(
    taskId: string,
    kind: TaskActivityKind,
    actor: TaskActor,
    detail: {
      body?: string;
      data?: Record<string, unknown>;
      runId?: string;
    } = {},
  ): TaskActivityView | undefined {
    if (this.get(taskId) === undefined) return undefined;
    return this.#db.transaction(() => {
      this.#db
        .query("UPDATE task SET updated_at = ? WHERE id = ?")
        .run(Date.now(), taskId);
      return this.#log(taskId, kind, actor, detail);
    })();
  }

  /** Add to what an entry of the timeline keeps (`data`), as a later fact about it. */
  annotate(activityId: string, data: Record<string, unknown>): void {
    this.#db
      .query("UPDATE task_activity SET data = json_patch(data, ?) WHERE id = ?")
      .run(JSON.stringify(data), activityId);
  }

  /** The comment a client already sent under `clientId` on this task, if any (a retry's twin). */
  commentByClientId(
    taskId: string,
    clientId: string,
  ): TaskActivityView | undefined {
    const row = this.#db
      .query<ActivityRow, [string, string]>(
        `SELECT * FROM task_activity
          WHERE task_id = ? AND kind = 'comment' AND json_extract(data, '$.clientId') = ?`,
      )
      .get(taskId, clientId);
    return row === null ? undefined : activityOf(row);
  }

  /* ---------------------------------------------------------------- the graph's rows */

  /** Every edge, oldest first: the graph is read whole, since a rule can reach across it. */
  dependencies(): DependencyRecord[] {
    return this.#db
      .query<DependencyRow, []>(
        "SELECT * FROM task_dependency ORDER BY created_at, rowid",
      )
      .all()
      .map(dependencyOf);
  }

  /**
   * `taskId` waits for `dependsOnId`. Returns what was there before (undefined when the edge is
   * new), so the caller can say what changed. Checking it is the graph's, not this.
   */
  setDependency(
    taskId: string,
    dependsOnId: string,
    requireDone: boolean,
  ): DependencyRecord | undefined {
    const before = this.#db
      .query<DependencyRow, [string, string]>(
        "SELECT * FROM task_dependency WHERE task_id = ? AND depends_on_id = ?",
      )
      .get(taskId, dependsOnId);
    this.#db
      .query(
        `INSERT INTO task_dependency (task_id, depends_on_id, require_done, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (task_id, depends_on_id) DO UPDATE SET require_done = excluded.require_done`,
      )
      .run(taskId, dependsOnId, requireDone ? 1 : 0, Date.now());
    return before === null ? undefined : dependencyOf(before);
  }

  /** Whether there was such an edge to take away. */
  removeDependency(taskId: string, dependsOnId: string): boolean {
    return (
      this.#db
        .query(
          "DELETE FROM task_dependency WHERE task_id = ? AND depends_on_id = ?",
        )
        .run(taskId, dependsOnId).changes > 0
    );
  }

  /** Make the task a subtask of another, or (null) of none. Checking it is the graph's. */
  setParent(id: string, parentId: string | null): void {
    this.#db
      .query("UPDATE task SET parent_id = ?, updated_at = ? WHERE id = ?")
      .run(parentId, Date.now(), id);
  }

  /** The newest `status` entry of a task: who moved it last, and why. */
  lastStatusEntry(taskId: string): TaskActivityView | undefined {
    const row = this.#db
      .query<ActivityRow, [string]>(
        `SELECT * FROM task_activity WHERE task_id = ? AND kind = 'status'
          ORDER BY rowid DESC LIMIT 1`,
      )
      .get(taskId);
    return row === null ? undefined : activityOf(row);
  }

  /* ---------------------------------------------------------------- archiving */

  /**
   * Put the task away, saying so on its timeline: who did it (`by`), and the rest of what the
   * entry keeps (`archivedEntry`). The caller decides whether it may be; this only writes it.
   */
  archive(
    id: string,
    by: string,
    actor: TaskActor,
    data: Record<string, unknown>,
    at: number = Date.now(),
  ): void {
    this.#db.transaction(() => {
      this.#db
        .query(
          "UPDATE task SET archived_at = ?, archived_by = ?, updated_at = ? WHERE id = ?",
        )
        .run(at, by, at, id);
      this.#log(id, "archived", actor, { data: { by, ...data } });
    })();
  }

  /** Bring the task back to the board, saying why (`cause`: an entry's kind, or `manual`). */
  unarchive(id: string, actor: TaskActor, data: Record<string, unknown>): void {
    this.#db.transaction(() => {
      this.#db
        .query(
          "UPDATE task SET archived_at = NULL, archived_by = NULL, updated_at = ? WHERE id = ?",
        )
        .run(Date.now(), id);
      this.#log(id, "unarchived", actor, { data });
    })();
  }

  /** When each task's timeline last moved: the time of its newest entry. */
  lastActivity(): Map<string, number> {
    return new Map(
      this.#db
        .query<{ task_id: string; at: number }, []>(
          "SELECT task_id, MAX(created_at) AS at FROM task_activity GROUP BY task_id",
        )
        .all()
        .map((row) => [row.task_id, row.at]),
    );
  }

  /**
   * The rule that brings an archived task back, in the one place every timeline entry is written:
   * anything new on it (a comment, a status, a run, an artifact, the graph) means it is not put
   * away any more, whoever put it away. Only the entries of archiving itself are not news, and
   * neither is the end of a run the archive stopped, which arrives after it. The task comes back
   * with an entry that says what brought it.
   */
  #revive(
    taskId: string,
    kind: TaskActivityKind,
    runId: string | undefined,
  ): void {
    if (ARCHIVE_KINDS.includes(kind)) return;
    const row = this.#db
      .query<{ archived_at: number | null }, [string]>(
        "SELECT archived_at FROM task WHERE id = ?",
      )
      .get(taskId);
    if (row?.archived_at === null || row?.archived_at === undefined) return;
    if (runId !== undefined && RUN_ENDS.includes(kind)) {
      const archived = this.#db
        .query<{ data: string }, [string]>(
          `SELECT data FROM task_activity WHERE task_id = ? AND kind = 'archived'
            ORDER BY rowid DESC LIMIT 1`,
        )
        .get(taskId);
      const stopped = (
        JSON.parse(archived?.data ?? "{}") as { stoppedRuns?: unknown }
      ).stoppedRuns;
      if (Array.isArray(stopped) && stopped.includes(runId)) return;
    }
    this.#db
      .query(
        "UPDATE task SET archived_at = NULL, archived_by = NULL WHERE id = ?",
      )
      .run(taskId);
    this.#log(
      taskId,
      "unarchived",
      { kind: "system", agentId: null },
      {
        data: { cause: kind },
      },
    );
  }

  /** Remove a task and, with it, its timeline. */
  remove(id: string): boolean {
    return this.#db.query("DELETE FROM task WHERE id = ?").run(id).changes > 0;
  }

  /** Everything that happened to a task, oldest first. */
  activity(taskId: string): TaskActivityView[] {
    return this.#db
      .query<ActivityRow, [string]>(
        "SELECT * FROM task_activity WHERE task_id = ? ORDER BY rowid",
      )
      .all(taskId)
      .map(activityOf);
  }

  /** The newest comment's text, for a card's line; empty when there is none. */
  lastComment(taskId: string): string {
    return (
      this.#db
        .query<{ body: string | null }, [string]>(
          `SELECT body FROM task_activity
            WHERE task_id = ? AND kind = 'comment'
            ORDER BY rowid DESC LIMIT 1`,
        )
        .get(taskId)?.body ?? ""
    );
  }

  #log(
    taskId: string,
    kind: TaskActivityKind,
    actor: TaskActor,
    detail: {
      body?: string | undefined;
      data?: Record<string, unknown>;
      runId?: string | undefined;
    },
  ): TaskActivityView {
    const id = crypto.randomUUID();
    this.#revive(taskId, kind, detail.runId);
    this.#db
      .query(
        `INSERT INTO task_activity (id, task_id, run_id, kind, actor, actor_agent, body, data, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        taskId,
        detail.runId ?? null,
        kind,
        actor.kind,
        actor.agentId,
        detail.body ?? null,
        JSON.stringify(detail.data ?? {}),
        Date.now(),
      );
    return activityOf(
      this.#db
        .query<ActivityRow, [string]>(
          "SELECT * FROM task_activity WHERE id = ?",
        )
        .get(id)!,
    );
  }
}
