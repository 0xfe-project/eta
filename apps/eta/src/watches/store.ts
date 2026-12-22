import type { Effect } from "@eta/harness";
/**
 * Host-level watch storage (#1285, #1079): the rows, and nothing that decides.
 *
 * A watch is an owner (a task, a conversation agent, or a routine) waiting on something outside
 * it, kept by the host instead of a run. This file keeps what it is told and answers what the
 * scheduler will ask (which watches are due, which were going when the host stopped); nothing here
 * checks the outside world or wakes an owner.
 *
 * A watch's status only moves from `active` to one of its ends, once. Every write is a compare-and-
 * set on `status = 'active'`: of a check that wakes a watch and a cancellation that ends it at the
 * same time, one wins and the other is told it lost (`undefined`), so an owner is never woken twice.
 * Task watches allow at most one active watch per task (`task_watch_one_active`); conversation
 * watches allow multiple active watches per conversation bounded by `maxActiveForOwner`, with
 * atomic `dedupeKey` replacement.
 *
 * What a watch carries from one check to the next (its vars, its transitions, the last check's
 * effects) is capped at {@link WATCH_CHECKPOINT_CAP} bytes each, measured as stored.
 */
import type { Database } from "bun:sqlite";

export type WatchOwnerKind = "task" | "conversation" | "routine";

type WatchMode = "declarative" | "esm" | "event" | "timer";

type WatchStatus = "active" | "woken" | "timed_out" | "failed" | "cancelled";

/** How a watch ends. */
export type WatchEnd = Exclude<WatchStatus, "active">;

/** The most a watch's vars, transitions or last effects may take, as stored (UTF-8 JSON). */
export const WATCH_CHECKPOINT_CAP = 16 * 1024;

const MAX_DEDUPE_KEY = 128;

/** One move of a watch from a state to another. */
export interface WatchTransition {
  from: string;
  to: string;
  label: string | null;
  at: number;
}

/** What an `esm` check keeps between checks: a JSON object. */
type WatchVars = Record<string, unknown>;

export interface WatchRecord {
  id: string;
  ownerKind: WatchOwnerKind;
  ownerId: string;
  taskId: string | null;
  agentId: string | null;
  /** The agent reply message in a conversation that created this watch, when applicable. */
  turnMessageId: string | null;
  dedupeKey: string | null;
  notifyOnTimeout: boolean;
  /** The run that parked the task, when one did. */
  runId: string | null;
  /** The machine checks run from, when they need one. */
  machineId: string | null;
  mode: WatchMode;
  status: WatchStatus;
  summary: string;
  handoff: string;
  /** The watch as it was asked for: its states, timeouts, handoff. */
  spec: unknown;
  currentState: string;
  phaseLabel: string | null;
  vars: WatchVars;
  history: WatchTransition[];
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

export interface NewWatch {
  ownerKind?: WatchOwnerKind | undefined;
  ownerId?: string | undefined;
  taskId?: string | undefined;
  agentId?: string | null | undefined;
  /** The agent reply message in a conversation that created this watch, when applicable. */
  turnMessageId?: string | null | undefined;
  dedupeKey?: string | null | undefined;
  notifyOnTimeout?: boolean | undefined;
  /** Active watch cap enforced atomically during creation (after dedupe replacement). */
  maxActiveForOwner?: number | undefined;
  runId?: string | null;
  machineId?: string | null;
  mode: WatchMode;
  summary: string;
  handoff?: string;
  spec: unknown;
  initialState: string;
  phaseLabel?: string | null;
  vars?: WatchVars;
  /** The moves the dry run made before the watch was kept. */
  history?: WatchTransition[];
  lastEffects?: Effect[];
  lastResult?: Record<string, unknown> | null;
  consecutiveTimeouts?: number;
  headCommit?: string | null;
  nextCheckAt: number;
  expiresAt: number;
  /** Optional creation timestamp (defaults to `Date.now()`). */
  createdAt?: number | undefined;
}

/** What a check writes back: only the fields it names change. */
export interface WatchCheckpoint {
  spec?: unknown;
  currentState?: string;
  phaseLabel?: string | null;
  vars?: WatchVars;
  history?: WatchTransition[];
  lastEffects?: Effect[];
  lastResult?: Record<string, unknown> | null;
  lastError?: string | null;
  consecutiveFailures?: number;
  consecutiveTimeouts?: number;
  nextCheckAt?: number;
}

type WatchErrorCode =
  | "active_exists"
  | "limit_exceeded"
  | "too_large"
  | "invalid";

export class WatchError extends Error {
  readonly code: WatchErrorCode;

