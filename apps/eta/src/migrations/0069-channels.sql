-- Channels: a chat-platform account (a Telegram bot) whose direct messages are written into a
-- group, or into Captain's own conversation. `secret` is the account's token sealed under the host's
-- key (`../secret`), never stored or returned in the clear. `target_kind` 'group' names the group in
-- `target_group_id` (a conversation id; no foreign key, a group that is gone is the channel's
-- `target_unavailable`); 'captain' keeps no id, Captain's conversation is looked up when a message
-- arrives. `cursor` is the platform's read position (Telegram's next update offset); NULL until the
-- first enable has dropped the backlog.

CREATE TABLE channel (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  name TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_group_id TEXT,
  allowed_senders TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  secret BLOB NOT NULL,
  cursor TEXT,
  last_message_at INTEGER,
  dropped_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (
    (target_kind = 'group' AND target_group_id IS NOT NULL)
    OR (target_kind = 'captain' AND target_group_id IS NULL)
  )
);
