-- Two columns of a channel.
-- `language`: the words eta sends to the chat platform on its own (the prompts for a task draft or a
-- question, the replies to /help and /pending, the command menu) are `zh` or `en`. Channels that
-- exist keep English, which is what they sent before.
-- `base_url`: the gateway address, for a platform whose token only works at the address it was issued
-- for (WeChat: the `baseurl` the QR login returns). NULL for the platforms that have one address
-- (Telegram), and for the channels that exist. Not a secret, so it is a plain column; the token stays
-- sealed in `secret`.

ALTER TABLE channel ADD COLUMN language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('zh', 'en'));

ALTER TABLE channel ADD COLUMN base_url TEXT;
