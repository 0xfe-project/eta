import type { Effect } from "@eta/harness";
/**
 * The watches of tasks (#1285): the rows, and nothing that decides.
 *
 * A watch is a task waiting on something outside it, kept by the host instead of a run. This file
 * keeps what it is told and answers what the scheduler will ask (which watches are due, which were
 * going when the host stopped); nothing here checks the outside world or wakes a task.
 *
 * A watch's status only moves from `active` to one of its ends, once. Every write is a compare-and-
 * set on `status = 'active'`: of a check that wakes a watch and a comment that cancels it at the same
 * time, one wins and the other is told it lost (`undefined`), so a task is never woken twice. At most
 * one watch of a task is active; asking for a second is a {@link TaskWatchError}.
 *
 * What a watch carries from one check to the next (its vars, its transitions, the last check's
 * effects) is capped at {@link WATCH_CHECKPOINT_CAP} bytes each, measured as stored.
 */
import type { Database } from "bun:sqlite";

type TaskWatchMode = "declarative" | "esm" | "event";

type TaskWatchStatus =
  | "active"
  | "woken"
  | "timed_out"
  | "failed"
  | "cancelled";

/** How a watch ends. */
export type TaskWatchEnd = Exclude<TaskWatchStatus, "active">;

/** The most a watch's vars, transitions or last effects may take, as stored (UTF-8 JSON). */
export const WATCH_CHECKPOINT_CAP = 16 * 1024;

/** One move of a watch from a state to another. */
export interface TaskWatchTransition {
  from: string;
  to: string;
  label: string | null;
  at: number;
}

/** What an `esm` check keeps between checks: a JSON object. */
type TaskWatchVars = Record<string, unknown>;

export interface TaskWatchRecord {
  id: string;
  taskId: string;
  /** The run that parked the task, when one did. */
  runId: string | null;
  /** The machine checks run from, when they need one. */
  machineId: string | null;
  mode: TaskWatchMode;
  status: TaskWatchStatus;
  summary: string;
  handoff: string;
  /** The watch as it was asked for: its states, timeouts, handoff. */
  spec: unknown;
  currentState: string;
  phaseLabel: string | null;
  vars: TaskWatchVars;
  history: TaskWatchTransition[];
  lastEffects: Effect[];
  /** What the last check that got an answer was told (the probe's result), if one has. */
  lastResult: Record<string, unknown> | null;
  lastError: string | null;
  consecutiveFailures: number;
  /**
   * How many waits of the task in a row before this one ended only by timing out, with nothing
   * seen and nothing committed in between (the self-wake fuse).
   */
  consecutiveTimeouts: number;
  /** The commit the task's workspace was at when the watch was made, when it could be read. */
  headCommit: string | null;
  nextCheckAt: number;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

export interface NewTaskWatch {
  taskId: string;
  runId?: string | null;
  machineId?: string | null;
  mode: TaskWatchMode;
  summary: string;
  handoff?: string;
  spec: unknown;
  initialState: string;
  phaseLabel?: string | null;
  vars?: TaskWatchVars;
  /** The moves the dry run made before the watch was kept. */
  history?: TaskWatchTransition[];
  lastEffects?: Effect[];
  lastResult?: Record<string, unknown> | null;
  consecutiveTimeouts?: number;
  headCommit?: string | null;
  nextCheckAt: number;
  expiresAt: number;
}

/** What a check writes back: only the fields it names change. */
export interface TaskWatchCheckpoint {
  currentState?: string;
  phaseLabel?: string | null;
  vars?: TaskWatchVars;
  history?: TaskWatchTransition[];
  lastEffects?: Effect[];
  lastResult?: Record<string, unknown> | null;
  lastError?: string | null;
  consecutiveFailures?: number;
  consecutiveTimeouts?: number;
  nextCheckAt?: number;
}

export type TaskWatchErrorCode = "active_exists" | "too_large" | "invalid";

export class TaskWatchError extends Error {
  readonly code: TaskWatchErrorCode;

