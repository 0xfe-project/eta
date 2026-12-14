-- A group has no goal any more: what it is for is said in it, and a task carries its own goal.
-- No index, trigger, view or CHECK reads the column, so it can be dropped in place.

ALTER TABLE conversation DROP COLUMN goal;
