-- What a watch needs to wake its task well (#1285 stage 2).
--
-- `last_result_json` is the last answer a check got from the outside world (the probe's result,
-- capped at 16 KiB like the rest): it is what the woken run is handed as "what was seen last", and
-- what a comment that cancels the watch passes on. `head_commit` is the commit the task's workspace
-- was at when the watch was made, so the next `wait_external` can tell whether anything was
-- committed between two waits: three waits in a row that only timed out, with nothing seen and
-- nothing committed between them, block the task instead of waiting again.
ALTER TABLE task_watch ADD COLUMN last_result_json TEXT;
ALTER TABLE task_watch ADD COLUMN head_commit TEXT;
