-- Supervised Workers M1 storage foundation (#1907):
-- Task visibility & origin provenance, agent worker guardrails, and supervision tables.

ALTER TABLE task ADD COLUMN visibility TEXT NOT NULL DEFAULT 'board' CHECK (visibility IN ('board', 'ephemeral'));
ALTER TABLE task ADD COLUMN origin_agent_id TEXT;
ALTER TABLE task ADD COLUMN origin_message_id TEXT;
ALTER TABLE task ADD COLUMN origin_task_id TEXT;
ALTER TABLE task ADD COLUMN worker_depth INTEGER NOT NULL DEFAULT 0 CHECK (worker_depth >= 0 AND worker_depth <= 3);
ALTER TABLE task ADD COLUMN worker_mode TEXT CHECK (worker_mode IS NULL OR worker_mode IN ('read', 'write'));
ALTER TABLE task ADD COLUMN worker_role TEXT;

CREATE INDEX idx_task_visibility_origin_conv
  ON task (visibility, origin_conversation_id, created_at);
CREATE INDEX idx_task_origin_task_id
  ON task (origin_task_id);
CREATE INDEX idx_task_origin_agent_visibility
  ON task (origin_agent_id, visibility);

ALTER TABLE agent ADD COLUMN allow_spawn_workers INTEGER NOT NULL DEFAULT 1 CHECK (allow_spawn_workers IN (0, 1));
ALTER TABLE agent ADD COLUMN max_concurrent_workers INTEGER NOT NULL DEFAULT 4 CHECK (max_concurrent_workers >= 1 AND max_concurrent_workers <= 16);
ALTER TABLE agent ADD COLUMN max_worker_depth INTEGER NOT NULL DEFAULT 1 CHECK (max_worker_depth >= 1 AND max_worker_depth <= 3);

CREATE TABLE worker_round (
  task_id           TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  generation        INTEGER NOT NULL CHECK (generation >= 1),
  root_id           TEXT NOT NULL,
  owner_kind        TEXT NOT NULL CHECK (owner_kind IN ('chat', 'task')),
  origin_lane       TEXT,
  executor_id       TEXT,
  model_override    TEXT,
  current_run_id    TEXT,
  request_id        TEXT,
  ownership_version INTEGER NOT NULL DEFAULT 1 CHECK (ownership_version >= 1),
  last_consumed_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_consumed_seq >= 0),
  phase             TEXT NOT NULL CHECK (phase IN (
    'queued', 'starting', 'running', 'waiting_answer', 'waiting_children',
    'waiting_external', 'redirecting', 'stopping', 'blocked',
    'done', 'failed', 'timed_out', 'stopped', 'promoted'
  )),
  deadline_at       INTEGER,
  stop_reason       TEXT,
  outcome           TEXT,
  summary           TEXT,
  error_code        TEXT,
  result_ref        TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  settled_at        INTEGER,
  PRIMARY KEY (task_id, generation)
);

CREATE INDEX idx_worker_round_root
  ON worker_round (root_id, settled_at);
CREATE INDEX idx_worker_round_open
  ON worker_round (phase) WHERE settled_at IS NULL;
CREATE UNIQUE INDEX idx_worker_round_request
  ON worker_round (root_id, request_id) WHERE request_id IS NOT NULL;

CREATE TABLE worker_delivery (
  id           TEXT PRIMARY KEY,
  task_id      TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  generation   INTEGER NOT NULL,
  kind         TEXT NOT NULL,
  dedupe_key   TEXT NOT NULL,
  sequence     INTEGER NOT NULL DEFAULT 0,
  target_owner TEXT NOT NULL,
  payload_ref  TEXT,
  state        TEXT NOT NULL CHECK (state IN ('pending', 'delivered', 'acknowledged', 'undeliverable', 'cancelled')),
  receipt_id   TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  UNIQUE (task_id, generation, kind, dedupe_key)
);

CREATE INDEX idx_worker_delivery_pending
  ON worker_delivery (target_owner, state, created_at);

CREATE TABLE worker_workspace (
  task_id          TEXT PRIMARY KEY REFERENCES task(id) ON DELETE CASCADE,
  base_revision    TEXT,
  result_revision  TEXT,
  delivery_state   TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_state IN ('pending', 'delivered', 'accepted', 'discarded', 'not_applicable')),
  cleanup_state    TEXT NOT NULL DEFAULT 'retained' CHECK (cleanup_state IN ('retained', 'kept', 'removed', 'absent', 'failed')),
  lease_generation INTEGER NOT NULL DEFAULT 1,
  retain_until     INTEGER,
  updated_at       INTEGER NOT NULL
);
