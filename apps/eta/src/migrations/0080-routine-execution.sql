-- Code-First script execution mode (`execution.mode = "script"`).
-- NULL means default Captain prompt mode.
ALTER TABLE routine ADD COLUMN execution_json TEXT;
