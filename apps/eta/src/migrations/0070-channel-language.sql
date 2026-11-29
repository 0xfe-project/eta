-- A channel's language: the words eta sends to the chat platform on its own (the prompts for a task
-- draft or a question, the replies to /help and /pending, the command menu) are `zh` or `en`.
-- Channels that exist keep English, which is what they sent before.

ALTER TABLE channel ADD COLUMN language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('zh', 'en'));