  constructor(code: TaskWatchErrorCode, message: string) {
    super(message);
    this.name = "TaskWatchError";
    this.code = code;
  }
}

interface Row {
  id: string;
  task_id: string;
  run_id: string | null;
  machine_id: string | null;
  mode: string;
  status: string;
  summary: string;
  handoff: string;
  spec_json: string;
  current_state: string;
  phase_label: string | null;
  vars_json: string;
  history_json: string;
  last_effects_json: string;
  last_result_json: string | null;
  head_commit: string | null;
  last_error: string | null;
  consecutive_failures: number;
  consecutive_timeouts: number;
  next_check_at: number;
  expires_at: number;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

const recordOf = (row: Row): TaskWatchRecord => ({
  id: row.id,
  taskId: row.task_id,
  runId: row.run_id,
  machineId: row.machine_id,
  mode: row.mode as TaskWatchMode,
  status: row.status as TaskWatchStatus,
  summary: row.summary,
  handoff: row.handoff,
  spec: JSON.parse(row.spec_json),
  currentState: row.current_state,
  phaseLabel: row.phase_label,
  vars: JSON.parse(row.vars_json) as TaskWatchVars,
  history: JSON.parse(row.history_json) as TaskWatchTransition[],
  lastEffects: JSON.parse(row.last_effects_json) as Effect[],
  lastResult:
    row.last_result_json === null
      ? null
      : (JSON.parse(row.last_result_json) as Record<string, unknown>),
  lastError: row.last_error,
  consecutiveFailures: row.consecutive_failures,
  consecutiveTimeouts: row.consecutive_timeouts,
  headCommit: row.head_commit,
  nextCheckAt: row.next_check_at,
  expiresAt: row.expires_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  finishedAt: row.finished_at,
});

const encoder = new TextEncoder();

/** `value` as stored, refused when it is not JSON of the expected shape or is over the cap. */
function stored(
  what: string,
  value: unknown,
  shape: "object" | "array",
): string {
  const ok =
    shape === "array"
      ? Array.isArray(value)
      : typeof value === "object" && value !== null && !Array.isArray(value);
  if (!ok)
    throw new TaskWatchError(
      "invalid",
      `a watch's ${what} must be a JSON ${shape}`,
    );
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch (error) {
    throw new TaskWatchError(
      "invalid",
      `a watch's ${what} is not JSON: ${(error as Error).message}`,
    );
  }
  const bytes = encoder.encode(json).byteLength;
  if (bytes > WATCH_CHECKPOINT_CAP)
    throw new TaskWatchError(
      "too_large",
      `a watch's ${what} takes ${bytes} bytes; at most ${WATCH_CHECKPOINT_CAP} are kept`,
    );
  return json;
}

const count = (what: string, value: number): number => {
  if (!Number.isInteger(value) || value < 0)
    throw new TaskWatchError("invalid", `a watch's ${what} must be a count`);
  return value;
};

/** The columns a checkpoint names, as `column = ?` and the values, in order. */
function assignments(
  patch: TaskWatchCheckpoint,
): [columns: string[], values: (string | number | null)[]] {
  const columns: string[] = [];
  const values: (string | number | null)[] = [];
  const set = (column: string, value: string | number | null) => {
    columns.push(`${column} = ?`);
    values.push(value);
  };
  if (patch.currentState !== undefined)
    set("current_state", patch.currentState);
  if (patch.phaseLabel !== undefined) set("phase_label", patch.phaseLabel);
  if (patch.vars !== undefined)
    set("vars_json", stored("vars", patch.vars, "object"));
  if (patch.history !== undefined)
    set("history_json", stored("transitions", patch.history, "array"));
  if (patch.lastEffects !== undefined)
    set(
      "last_effects_json",
      stored("last effects", patch.lastEffects, "array"),
    );
  if (patch.lastResult !== undefined)
    set(
      "last_result_json",
      patch.lastResult === null
        ? null
        : stored("last result", patch.lastResult, "object"),
    );
  if (patch.lastError !== undefined) set("last_error", patch.lastError);
  if (patch.consecutiveFailures !== undefined)
    set(
      "consecutive_failures",
      count("consecutive failures", patch.consecutiveFailures),
    );
  if (patch.consecutiveTimeouts !== undefined)
    set(
      "consecutive_timeouts",
      count("consecutive timeouts", patch.consecutiveTimeouts),
    );
  if (patch.nextCheckAt !== undefined) set("next_check_at", patch.nextCheckAt);
  return [columns, values];
}

const ENDS: readonly TaskWatchEnd[] = [
  "woken",
  "timed_out",
  "failed",
  "cancelled",
];

export class TaskWatchStore {
  readonly #db: Database;
  readonly #listeners = new Set<(taskId: string) => void>();

