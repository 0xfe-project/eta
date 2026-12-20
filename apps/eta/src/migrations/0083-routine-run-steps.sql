-- 1. Optional group conversation scope / delivery target on routines (NULL = global / Captain DM).
ALTER TABLE routine
  ADD COLUMN conversation_id TEXT REFERENCES conversation(id) ON DELETE SET NULL;

CREATE INDEX idx_routine_conversation
  ON routine(conversation_id)
  WHERE conversation_id IS NOT NULL;

-- 2. Run-level gate short-circuit reason and aggregate token count.
ALTER TABLE routine_run
  ADD COLUMN gate_reason TEXT;

ALTER TABLE routine_run
  ADD COLUMN token_count INTEGER NOT NULL DEFAULT 0;

-- 3. Normalized per-step execution trace for routine runs.
CREATE TABLE routine_run_step (
  run_id        TEXT    NOT NULL,
  step_index    INTEGER NOT NULL,
  step_id       TEXT    NOT NULL,
  kind          TEXT    NOT NULL CHECK (kind IN ('code', 'agent', 'gate')),
  title         TEXT    NOT NULL,
  status        TEXT    NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'skipped')),
  started_at    INTEGER NOT NULL,
  finished_at   INTEGER,
  duration_ms   INTEGER,
  preview_text  TEXT,
  commands_json TEXT,
  error_text    TEXT,
  skip_reason   TEXT,
  agent_id      TEXT,
  session_id    TEXT,
  token_count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, step_index),
  FOREIGN KEY (run_id) REFERENCES routine_run(id) ON DELETE CASCADE
);

CREATE INDEX idx_routine_run_step_session
  ON routine_run_step(session_id)
  WHERE session_id IS NOT NULL;
