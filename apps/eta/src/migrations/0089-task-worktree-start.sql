-- A moving branch cannot reconstruct where an existing task started.
ALTER TABLE task ADD COLUMN worktree_start_sha TEXT;
