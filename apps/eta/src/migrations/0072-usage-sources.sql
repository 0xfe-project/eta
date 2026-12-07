-- Usage: one table for every model request, whoever made it.
--
-- Until now only eta's own loop wrote here (the model layer's `generated`); a run on an external
-- runtime (Claude Code, Codex, an ACP agent) was counted only in `task_usage`, and only for a task.
-- From this version a run's transcript is counted here too, for a reply in a conversation, a task's
-- run and a routine's run alike.
--
-- `source` says which road a row came by: `model` (eta's own loop, one row per request),
-- `transcript` (an external runtime's assistant message, written when its run ends, `at` being the
-- message's own time), or `task_usage` (a row adopted from `task_usage`, for a run whose transcript
-- was counted there before this table took transcripts). `task_id` / `run_id` name the task run a
-- row was for, when it was one. `ref` is what an adopted row was (`task_usage:<id>`): unique, so
-- adopting again never counts a row twice.
ALTER TABLE usage ADD COLUMN task_id TEXT;
ALTER TABLE usage ADD COLUMN run_id TEXT;
ALTER TABLE usage ADD COLUMN source TEXT NOT NULL DEFAULT 'model';
ALTER TABLE usage ADD COLUMN ref TEXT;

CREATE UNIQUE INDEX usage_ref ON usage (ref) WHERE ref IS NOT NULL;
CREATE INDEX usage_run ON usage (run_id) WHERE run_id IS NOT NULL;
