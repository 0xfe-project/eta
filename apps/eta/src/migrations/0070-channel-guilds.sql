-- `guilds`: 1 when the channel also answers in the server channels (guilds) its bot is in, where a
-- listed sender mentions the bot; 0 (direct messages only) by default. Discord only. It is a switch
-- because it needs the privileged MESSAGE_CONTENT intent, which Discord refuses (and then closes the
-- whole connection, direct messages included) until it is switched on in the Developer Portal.

ALTER TABLE channel ADD COLUMN guilds INTEGER NOT NULL DEFAULT 0 CHECK (guilds IN (0, 1));
