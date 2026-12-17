-- Clients now mix the hash that picks the face of a bare avatar seed (a random string, a template
-- id, the agent's id), so a bare seed draws another face than before. Every agent keeps the face it
-- wears: its seed, and each of its recent ones, is written out as the shape and colour it was drawn
-- with (`etavatar:v3:<shape>:<color>`), which every client draws the same. An agent that never drew
-- a face gets the face of its id.
--
-- SQL cannot run the old hash, so the host puts each agent's pinned seeds in
-- `temp.migration_input` before migrating (`agents/avatar-pin.ts`), keyed `avatar:<agent id>`.
-- Without them (a test, a database without avatars yet) nothing changes.
CREATE TEMP TABLE IF NOT EXISTS migration_input (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

UPDATE agent
SET avatar_seed = (
    SELECT json_extract(value, '$.seed') FROM temp.migration_input
    WHERE key = 'avatar:' || agent.id
  ),
  avatar_seeds = (
    SELECT json_extract(value, '$.seeds') FROM temp.migration_input
    WHERE key = 'avatar:' || agent.id
  )
WHERE EXISTS (
  SELECT 1 FROM temp.migration_input WHERE key = 'avatar:' || agent.id
);
