-- Bind conversation-owned external watches (`wait_external`) to the agent reply message
-- that created them, so clients can attach live trigger controls under the originating reply.
ALTER TABLE task_watch ADD COLUMN turn_message_id TEXT;
