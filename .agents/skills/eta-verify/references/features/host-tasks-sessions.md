# Host Tasks & Sessions

Host SQLite schema, conversation/session lifecycle, task queue & git worktrees, group wakes, and crash recovery.

## Sub-features

- `sqlite-and-sessions`: `eta.sqlite` (WAL, foreign keys, migrations `0001..0076`) plus per-session `sessions/<id>/{meta.json,journal.jsonl}`.
- `engine-and-queue`: conversation engine (serial per session, parallel across sessions) and `task_run` queue bounded by `machine.max_active_runs`.
- `worktrees-and-wakes`: isolated worktrees (`eta/task-<n>` under `$HOME/.eta/worktrees/<projectId>/task-<n>`), `finish_task`/`ask_group`/`wait_external` (`GROUP_WAKE_BUDGET = 3`).
- `crash-cleanup`: startup `failInterrupted` and `expirePending` cleanup for orphaned runs and questions.

## How to get to it (user POV)

Exercised through chat wakes, task execution, task comments, external waits, and host restarts (`bun apps/eta/src/main.ts ...` or `eta-host`); inspect state directly under `$HOME/.eta/`.

## How to verify

```sh
bun run --cwd apps/eta test test/tasks.test.ts test/sessions.test.ts test/task-worktree-release.test.ts
```

- Run a conversation wake or task run; inspect `eta.sqlite` (`message`, `task_run`, `task_activity`), `sessions/<id>/{meta.json,journal.jsonl}`, and worktree branch `eta/task-<n>`.
- Restart the host mid-run to confirm `failInterrupted` marks active rows `failed` while keeping completed history.
- Archive or delete both clean and dirty worktree tasks and verify only clean worktrees are removed while branches stay.
- Run `bun run --cwd apps/eta test captain-acceptance`. Inspect `captain_review` for one `task_in_review` or `task_blocked` per status entry, including ordinary tasks. Repeat edits, switch steward, and move to done without generating another review. Re-entering review must create a fresh one.
- Enable Captain acceptance, submit a task with `finish_task`, and verify the Captain reads the submission before marking it done. Check the actor in `task_activity`. Disable acceptance mid-review or resubmit the task and verify the old turn cannot accept it.
- With Captain acceptance enabled, fail six submissions before passing. Verify one `task_activity` comment per failed submission with `captainReviewId` and `wakes`, each in the same task and executor session. A chat-only reply should retry the undecided review. The five-wake limit still applies to ordinary comments.

## Gotchas

- Never edit shipped SQLite migrations (`scripts/check-migrations-frozen.sh` guards them).
- SQLite holds only `participant.session_id` pointers; transcripts live in `sessions/<id>/journal.jsonl` (or `daemon/sessions/` on daemons).
- Past `GROUP_WAKE_BUDGET` (3) automatic group wakes since the user's last message, mentions still post without waking members; silent task runs are reminded once before failing.