  constructor(code: WatchErrorCode, message: string) {
    super(message);
    this.name = "WatchError";
    this.code = code;
  }
}

interface Row {
  id: string;
  owner_kind: string;
  owner_id: string;
  task_id: string | null;
  agent_id: string | null;
  turn_message_id: string | null;
  dedupe_key: string | null;
  notify_on_timeout: number;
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

const recordOf = (row: Row): WatchRecord => ({
  id: row.id,
  ownerKind: row.owner_kind as WatchOwnerKind,
  ownerId: row.owner_id,
  taskId: row.task_id,
  agentId: row.agent_id,
  turnMessageId: row.turn_message_id,
  dedupeKey: row.dedupe_key,
  notifyOnTimeout: row.notify_on_timeout === 1,
  runId: row.run_id,
  machineId: row.machine_id,
  mode: row.mode as WatchMode,
  status: row.status as WatchStatus,
  summary: row.summary,
  handoff: row.handoff,
  spec: JSON.parse(row.spec_json),
  currentState: row.current_state,
  phaseLabel: row.phase_label,
  vars: JSON.parse(row.vars_json) as WatchVars,
  history: JSON.parse(row.history_json) as WatchTransition[],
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
    throw new WatchError(
      "invalid",
      `a watch's ${what} must be a JSON ${shape}`,
    );
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch (error) {
    throw new WatchError(
      "invalid",
      `a watch's ${what} is not JSON: ${(error as Error).message}`,
    );
  }
  const bytes = encoder.encode(json).byteLength;
  if (bytes > WATCH_CHECKPOINT_CAP)
    throw new WatchError(
      "too_large",
      `a watch's ${what} takes ${bytes} bytes; at most ${WATCH_CHECKPOINT_CAP} are kept`,
    );
  return json;
}

const count = (what: string, value: number): number => {
  if (!Number.isInteger(value) || value < 0)
    throw new WatchError("invalid", `a watch's ${what} must be a count`);
  return value;
};

/** The columns a checkpoint names, as `column = ?` and the values, in order. */
function assignments(
  patch: WatchCheckpoint,
): [columns: string[], values: (string | number | null)[]] {
  const columns: string[] = [];
  const values: (string | number | null)[] = [];
  const set = (column: string, value: string | number | null) => {
    columns.push(`${column} = ?`);
    values.push(value);
  };
  if (patch.spec !== undefined) {
    const spec = JSON.stringify(patch.spec);
    if (spec === undefined)
      throw new WatchError("invalid", "a watch's spec must be JSON");
    set("spec_json", spec);
  }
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

const ENDS: readonly WatchEnd[] = ["woken", "timed_out", "failed", "cancelled"];

export class WatchStore {
  readonly #db: Database;
  readonly #listeners = new Set<(watch: WatchRecord) => void>();

  constructor(db: Database) {
    this.#db = db;
  }

  /** Be told whenever a watch is created, updated, or finished. */
  onChange(listener: (watch: WatchRecord) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify(watch: WatchRecord): void {
    for (const listener of this.#listeners) listener(watch);
  }

  /**
   * Create an active watch. When `dedupeKey` is provided, atomically cancels any prior active
   * watch for the same `(ownerKind, ownerId, agentId, dedupeKey)` before enforcing
   * `maxActiveForOwner`. Refuses task duplicates with `active_exists`, active cap overflow with
   * `limit_exceeded`, and oversized checkpoints with `too_large`.
   */
  createOrReplace(input: NewWatch): {
    watch: WatchRecord;
    replaced: WatchRecord | undefined;
  } {
    const ownerKind: WatchOwnerKind = input.ownerKind ?? "task";
    const ownerId = (input.ownerId ?? input.taskId ?? "").trim();
    if (ownerId === "")
      throw new WatchError("invalid", "a watch needs an ownerId");
    if (
      ownerKind === "task" &&
      input.taskId !== undefined &&
      input.taskId !== ownerId
    )
      throw new WatchError(
        "invalid",
        "a task watch's taskId and ownerId must match",
      );
    const taskId = ownerKind === "task" ? ownerId : null;
    const agentId = input.agentId?.trim() || null;
    const turnMessageId = input.turnMessageId?.trim() || null;
    if (ownerKind === "conversation" && agentId === null)
      throw new WatchError(
        "invalid",
        "a conversation watch requires an agentId",
      );

    let dedupeKey: string | null = null;
    if (input.dedupeKey !== undefined && input.dedupeKey !== null) {
      const trimmed = input.dedupeKey.trim();
      if (trimmed.length > MAX_DEDUPE_KEY)
        throw new WatchError(
          "invalid",
          `a watch's dedupeKey must be at most ${MAX_DEDUPE_KEY} characters`,
        );
      if (trimmed !== "") dedupeKey = trimmed;
    }

    if (
      input.maxActiveForOwner !== undefined &&
      (!Number.isInteger(input.maxActiveForOwner) ||
        input.maxActiveForOwner < 1)
    )
      throw new WatchError(
        "invalid",
        "a watch's maxActiveForOwner must be a positive integer",
      );

    const notifyOnTimeout = input.notifyOnTimeout ?? ownerKind === "task";
    const id = crypto.randomUUID();
    const now = input.createdAt ?? Date.now();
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
      throw new WatchError("invalid", "a watch's spec must be JSON");

    let replacedId: string | undefined;
    try {
      this.#db.transaction(() => {
        if (dedupeKey !== null) {
          const prior = this.#db
            .query<{ id: string }, [string, string, string, string]>(
              `SELECT id FROM task_watch
                WHERE owner_kind = ? AND owner_id = ? AND COALESCE(agent_id, '') = ?
                  AND dedupe_key = ? AND status = 'active'
                LIMIT 1`,
            )
            .get(ownerKind, ownerId, agentId ?? "", dedupeKey);
          if (prior !== null) {
            const changed = this.#db
              .query(
                `UPDATE task_watch
                  SET status = 'cancelled', last_error = ?, updated_at = ?, finished_at = ?
                  WHERE id = ? AND status = 'active'`,
              )
              .run(
                "Replaced by a newer watch with the same dedupeKey.",
                now,
                now,
                prior.id,
              ).changes;
            if (changed > 0) replacedId = prior.id;
          }
        }

        if (input.maxActiveForOwner !== undefined) {
          const active = this.#db
            .query<{ n: number }, [string, string]>(
              `SELECT COUNT(*) AS n FROM task_watch
                WHERE owner_kind = ? AND owner_id = ? AND status = 'active'`,
            )
            .get(ownerKind, ownerId)!.n;
          if (active >= input.maxActiveForOwner) {
            throw new WatchError(
              "limit_exceeded",
              `active watch limit (${input.maxActiveForOwner}) reached for ${ownerKind} ${ownerId}; cancel an existing watch or pass dedupeKey to replace one`,
            );
          }
        }

        this.#db
          .query(
            `INSERT INTO task_watch
               (id, owner_kind, owner_id, task_id, agent_id, turn_message_id, dedupe_key, notify_on_timeout,
                run_id, machine_id, mode, summary, handoff, spec_json, current_state,
                phase_label, vars_json, history_json, last_effects_json, last_result_json,
                consecutive_timeouts, head_commit, next_check_at, expires_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            ownerKind,
            ownerId,
            taskId,
            agentId,
            turnMessageId,
            dedupeKey,
            notifyOnTimeout ? 1 : 0,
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
      })();
    } catch (error) {
      if (error instanceof WatchError) throw error;
      if (/UNIQUE constraint failed: task_watch\.task_id/.test(String(error)))
        throw new WatchError(
          "active_exists",
          `task ${ownerId} already has an active watch`,
        );
      if (/UNIQUE constraint failed/.test(String(error)))
        throw new WatchError(
          "active_exists",
          `an active watch with dedupeKey "${dedupeKey}" already exists`,
        );
      throw error;
    }

    const replaced =
      replacedId === undefined ? undefined : this.get(replacedId);
    if (replaced !== undefined) this.#notify(replaced);
    const created = this.get(id)!;
    this.#notify(created);
    return { watch: created, replaced };
  }

  /**
   * A watch, active. Refused with `active_exists` when the task has an active watch already, and
   * with `too_large` when its vars are over the cap.
   */
  create(input: NewWatch): WatchRecord {
    return this.createOrReplace(input).watch;
  }

  get(id: string): WatchRecord | undefined {
    const row = this.#db
      .query<Row, [string]>("SELECT * FROM task_watch WHERE id = ?")
      .get(id);
    return row === null ? undefined : recordOf(row);
  }

  /** The task's active watch, if it has one. */
  activeOf(taskId: string): WatchRecord | undefined {
    const row = this.#db
      .query<Row, [string]>(
        "SELECT * FROM task_watch WHERE owner_kind = 'task' AND task_id = ? AND status = 'active'",
      )
      .get(taskId);
    return row === null ? undefined : recordOf(row);
  }

  /** Active watches of an owner (optionally narrowed to one agent), oldest first. */
  activeForOwner(
    ownerKind: WatchOwnerKind,
    ownerId: string,
    agentId?: string,
  ): WatchRecord[] {
    return this.#db
      .query<Row, [string, string, string | null, string | null]>(
        `SELECT * FROM task_watch
          WHERE owner_kind = ? AND owner_id = ? AND status = 'active'
            AND (? IS NULL OR agent_id = ?)
          ORDER BY created_at, rowid`,
      )
      .all(ownerKind, ownerId, agentId ?? null, agentId ?? null)
      .map(recordOf);
  }

  /** Watches of an owner (newest first), optionally including ended watches. */
  listForOwner(
    ownerKind: WatchOwnerKind,
    ownerId: string,
    options: {
      agentId?: string | undefined;
      includeEnded?: boolean | undefined;
      limit?: number | undefined;
    } = {},
  ): WatchRecord[] {
    const includeEnded = options.includeEnded === true ? 1 : 0;
    const agentId = options.agentId ?? null;
    const limit = Math.max(1, Math.min(200, options.limit ?? 50));
    return this.#db
      .query<
        Row,
        [string, string, number, string | null, string | null, number]
      >(
        `SELECT * FROM task_watch
          WHERE owner_kind = ? AND owner_id = ?
            AND (? = 1 OR status = 'active')
            AND (? IS NULL OR agent_id = ?)
          ORDER BY created_at DESC, rowid DESC
          LIMIT ?`,
      )
      .all(ownerKind, ownerId, includeEnded, agentId, agentId, limit)
      .map(recordOf);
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
      if (watch !== undefined) this.#notify(watch);
    }
    return changed;
  }

  /** The task's newest watch, whatever its status. */
  lastOf(taskId: string): WatchRecord | undefined {
    const row = this.#db
      .query<Row, [string]>(
        "SELECT * FROM task_watch WHERE owner_kind = 'task' AND task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
      )
      .get(taskId);
    return row === null ? undefined : recordOf(row);
  }

  /** A task's watches, oldest first. */
  ofTask(taskId: string): WatchRecord[] {
    return this.#db
      .query<Row, [string]>(
        "SELECT * FROM task_watch WHERE owner_kind = 'task' AND task_id = ? ORDER BY created_at, rowid",
      )
      .all(taskId)
      .map(recordOf);
  }

  /**
   * The active watches whose next check is at or before `now`, or that have expired, soonest first:
   * what the scheduler has to look at.
   */
  due(now: number, limit = 100): WatchRecord[] {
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
  recover(): WatchRecord[] {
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
  checkpoint(id: string, patch: WatchCheckpoint): WatchRecord | undefined {
    const [columns, values] = assignments(patch);
    const changed = this.#db
      .query(
        `UPDATE task_watch SET ${[...columns, "updated_at = ?"].join(", ")}
          WHERE id = ? AND status = 'active'`,
      )
      .run(...values, Date.now(), id).changes;
    if (changed === 0) return undefined;
    const updated = this.get(id);
    if (updated !== undefined) this.#notify(updated);
    return updated;
  }

  /**
   * The watch ends: `active` -> `status`, with what the last check saw. Only one ending can happen;
   * the second of a race gets `undefined` and must not act on it (no wake, no message).
   */
  finish(
    id: string,
    status: WatchEnd,
    patch: WatchCheckpoint = {},
  ): WatchRecord | undefined {
    if (!ENDS.includes(status))
      throw new WatchError("invalid", `a watch cannot end as ${status}`);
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
    if (ended !== undefined) this.#notify(ended);
    return ended;
  }

  /** Cancel one active watch by id, if still active. */
  cancel(id: string, error: string | null = null): WatchRecord | undefined {
    return this.finish(
      id,
      "cancelled",
      error === null ? {} : { lastError: error },
    );
  }

  /** The task's active watch is cancelled, if it has one. Returns it as it ended. */
  cancelOf(
    taskId: string,
    error: string | null = null,
  ): WatchRecord | undefined {
    const active = this.activeOf(taskId);
    if (active === undefined) return undefined;
    return this.cancel(active.id, error);
  }

  /** Cancel all active watches belonging to `(ownerKind, ownerId)` (and optionally `agentId`). */
  cancelAllForOwner(
    ownerKind: WatchOwnerKind,
    ownerId: string,
    reason: string,
    agentId?: string,
  ): WatchRecord[] {
    const now = Date.now();
    const endedIds: string[] = [];
    this.#db.transaction(() => {
      const rows = this.#db
        .query<{ id: string }, [string, string, string | null, string | null]>(
          `SELECT id FROM task_watch
            WHERE owner_kind = ? AND owner_id = ? AND status = 'active'
              AND (? IS NULL OR agent_id = ?)`,
        )
        .all(ownerKind, ownerId, agentId ?? null, agentId ?? null);
      if (rows.length === 0) return;
      this.#db
        .query(
          `UPDATE task_watch
            SET status = 'cancelled', last_error = ?, updated_at = ?, finished_at = ?
            WHERE owner_kind = ? AND owner_id = ? AND status = 'active'
              AND (? IS NULL OR agent_id = ?)`,
        )
        .run(
          reason,
          now,
          now,
          ownerKind,
          ownerId,
          agentId ?? null,
          agentId ?? null,
        );
      for (const row of rows) endedIds.push(row.id);
    })();
    const ended: WatchRecord[] = [];
    for (const id of endedIds) {
      const watch = this.get(id);
      if (watch !== undefined) {
        this.#notify(watch);
        ended.push(watch);
      }
    }
    return ended;
  }

  /** Cancel all active watches owned by `agentId` across any non-task owner. */
  cancelAllForAgent(agentId: string, reason: string): WatchRecord[] {
    const now = Date.now();
    const endedIds: string[] = [];
    this.#db.transaction(() => {
      const rows = this.#db
        .query<{ id: string }, [string]>(
          `SELECT id FROM task_watch
            WHERE agent_id = ? AND status = 'active'`,
        )
        .all(agentId);
      if (rows.length === 0) return;
      this.#db
        .query(
          `UPDATE task_watch
            SET status = 'cancelled', last_error = ?, updated_at = ?, finished_at = ?
            WHERE agent_id = ? AND status = 'active'`,
        )
        .run(reason, now, now, agentId);
      for (const row of rows) endedIds.push(row.id);
    })();
    const ended: WatchRecord[] = [];
    for (const id of endedIds) {
      const watch = this.get(id);
      if (watch !== undefined) {
        this.#notify(watch);
        ended.push(watch);
      }
    }
    return ended;
  }
}
