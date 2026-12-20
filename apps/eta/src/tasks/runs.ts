import type {
  TaskQueueReason,
  TaskRunStatus,
  TaskRunView,
} from "@eta/client-contracts";
/**
 * The runs of tasks: the rows, and nothing that decides.
 *
 * A run is one attempt of a task's executor, or the turn of an agent mentioned on the task (its
 * `agentId`; null is the executor). Each is a lane of the task: a run waits for the previous run of
 * its own lane. The table is also the queue: a `queued` row waits
 * until the runner starts it. The runner (`runner.ts`) decides when; this file only keeps what it
 * is told and answers the questions it asks (how many are going on a machine, is the task busy).
 * Statuses only ever move forward (queued, starting, running, then one of the three ends), and a
 * run that ended never changes again, so a late write from a run that was already stopped is
 * dropped rather than undone.
 */
import type { Database } from "bun:sqlite";

export interface RunRecord extends TaskRunView {
  taskId: string;
  /** The structured classification of a failed run, when one exists. */
  errorCode: string | null;
  retryable: boolean | null;
  /** The last time this run's journal moved. */
  lastEventAt: number | null;
  /**
   * It starts the work (a task's first run, a rerun), so it waits for the task's dependencies. A
   * comment's wake and a mentioned agent's answer do not.
   */
  waitsForDeps: boolean;
  /** What the session is held in (`session-owner.ts`); null until the run has a session. */
  sessionKey: string | null;
}

interface Row {
  id: string;
  task_id: string;
  machine_id: string | null;
  agent_id: string | null;
  status: string;
  queue_reason: string | null;
  session_id: string | null;
  continues_run_id: string | null;
  session_key: string | null;
  workspace: string | null;
  nudged: number;
  error: string | null;
  error_code: string | null;
  retryable: number | null;
  last_event_at: number | null;
  waits_for_deps: number;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
}

const recordOf = (row: Row): RunRecord => ({
  id: row.id,
  taskId: row.task_id,
  agentId: row.agent_id,
  status: row.status as TaskRunStatus,
  queueReason: row.queue_reason as TaskQueueReason | null,
  machineId: row.machine_id,
  sessionId: row.session_id,
  continuesRunId: row.continues_run_id,
  sessionKey: row.session_key,
  workspace: row.workspace,
  nudged: row.nudged === 1,
  error: row.error,
  errorCode: row.error_code,
  retryable: row.retryable === null ? null : row.retryable === 1,
  lastEventAt: row.last_event_at,
  waitsForDeps: row.waits_for_deps === 1,
  createdAt: row.created_at,
  startedAt: row.started_at,
  finishedAt: row.finished_at,
});

/** The statuses of a run that has not ended. */
const OPEN_RUN_STATUSES = ["queued", "starting", "running"] as const;

