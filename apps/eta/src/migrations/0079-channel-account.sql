-- Native readers keep their token-only binding. Rotating a secret cannot rebind a direct channel.
ALTER TABLE channel ADD COLUMN account_id TEXT;
CREATE UNIQUE INDEX channel_account ON channel (platform, account_id) WHERE account_id IS NOT NULL;
