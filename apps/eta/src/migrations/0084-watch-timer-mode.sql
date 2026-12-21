-- Add first-class one-shot `timer` mode to `task_watch` (#1213, Automations PR 5/6).
--
-- SQLite cannot alter a CHECK constraint in place, and nothing references `task_watch`, so we
-- recreate the table identically to `0078-watch-owners.sql` with `'timer'` added to `mode` and
-- copy every row in `rowid` order along with all 6 indexes.
CREATE TABLE task_watch_next (
  id TEXT PRIMARY KEY,
  owner_kind TEXT NOT NULL DEFAULT 'task' CHECK (owner_kind IN ('task', 'conversation', 'routine')),
  owner_id TEXT NOT NULL,
  task_id TEXT REFERENCES task (id) ON DELETE CASCADE,
  agent_id TEXT,
  dedupe_key TEXT,
  notify_on_timeout INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_timeout IN (0, 1)),
  run_id TEXT,
  machine_id TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('declarative', 'esm', 'event', 'timer')),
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
  CHECK ((status = 'active') = (finished_at IS NULL)),
  CHECK ((owner_kind = 'task') = (task_id IS NOT NULL)),
  CHECK (owner_kind != 'task' OR task_id = owner_id),
  CHECK (owner_kind != 'conversation' OR agent_id IS NOT NULL)
);

INSERT INTO task_watch_next (
  id, owner_kind, owner_id, task_id, agent_id, dedupe_key, notify_on_timeout,
  run_id, machine_id, mode, status, summary, handoff, spec_json, current_state, phase_label,
  vars_json, history_json, last_effects_json, last_error, consecutive_failures,
  consecutive_timeouts, next_check_at, expires_at, created_at, updated_at, finished_at,
  last_result_json, head_commit
)
SELECT
  id, owner_kind, owner_id, task_id, agent_id, dedupe_key, notify_on_timeout,
  run_id, machine_id, mode, status, summary, handoff, spec_json, current_state, phase_label,
  vars_json, history_json, last_effects_json, last_error, consecutive_failures,
  consecutive_timeouts, next_check_at, expires_at, created_at, updated_at, finished_at,
  last_result_json, head_commit
FROM task_watch ORDER BY rowid;

DROP TABLE task_watch;

ALTER TABLE task_watch_next RENAME TO task_watch;

CREATE UNIQUE INDEX task_watch_one_active ON task_watch (task_id) WHERE status = 'active' AND owner_kind = 'task';
CREATE UNIQUE INDEX task_watch_dedupe_active ON task_watch (owner_kind, owner_id, COALESCE(agent_id, ''), dedupe_key) WHERE status = 'active' AND dedupe_key IS NOT NULL;
CREATE INDEX task_watch_due ON task_watch (next_check_at) WHERE status = 'active';
CREATE INDEX task_watch_task ON task_watch (task_id, created_at) WHERE task_id IS NOT NULL;
CREATE INDEX task_watch_owner ON task_watch (owner_kind, owner_id, created_at);
CREATE INDEX task_watch_agent_active ON task_watch (agent_id, owner_kind, owner_id) WHERE status = 'active' AND agent_id IS NOT NULL;