  constructor(db: Database) {
    this.#db = db;
  }

  /** Be told whenever a watch of a task is created, updated, or finished. */
  onChange(listener: (taskId: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify(taskId: string): void {
    for (const listener of this.#listeners) listener(taskId);
  }

  /**
   * A watch, active. Refused with `active_exists` when the task has an active watch already, and
   * with `too_large` when its vars are over the cap.
   */
  create(input: NewTaskWatch): TaskWatchRecord {
    const id = crypto.randomUUID();
    const now = Date.now();
    const vars = stored("vars", input.vars ?? {}, "object");
    const history = stored("transitions", input.history ?? [], "array");
    const effects = stored("last effects", input.lastEffects ?? [], "array");
    const result =
      input.lastResult == null
        ? null
        : stored("last result", input.lastResult, "object");
    const timeouts = count(
      "consecutive timeouts",
      input.consecutiveTimeouts ?? 0,
    );
    const spec = JSON.stringify(input.spec);
    if (spec === undefined)
      throw new TaskWatchError("invalid", "a watch's spec must be JSON");
    try {
      this.#db
        .query(
          `INSERT INTO task_watch
             (id, task_id, run_id, machine_id, mode, summary, handoff, spec_json, current_state,
              phase_label, vars_json, history_json, last_effects_json, last_result_json,
              consecutive_timeouts, head_commit, next_check_at, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.taskId,
          input.runId ?? null,
          input.machineId ?? null,
          input.mode,
          input.summary,
          input.handoff ?? "",
          spec,
          input.initialState,
          input.phaseLabel ?? null,
          vars,
          history,
          effects,
          result,
          timeouts,
          input.headCommit ?? null,
          input.nextCheckAt,
          input.expiresAt,
          now,
          now,
        );
    } catch (error) {
      if (/UNIQUE constraint failed: task_watch\.task_id/.test(String(error)))
        throw new TaskWatchError(
          "active_exists",
          `task ${input.taskId} already has an active watch`,
        );
      throw error;
    }
    const created = this.get(id)!;
    this.#notify(input.taskId);
    return created;
  }

  get(id: string): TaskWatchRecord | undefined {
    const row = this.#db
      .query<Row, [string]>("SELECT * FROM task_watch WHERE id = ?")
      .get(id);
    return row === null ? undefined : recordOf(row);
  }

  /** The task's active watch, if it has one. */
  activeOf(taskId: string): TaskWatchRecord | undefined {
    const row = this.#db
      .query<Row, [string]>(
        "SELECT * FROM task_watch WHERE task_id = ? AND status = 'active'",
      )
      .get(taskId);
    return row === null ? undefined : recordOf(row);
  }

  /** When the soonest active watch is next due (a check or its expiry), if any is active. */
  nextDueAt(): number | undefined {
    const row = this.#db
      .query<{ at: number | null }, []>(
        "SELECT MIN(MIN(next_check_at, expires_at)) AS at FROM task_watch WHERE status = 'active'",
      )
      .get();
    return row?.at ?? undefined;
  }

  /**
   * Bring an active watch's next check forward to `at` (an event says the outside world moved).
   * Returns whether it is still active.
   */
  dueNow(id: string, at: number): boolean {
    const changed =
      this.#db
        .query(
          "UPDATE task_watch SET next_check_at = MIN(next_check_at, ?) WHERE id = ? AND status = 'active'",
        )
        .run(at, id).changes > 0;
    if (changed) {
      const watch = this.get(id);
      if (watch !== undefined) this.#notify(watch.taskId);
    }
    return changed;
  }

  /** The task's newest watch, whatever its status. */
  lastOf(taskId: string): TaskWatchRecord | undefined {
    const row = this.#db
      .query<Row, [string]>(
        "SELECT * FROM task_watch WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
      )
      .get(taskId);
    return row === null ? undefined : recordOf(row);
  }

  /** A task's watches, oldest first. */
  ofTask(taskId: string): TaskWatchRecord[] {
    return this.#db
      .query<Row, [string]>(
        "SELECT * FROM task_watch WHERE task_id = ? ORDER BY created_at, rowid",
      )
      .all(taskId)
      .map(recordOf);
  }

  /**
   * The active watches whose next check is at or before `now`, or that have expired, soonest first:
   * what the scheduler has to look at.
   */
  due(now: number, limit = 100): TaskWatchRecord[] {
    return this.#db
      .query<Row, [number, number, number]>(
        `SELECT * FROM task_watch
          WHERE status = 'active' AND (next_check_at <= ? OR expires_at <= ?)
          ORDER BY MIN(next_check_at, expires_at), rowid
          LIMIT ?`,
      )
      .all(now, now, limit)
      .map(recordOf);
  }

  /**
   * Every watch that is still active, soonest check first. A restart loses nothing a watch needs
   * (it was never in the host's memory), so this is the whole of recovery: the scheduler picks these
   * up again where they were.
   */
  recover(): TaskWatchRecord[] {
    return this.#db
      .query<Row, []>(
        `SELECT * FROM task_watch WHERE status = 'active'
          ORDER BY next_check_at, rowid`,
      )
      .all()
      .map(recordOf);
  }

  /**
   * A check's result, written only while the watch is active. Returns the watch as it now reads, or
   * `undefined` when it has ended (the check lost to whoever ended it). Over the cap is refused, and
   * nothing is written.
   */
  checkpoint(
    id: string,
    patch: TaskWatchCheckpoint,
  ): TaskWatchRecord | undefined {
    const [columns, values] = assignments(patch);
    const changed = this.#db
      .query(
        `UPDATE task_watch SET ${[...columns, "updated_at = ?"].join(", ")}
          WHERE id = ? AND status = 'active'`,
      )
      .run(...values, Date.now(), id).changes;
    if (changed === 0) return undefined;
    const updated = this.get(id);
    if (updated !== undefined) this.#notify(updated.taskId);
    return updated;
  }

  /**
   * The watch ends: `active` -> `status`, with what the last check saw. Only one ending can happen;
   * the second of a race gets `undefined` and must not act on it (no wake, no message).
   */
  finish(
    id: string,
    status: TaskWatchEnd,
    patch: TaskWatchCheckpoint = {},
  ): TaskWatchRecord | undefined {
    if (!ENDS.includes(status))
      throw new TaskWatchError("invalid", `a watch cannot end as ${status}`);
    const [columns, values] = assignments(patch);
    const now = Date.now();
    const changed = this.#db
      .query(
        `UPDATE task_watch SET ${[...columns, "status = ?", "updated_at = ?", "finished_at = ?"].join(", ")}
          WHERE id = ? AND status = 'active'`,
      )
      .run(...values, status, now, now, id).changes;
    if (changed === 0) return undefined;
    const ended = this.get(id);
    if (ended !== undefined) this.#notify(ended.taskId);
    return ended;
  }

  /** The task's active watch is cancelled, if it has one. Returns it as it ended. */
  cancelOf(
    taskId: string,
    error: string | null = null,
  ): TaskWatchRecord | undefined {
    const active = this.activeOf(taskId);
    if (active === undefined) return undefined;
    return this.finish(
      active.id,
      "cancelled",
      error === null ? {} : { lastError: error },
    );
  }
}
