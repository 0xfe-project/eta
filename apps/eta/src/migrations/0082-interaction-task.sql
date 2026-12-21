-- The board task whose session asked (`ownerOf(meta.conversationId)` when `kind = 'task'`).
-- Null for conversation or bare session asks, and for rows written before this column existed.
ALTER TABLE interaction ADD COLUMN task_id TEXT;
