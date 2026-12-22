-- Enforce singleton global Captain and add durable cross-group return tickets.
-- 1. Rebind IM channels that pointed at Captain-only group conversations to Captain's own chat.
UPDATE channel
SET target_kind = 'captain',
    target_group_id = NULL,
    updated_at = unixepoch() * 1000
WHERE target_kind = 'group'
  AND target_group_id IN (
    SELECT c.id
    FROM conversation c
    WHERE c.kind = 'group'
      AND EXISTS (
        SELECT 1
        FROM participant p
        JOIN agent a ON a.id = p.agent_id
        WHERE p.conversation_id = c.id
          AND a.system_role = 'captain'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM participant p
        WHERE p.conversation_id = c.id
          AND p.agent_id NOT IN (SELECT id FROM agent WHERE system_role = 'captain')
      )
  );

-- 2. Archive Captain-only groups without deleting historical rows (messages, tasks, artifacts, attachments).
UPDATE conversation
SET archived = 1,
    steward_id = NULL,
    updated_at = unixepoch() * 1000
WHERE kind = 'group'
  AND EXISTS (
    SELECT 1
    FROM participant p
    JOIN agent a ON a.id = p.agent_id
    WHERE p.conversation_id = conversation.id
      AND a.system_role = 'captain'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM participant p
    WHERE p.conversation_id = conversation.id
      AND p.agent_id NOT IN (SELECT id FROM agent WHERE system_role = 'captain')
  );

-- 3. Reassign steward_id on multi-member groups where Captain held steward.
UPDATE conversation
SET steward_id = (
      SELECT p.agent_id
      FROM participant p
      WHERE p.conversation_id = conversation.id
        AND p.agent_id NOT IN (SELECT id FROM agent WHERE system_role = 'captain')
      ORDER BY p.rowid ASC
      LIMIT 1
    ),
    updated_at = unixepoch() * 1000
WHERE kind = 'group'
  AND steward_id IN (SELECT id FROM agent WHERE system_role = 'captain');

-- 4. Settle in-flight Captain replies in group conversations.
UPDATE message
SET status = 'stopped',
    revision = revision + 1,
    updated_at = unixepoch() * 1000
WHERE conversation_id IN (SELECT id FROM conversation WHERE kind = 'group')
  AND agent_id IN (SELECT id FROM agent WHERE system_role = 'captain')
  AND status IN ('queued', 'working', 'waiting_for_input', 'stopping');

-- 5. Expire pending non-task interactions owned by Captain in group conversations.
UPDATE interaction
SET status = 'expired',
    revision = revision + 1,
    updated_at = unixepoch() * 1000
WHERE status = 'pending'
  AND task_id IS NULL
  AND agent_id IN (SELECT id FROM agent WHERE system_role = 'captain')
  AND conversation_id IN (SELECT id FROM conversation WHERE kind = 'group');

-- 6. Cancel active conversation watches owned by Captain in group conversations.
UPDATE task_watch
SET status = 'cancelled',
    finished_at = unixepoch() * 1000,
    updated_at = unixepoch() * 1000
WHERE owner_kind = 'conversation'
  AND status = 'active'
  AND agent_id IN (SELECT id FROM agent WHERE system_role = 'captain')
  AND owner_id IN (SELECT id FROM conversation WHERE kind = 'group');

-- 7. Remove Captain participant rows from all group conversations (keeping Captain's own conversation intact).
DELETE FROM participant
WHERE agent_id IN (SELECT id FROM agent WHERE system_role = 'captain')
  AND conversation_id IN (SELECT id FROM conversation WHERE kind = 'group');

-- 8. Durable return-ticket ledger for dual-mode cross-group coordination (steward-direct & captain-mediated).
CREATE TABLE coordination_request (
  id                    TEXT    PRIMARY KEY,
  mode                  TEXT    NOT NULL
                                CHECK (mode IN ('steward', 'captain')),
  from_conversation_id  TEXT    NOT NULL REFERENCES conversation (id) ON DELETE CASCADE,
  from_agent_id         TEXT    NOT NULL,
  from_message_id       TEXT    REFERENCES message (id) ON DELETE SET NULL,
  to_conversation_id    TEXT    REFERENCES conversation (id) ON DELETE SET NULL,
  to_agent_id           TEXT,
  target_hint           TEXT,
  root_message_id       TEXT,
  hop_depth             INTEGER NOT NULL DEFAULT 1 CHECK (hop_depth >= 1),
  request_text          TEXT    NOT NULL,
  context_text          TEXT,
  status                TEXT    NOT NULL DEFAULT 'open'
                                CHECK (status IN ('open', 'resolved', 'declined')),
  resolved_by_agent_id  TEXT,
  resolution_message_id TEXT    REFERENCES message (id) ON DELETE SET NULL,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL,
  resolved_at           INTEGER
);

CREATE INDEX idx_coordination_request_status_created
  ON coordination_request (status, created_at DESC);

CREATE INDEX idx_coordination_request_from_conversation
  ON coordination_request (from_conversation_id, created_at DESC);

CREATE INDEX idx_coordination_request_to_conversation_status
  ON coordination_request (to_conversation_id, status, created_at DESC)
  WHERE to_conversation_id IS NOT NULL;

CREATE INDEX idx_coordination_request_root_message
  ON coordination_request (root_message_id)
  WHERE root_message_id IS NOT NULL;

ALTER TABLE captain_assignment
  ADD COLUMN request_id TEXT REFERENCES coordination_request (id) ON DELETE SET NULL;

CREATE INDEX idx_captain_assignment_request
  ON captain_assignment (request_id)
  WHERE request_id IS NOT NULL;
