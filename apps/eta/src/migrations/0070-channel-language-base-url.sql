-- Four columns of a channel.
-- `language`: the words eta sends to the chat platform on its own (the prompts for a task draft or a
-- question, the replies to /help and /pending, the command menu) are `zh` or `en`. Channels that
-- exist keep English, which is what they sent before.
-- `base_url`: the gateway address, for a platform whose token only works at the address it was issued
-- for (WeChat: the `baseurl` the QR login returns). NULL for the platforms that have one address
-- (Telegram), and for the channels that exist. Not a secret, so it is a plain column; the token stays
-- sealed in `secret`.
-- `sender_names`: the names the user gave to some of `allowed_senders`, a JSON object { senderId: name }.
-- Only what the user typed is here; a name the platform gives is asked for, never saved. `{}` for the
-- channels that exist.
-- `mirror`: 1 when what is said in the conversation the channel writes into also goes to every sender on
-- its list (an agent's words and files, and what Captain posts); 0 (off) for the channels that exist.

ALTER TABLE channel ADD COLUMN language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('zh', 'en'));

ALTER TABLE channel ADD COLUMN base_url TEXT;

ALTER TABLE channel ADD COLUMN sender_names TEXT NOT NULL DEFAULT '{}';

ALTER TABLE channel ADD COLUMN mirror INTEGER NOT NULL DEFAULT 0 CHECK (mirror IN (0, 1));
