-- A task can wait on eta's own events too (#1285 H): a reply on the task, another task's status, its
-- subtasks ending. Those watches are `mode = 'event'`: no probe, no machine, woken by the board's own
-- events and checked again after a restart. They keep everything else of the row as it is.
--
-- A CHECK cannot be changed in place, so the table is made again and its rows copied. Nothing
-- references `task_watch`, so dropping the old one cascades nowhere.
CREATE TABLE task_watch_next (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  run_id TEXT,
  machine_id TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('declarative', 'esm', 'event')),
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
  last_result_json TEXT,
  head_commit TEXT,
  CHECK ((status = 'active') = (finished_at IS NULL))
);

INSERT INTO task_watch_next (id, task_id, run_id, machine_id, mode, status, summary, handoff,
  spec_json, current_state, phase_label, vars_json, history_json, last_effects_json, last_error,
  consecutive_failures, consecutive_timeouts, next_check_at, expires_at, created_at, updated_at,
  finished_at, last_result_json, head_commit)
SELECT id, task_id, run_id, machine_id, mode, status, summary, handoff,
  spec_json, current_state, phase_label, vars_json, history_json, last_effects_json, last_error,
  consecutive_failures, consecutive_timeouts, next_check_at, expires_at, created_at, updated_at,
  finished_at, last_result_json, head_commit
FROM task_watch ORDER BY rowid;

DROP TABLE task_watch;

ALTER TABLE task_watch_next RENAME TO task_watch;

CREATE UNIQUE INDEX task_watch_one_active ON task_watch (task_id) WHERE status = 'active';
CREATE INDEX task_watch_due ON task_watch (next_check_at) WHERE status = 'active';
CREATE INDEX task_watch_task ON task_watch (task_id, created_at);
