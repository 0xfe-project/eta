-- Channels: a chat-platform account (a Telegram bot) whose direct messages are written into a
-- conversation. `secret` is the account's token sealed under the host's key (`../secret`), never
-- stored or returned in the clear. `conversation_id` NULL means Captain's own conversation,
-- whichever it is when a message arrives. `cursor` is the platform's read position (Telegram's next
-- update offset); NULL until the first enable has dropped the backlog.

CREATE TABLE channel (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  name TEXT NOT NULL,
  conversation_id TEXT,
  allowed_senders TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  secret BLOB NOT NULL,
  cursor TEXT,
  last_message_at INTEGER,
  dropped_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
