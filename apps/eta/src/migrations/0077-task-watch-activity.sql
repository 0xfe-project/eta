-- External wait (`wait_external`) lifecycle transitions on the task timeline (`watch`).
-- A CHECK cannot be altered in SQLite, so the table is recreated with `watch` added.
CREATE TABLE task_activity_next (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  run_id TEXT,
  kind TEXT NOT NULL CHECK (
    kind IN (
      'created', 'comment', 'status', 'assignee', 'title', 'description', 'conversation', 'artifact',
      'run_queued', 'run_started', 'run_completed', 'run_failed', 'run_interrupted', 'run_nudged',
      'dependency', 'parent', 'subtask', 'archived', 'unarchived', 'watch'
    )
  ),
  actor TEXT NOT NULL CHECK (actor IN ('user', 'agent', 'system')),
  actor_agent TEXT,
  body TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

INSERT INTO task_activity_next (id, task_id, run_id, kind, actor, actor_agent, body, data, created_at)
SELECT id, task_id, run_id, kind, actor, actor_agent, body, data, created_at FROM task_activity ORDER BY rowid;

DROP TABLE task_activity;
ALTER TABLE task_activity_next RENAME TO task_activity;
CREATE INDEX task_activity_task ON task_activity (task_id, kind);
CREATE INDEX task_activity_newest ON task_activity (task_id, created_at);
