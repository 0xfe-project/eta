-- A task waiting on something outside it (#1285): a PR's CI, a deploy, another system's state. The
-- host keeps the watch, not a run: while a watch is `active` the task stays `in_progress` with no run
-- going, and the host checks the outside world itself until a state the watch wakes on, its timeout,
-- or too many failed checks in a row. Then the watch ends and the task's session carries on.
--
-- `mode` is how a check decides: `declarative` (a JSON condition tree) or `esm` (a one-step script
-- in a closed realm). `spec_json` is the watch as it was asked for (its states, handoff, timeouts).
-- `current_state` / `phase_label` are where the watch is now; `vars_json` is what an `esm` check
-- keeps from one check to the next, `history_json` the transitions so far, `last_effects_json` what
-- the last check did. The store caps each of those at 16 KiB.
--
-- `status` only moves from `active` to one of the ends, once: whoever ends a watch (a check that
-- wakes it, its timeout, a comment that cancels it) does so with `WHERE status = 'active'`, so of two
-- at once one wins. At most one watch of a task is active (`task_watch_one_active`); `task_watch_due`
-- is what the scheduler scans.
--
-- No foreign key on `run_id` / `machine_id`: the run that parked the task and the machine it checks
-- from are what the watch was made with, and outlive nothing.
CREATE TABLE task_watch (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  run_id TEXT,
  machine_id TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('declarative', 'esm')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'woken', 'timed_out', 'failed', 'cancelled')
  ),
  summary TEXT NOT NULL,
  handoff TEXT NOT NULL DEFAULT '',
  spec_json TEXT NOT NULL,
  current_state TEXT NOT NULL,
  phase_label TEXT,
  vars_json TEXT NOT NULL DEFAULT '{}',
  history_json TEXT NOT NULL DEFAULT '[]',
  last_effects_json TEXT NOT NULL DEFAULT '[]',
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  consecutive_timeouts INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_timeouts >= 0),
  next_check_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK ((status = 'active') = (finished_at IS NULL))
);

CREATE UNIQUE INDEX task_watch_one_active ON task_watch (task_id) WHERE status = 'active';
CREATE INDEX task_watch_due ON task_watch (next_check_at) WHERE status = 'active';
CREATE INDEX task_watch_task ON task_watch (task_id, created_at);
