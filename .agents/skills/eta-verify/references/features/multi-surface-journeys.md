# Multi-Surface Journeys

End-to-end journeys spanning chat, tasks, artifacts, inbox, settings, responsive breakpoints, reload, and host restart.

## Sub-features

- Move an active group reply to an independent task, then reuse the same agent in the group.

- `chat-to-task-loop`: Chat prompt -> `task_draft`/create -> Tasks Board/Plan -> `DockedTaskDetail` -> Artifact Preview -> Inbox Triage.
- `concurrent-isolation`: two active conversations streaming concurrently with independent `eta.composer.v2.*` drafts and outbox queues.
- `shortcut-and-responsive-sweep`: `Cmd/Ctrl+K`, `Cmd/Ctrl+B`, `Cmd/Ctrl+\`, and Inbox `Up`/`Down`/`Enter` across `>= 1200px`, `< 1080px`, and `< 600px`.
- `restart-recovery`: full browser reload plus host process restart verifying state read-back.

## How to get to it (user POV)

Run one continuous session on an isolated host + web client, moving across sidebar, chat, right rail, Tasks, Inbox, and Settings without resetting state mid-journey.

## How to verify

- Start two replies in a disposable group with a small uncommitted checkpoint. Double-click Move to task on one reply and reload. Check the draft, the other responder, one linked card, a distinct task session and its output using the checkpoint. Ask the original agent another question while the task is still running. Reopen the card and follow its source after restart.

```sh
bun run --cwd apps/client test test/next-workspace.test.tsx
```

- Stream in conversation A, switch to B and send, switch back to A; confirm separate `message` rows in `eta.sqlite` and intact drafts in `eta.composer.v2.*`.
- Create a task from chat, move it on Tasks Board, inspect `DockedTaskDetail`, preview an artifact, triage in Inbox, then reload browser AND restart host to verify read-back.
- Sweep global shortcuts at desktop (`1280 800`), narrow (`1024 768`), and phone (`390 844`).
- Switch task follow-up to Captain, submit a task, then check the Captain observation, board status and persisted reviewer setting after restarting. Manual acceptance or a successful Captain acceptance should not wake Captain again.
- With Captain acceptance on, submit incomplete work and check for feedback on the task, another run in the original executor session and a fresh review. The user should not need to confirm rework.

## Gotchas

- The task gets its description in a fresh session. Verify actual access to needed inputs and exclude unrelated transcript or secrets.

- State spans client `Storage`, `eta.sqlite`, `config.json`, `mcp.json`, and `sessions/*/journal.jsonl`: reload browser AND restart host to prove both halves survive.
- Toggling Colorful ↔ Minimalist swaps shells while keeping URL state and host subscriptions live.
- Native OS file drag-and-drop and desktop native menus stay manual outside `agent-browser` and must be reported as explicit gaps.
