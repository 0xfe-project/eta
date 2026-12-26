# Host Tasks & Sessions

Host SQLite schema, conversation/session lifecycle, task queue & git worktrees, group wakes, and crash recovery.

## Sub-features

- `sqlite-and-sessions`: `eta.sqlite` (WAL, foreign keys, migrations `0001..0079`) plus per-session `sessions/<id>/{meta.json,journal.jsonl}`.
- `engine-and-queue`: conversation engine (serial per session, parallel across sessions), `task_run` queue bounded by `machine.max_active_runs`, and host-level `watches/` scheduler (`task_watch` owners `"task" | "conversation" | "routine"`).
- `worktrees-and-wakes`: isolated worktrees on persisted semantic `worktree_branch` (3-tier `git-check-ref-format` validated/sanitized/title-or-id fallback, legacy `eta/task-<n>` preserved) under `$HOME/.eta/worktrees/<projectId>/task-<n>`, pure git-ref `base`, blocking task `finish_task`/`ask_group`/`wait_external` (`GROUP_WAKE_BUDGET = 3`), and non-blocking invisible conversation/Captain watches (`wait_for`/`list_watches`/`cancel_watch` with 4-layer GC).
- `crash-cleanup`: startup `failInterrupted` and `expirePending` cleanup for orphaned runs and questions.

## How to get to it (user POV)

Exercised through chat wakes, non-blocking conversation external watches, task execution, task comments, task waits, and host restarts (`bun apps/eta/src/main.ts ...` or `eta-host`); inspect state directly under `$HOME/.eta/`.

## How to verify

```sh
bun run --cwd apps/eta test test/task-run-attribution.test.ts
bun run --cwd apps/eta test test/tasks.test.ts test/sessions.test.ts test/task-workspace.test.ts test/task-worktree-release.test.ts test/task-watch.test.ts test/conversation-watch.test.ts test/task-comment-cross-scope.test.ts test/task-group-cross-scope.test.ts
```

- Run a conversation wake, non-blocking conversation watch, or task run; inspect `eta.sqlite` (`message`, `task`, `task_run`, `task_activity`, `task_watch`), `sessions/<id>/{meta.json,journal.jsonl}`, and worktree `worktree_branch` (semantic or legacy `eta/task-<n>`).
- Restart the host mid-run to confirm `failInterrupted` marks active rows `failed` while keeping completed history.
- Inspect `task_activity` after a failed run: `run_queued` / `run_started` / `run_failed` / `run_nudged` / `run_interrupted` and the `blocked` status entry the failure writes carry the executing agent as their actor (the system only when the task has no agent executor), and the task detail's run rows expose `workingAgentId`.
- Archive or delete both clean and dirty worktree tasks and verify only clean worktrees are removed while branches stay.
- Run `bun run --cwd apps/eta test captain-acceptance`. Inspect `captain_review` for one `task_in_review` or `task_blocked` per status entry, including ordinary tasks. Repeat edits, switch steward, and move to done without generating another review. Re-entering review must create a fresh one.
- Enable Captain acceptance, submit a task with `finish_task`, and verify the Captain reads the submission before marking it done. Check the actor in `task_activity`. Disable acceptance mid-review or resubmit the task and verify the old turn cannot accept it.
- With Captain acceptance enabled, fail six submissions before passing. Verify one `task_activity` comment per failed submission with `captainReviewId` and `wakes`, each in the same task and executor session. A chat-only reply should retry the undecided review. The five-wake limit still applies to ordinary comments.

## Gotchas

- Never edit shipped SQLite migrations (`scripts/check-migrations-frozen.sh` guards them).
- Who a run belongs to is `workingAgentOf(task, run) = run.agentId ?? executorOf(task)`: an agent-lane run is that agent's, an executor-lane run is the task's executor's. Status moves to `in_progress` that the system writes are left as the system's.
- `wait_for` (conversations) and `wait_external` (tasks) advertise `watch` as a strict union on `mode` (`apps/eta/src/watches/schema.ts`, built from the validators' own limits and key lists) and is compiled by the harness, so a call is refused as `invalid arguments for wait_for: …` / `invalid arguments for wait_external: …` before any watch is checked. `intervalMs` belongs to a state, never to the watch. What stays validator-only is stated in the descriptions and held as a row in `test/watch-schema.test.ts`: the graph rules (`initial` names a state that is not a wake state, a `wake: true` state is reachable from `initial` through `on`, every `to` names a state), the sizes, that a probe `url` and a script parse, the condition depth and part caps, and that an event's `task` and `from` name something that exists. The advertised schema carries no `maxLength` at all: JSON Schema counts code points, the validators count UTF-16 units (a handoff, a label) or bytes (a script, `vars`), so a cap written in the schema would let through what the validator refuses. The one place the schema is stricter is a declarative machine with no `mode`: the validator still checks it, the schema does not advertise it. `test/watch-schema.test.ts` drives both sides, checks that every row's `semantic`/`stricter` label is true of the row it is on, and guards against any tool advertising a free-form object parameter again.
- SQLite holds only `participant.session_id` pointers; transcripts live in `sessions/<id>/journal.jsonl` (or `daemon/sessions/` on daemons).
- Past `GROUP_WAKE_BUDGET` (3), `WAKE_BUDGET` (5), or `TASK_AGENT_WAKES` (5) automatic wakes since the user's last message/comment, `BudgetCheckpoint` pauses the pending wake, coalesces concurrent hits per scope, and wakes Captain with a compact high-signal progress log to call `decide_budget_checkpoint({ id, decision: "advance" | "stop", reason })`: `advance` steps linearly by `+base` clamped to `tasks.maxAutoWakeLimit` (default `10`, range `10..100`) and replays paused wakes; `stop` halts until the user writes again and posts Captain's one-line reason. When Captain is disabled, supervisor is off, Captain has no model, or `hardCap` is reached, wakes stop cleanly without waking Captain. Silent task runs are reminded once before failing.
- Conversation/Captain watches are soft-cancelled in `task_watch` (`status = 'cancelled'`, never physically deleted), default to silent timeout/failure, and deliver wakes only to `(conversationId, agentId)`.
- `comment_task` self-wake suppression only applies inside the same task session (`fromTaskId === task.id`); calling `comment_task` from a conversation (or another task) on a task assigned to the same agent wakes or steers its isolated task executor session (and satisfies its parked `reply` watch) within `TASK_AGENT_WAKES` (5) unless `wake: false` is passed.
- Cross-scope task-to-group wakes (`finish_task` maker auto-wake and `notify`, `ask_group` `mention` plus `wait_external` `reply`, and `TaskAsks` group routing on self-created group-linked tasks) allow waking the same agent's linked group session via `Engine.postFrom` with cross-scope `briefing.ts` framing (`(from task session)` speaker label and isolated-session note), subject to linked-group membership, `reactToResults` / `autoAnswerAsks`, `isCaptain`, and `GROUP_WAKE_BUDGET` (3). Same-conversation `mention` self-suppression stays intact, and unlinked self-created tasks' `ask_user` questions still go straight to the user's Inbox (no self-consult lane).
- Empty (`git init`, 0-commit / unborn `HEAD`) repositories fall back to `"local"` mode by default in `workspaceChooser` with no side effects, and reject explicit `"worktree"` requests with `<path> has no commits yet, so a git worktree cannot be created; use local mode or make an initial commit first` in both `workspaceChooser` and `prepareWorktree` (unless an explicit `base` resolves to a commit, or the task branch already exists).
