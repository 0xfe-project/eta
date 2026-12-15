-- A group no longer stores a separate `decided` column: settled project and team decisions
-- live in the layered project memory system (`.eta/MEMORY.md` and `memory/topics/*.md`),
-- which survives context resets and is shared across conversations and tasks.
-- No index, trigger, view or CHECK reads the column, so it can be dropped in place.

ALTER TABLE conversation DROP COLUMN decided;
