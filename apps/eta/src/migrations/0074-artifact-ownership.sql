-- A routine can revise its own deliveries, but cannot claim an unowned historical artifact.
ALTER TABLE artifact ADD COLUMN routine_run TEXT;

-- The task is the owner while linked; its current group is a projection, not a second link.
UPDATE artifact SET conversation_id = NULL WHERE task_id IS NOT NULL;
CREATE VIEW scoped_artifact AS
SELECT a.id, a.title, a.publisher_agent, a.task_id, a.routine_run, a.created_at, a.updated_at,
       CASE WHEN a.task_id IS NULL THEN a.conversation_id ELSE t.conversation_id END AS conversation_id
  FROM artifact a LEFT JOIN task t ON t.id = a.task_id;

-- Pin review references to the submission that cited them. The comment is the receipt;
-- the view projects its references without copying ownership or file bytes.
CREATE VIEW submitted_artifact AS
SELECT c.task_id, e.value ->> 'artifactId' AS artifact_id, e.value ->> 'title' AS title,
       e.value ->> 'version' AS number
  FROM task_activity c, json_each(CASE WHEN json_valid(c.data) THEN c.data END, '$.artifacts') e
 WHERE c.kind = 'comment' AND e.type = 'object';