export class TaskRunStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /**
   * A run, queued, on the machine it works on: its agent's, when the agent is pinned to one; else
   * the project's. A run that continues another one works in the session the other one made, and
   * says so with `continuesRunId` (`tasks.rerun` leaves it null: a rerun starts afresh and
   * remembers nothing). `agentId` is a mentioned agent's lane. `waitsForDeps` marks a run that
   * starts the work, which waits for the task's dependencies.
   */
  create(
    taskId: string,
    machineId: string | null,
    continuesRunId: string | null = null,
    agentId: string | null = null,
    waitsForDeps = false,
  ): RunRecord {
    const id = crypto.randomUUID();
    this.#db
      .query(
        `INSERT INTO task_run
           (id, task_id, machine_id, continues_run_id, agent_id, created_at, last_event_at, waits_for_deps,
            usage_counted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live')`,
      )
      .run(
        id,
        taskId,
        machineId,
        continuesRunId,
        agentId,
        Date.now(),
        Date.now(),
        waitsForDeps ? 1 : 0,
      );
    return this.get(id)!;
  }

  get(id: string): RunRecord | undefined {
    const row = this.#db
      .query<Row, [string]>("SELECT * FROM task_run WHERE id = ?")
      .get(id);
    return row === null ? undefined : recordOf(row);
  }

  /** A task's runs, oldest first. */
  ofTask(taskId: string): RunRecord[] {
    return this.#db
      .query<Row, [string]>(
        "SELECT * FROM task_run WHERE task_id = ? ORDER BY created_at, rowid",
      )
      .all(taskId)
      .map(recordOf);
  }

  /**
   * The run that works in this session, if one does. Several runs hold one session, since a
   * continuation works in the session of the run before it: the one going now answers, and after
   * it the last one that did.
   */
  bySession(sessionId: string): RunRecord | undefined {
    const row = this.#db
      .query<Row, [string]>(
        `SELECT * FROM task_run WHERE session_id = ?
          ORDER BY status IN ('queued', 'starting', 'running') DESC, created_at DESC, rowid DESC
          LIMIT 1`,
      )
      .get(sessionId);
    return row === null ? undefined : recordOf(row);
  }

  /**
   * The run whose session a continuation carries on: the newest session of this lane of the task
   * (the executor's, or a mentioned agent's), if it has one.
   * Never cross an executor handoff, even if the new run stopped before opening a session.
   */
  lastSessionOf(
    taskId: string,
    agentId: string | null = null,
  ): RunRecord | undefined {
    const row = this.#db
      .query<Row, [string, string | null]>(
        `SELECT * FROM task_run
          WHERE task_id = ?1 AND agent_id IS ?2 AND session_id IS NOT NULL
            AND (?2 IS NOT NULL OR rowid >= COALESCE((
              SELECT MAX(r.rowid) FROM task_activity a JOIN task_run r ON r.id = a.run_id
              WHERE a.task_id = ?1 AND a.kind = 'run_queued'
                AND json_extract(a.data, '$.handoffTo') IS NOT NULL
            ), 0))
          ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(taskId, agentId);
    return row === null ? undefined : recordOf(row);
  }

  /** The sessions that run on a machine, by the runs that hold them. */
  sessionsOn(machineId: string): string[] {
    return this.#db
      .query<{ session_id: string }, [string]>(
        `SELECT DISTINCT session_id FROM task_run
          WHERE machine_id = ? AND session_id IS NOT NULL`,
      )
      .all(machineId)
      .map((row) => row.session_id);
  }

  /** Runs waiting for their turn, in the order they were asked for. */
  queued(): RunRecord[] {
    return this.#db
      .query<Row, []>(
        "SELECT * FROM task_run WHERE status = 'queued' ORDER BY created_at, rowid",
      )
      .all()
      .map(recordOf);
  }

  /** The task's runs that have not ended. */
  openOf(taskId: string): RunRecord[] {
    return this.ofTask(taskId).filter((run) =>
      (OPEN_RUN_STATUSES as readonly string[]).includes(run.status),
    );
  }

  /** Open runs targeting a specific machine. */
  openOn(machineId: string): RunRecord[] {
    return this.#db
      .query<Row, [string]>(
        `SELECT * FROM task_run
          WHERE machine_id = ? AND status IN ('queued', 'starting', 'running')
          ORDER BY created_at, rowid`,
      )
      .all(machineId)
      .map(recordOf);
  }

  /** Open runs belonging to an agent (either as mentioned lane or task executor). */
  openOfAgent(agentId: string): RunRecord[] {
    return this.#db
      .query<Row, [string, string]>(
        `SELECT r.* FROM task_run r
          JOIN task t ON t.id = r.task_id
          WHERE r.status IN ('queued', 'starting', 'running')
            AND (
              r.agent_id = ?
              OR (r.agent_id IS NULL AND COALESCE(t.assignee_agent, t.created_by_agent) = ?)
            )
          ORDER BY r.created_at, r.rowid`,
      )
      .all(agentId, agentId)
      .map(recordOf);
  }

  /** Open runs targeting `machineId` or any agent in `agentIds`, deduplicated by run id. */
  openForMachineOrAgents(
    machineId: string,
    agentIds: readonly string[],
  ): RunRecord[] {
    const byId = new Map<string, RunRecord>();
    for (const run of this.openOn(machineId)) byId.set(run.id, run);
    for (const agentId of agentIds) {
      for (const run of this.openOfAgent(agentId)) byId.set(run.id, run);
    }
    return [...byId.values()];
  }

  /** How many runs are starting or going on a machine: the slots it has used. */
  activeOn(machineId: string): number {
    return this.#db
      .query<{ n: number }, [string]>(
        `SELECT COUNT(*) AS n FROM task_run
          WHERE machine_id = ? AND status IN ('starting', 'running')`,
      )
      .get(machineId)!.n;
  }

  /** Whether this lane of the task has a run starting or going, other than this one. */
  busy(run: Pick<RunRecord, "id" | "taskId" | "agentId">): boolean {
    return (
      this.#db
        .query<{ n: number }, [string, string | null, string]>(
          `SELECT COUNT(*) AS n FROM task_run
            WHERE task_id = ? AND agent_id IS ? AND id <> ? AND status IN ('starting', 'running')`,
        )
        .get(run.taskId, run.agentId, run.id)!.n > 0
    );
  }

  /** Why a queued run waits, or null when it does not (or no longer). Returns whether it changed. */
  setQueueReason(id: string, reason: TaskQueueReason | null): boolean {
    return (
      this.#db
        .query(
          `UPDATE task_run SET queue_reason = ?
            WHERE id = ? AND status = 'queued' AND queue_reason IS NOT ?`,
        )
        .run(reason, id, reason).changes > 0
    );
  }

  /**
   * queued -> starting. False when the run was stopped while it waited. A run queued by an older
   * version starts under this one, so its usage is counted as it goes from here, like a new run's.
   */
  start(id: string): boolean {
    return (
      this.#db
        .query(
          `UPDATE task_run SET status = 'starting', queue_reason = NULL, started_at = ?, last_event_at = ?,
              usage_counted = 'live'
            WHERE id = ? AND status = 'queued'`,
        )
        .run(Date.now(), Date.now(), id).changes > 0
    );
  }

  /**
   * The session the run works in, what it is held in, and the directory it works in. A
   * continuation writes the session and the key it inherited, not ones it made.
   */
  setSession(
    id: string,
    sessionId: string,
    workspace: string,
    sessionKey: string,
  ): void {
    this.#db
      .query(
        "UPDATE task_run SET session_id = ?, workspace = ?, session_key = ? WHERE id = ?",
      )
      .run(sessionId, workspace, sessionKey, id);
  }

  /** starting -> running. */
  running(id: string): boolean {
    return (
      this.#db
        .query(
          "UPDATE task_run SET status = 'running', last_event_at = ? WHERE id = ? AND status = 'starting'",
        )
        .run(Date.now(), id).changes > 0
    );
  }

  nudged(id: string): void {
    this.#db.query("UPDATE task_run SET nudged = 1 WHERE id = ?").run(id);
  }

  /** The run's journal moved: it has more to work with than when it started. */
  touch(id: string, at: number = Date.now()): void {
    this.#db
      .query(
        `UPDATE task_run SET last_event_at = ?
          WHERE id = ? AND status IN ('queued', 'starting', 'running')`,
      )
      .run(at, id);
  }

  /** The run ends. Only a run that has not ended can: the second write of a race is dropped. */
  finish(
    id: string,
    status: "completed" | "failed" | "interrupted",
    error: string | null = null,
    failure?: { code: string; retryable: boolean } | undefined,
  ): RunRecord | undefined {
    const changed = this.#db
      .query(
        `UPDATE task_run SET status = ?, error = ?, error_code = ?, retryable = ?,
            queue_reason = NULL, last_event_at = ?, finished_at = ?
          WHERE id = ? AND status IN ('queued', 'starting', 'running')`,
      )
      .run(
        status,
        error,
        failure?.code ?? null,
        failure === undefined ? null : failure.retryable ? 1 : 0,
        Date.now(),
        Date.now(),
        id,
      ).changes;
    return changed === 0 ? undefined : this.get(id);
  }

  /** What a restart left going cannot be: those runs ended with it. Returns them as they now read. */
  recover(error: string): RunRecord[] {
    const going = this.#db
      .query<Row, []>(
        "SELECT * FROM task_run WHERE status IN ('starting', 'running')",
      )
      .all();
    return going.flatMap(
      (row) =>
        this.finish(row.id, "failed", error, {
          code: "restart",
          retryable: true,
        }) ?? [],
    );
  }
}
