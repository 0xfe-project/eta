-- A channel's gateway address, for a platform whose token only works at the address it was issued
-- for (WeChat: the `baseurl` the QR login returns). NULL for the platforms that have one address
-- (Telegram), and for the channels that exist. Not a secret, so it is a plain column; the token
-- stays sealed in `secret`.

ALTER TABLE channel ADD COLUMN base_url TEXT;
