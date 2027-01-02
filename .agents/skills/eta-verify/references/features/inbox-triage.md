# Inbox Triage

Unified pending-items queue (`NextInboxPage` + `NextInboxPreview`) for resolving questions, tasks, drafts, proposals, and routines.

## Sub-features

- `variants`: unified triage across `question`, `review` task, `blocked` task, `task_draft`, `routine_draft` (`id: "rd:<id>"`, `group: "other"`, Dry-Run `<PipelineSpine />` + Confirm / Edit `NextRoutineDraftModal` / Discard), `captain` proposal (incl. historical `create_routine`), and `routine` report/failure. Task-origin questions (`ownerOf(meta.conversationId).kind === "task"`, `replyId === null`) carry `taskId`, display `Task #<number>` (`任务 #<number>`) in list row provenance (Colorful) and breadcrumbs (Minimalist), and jump directly to that task on `Open` / `Enter` / `↗` (keeping `Open conversation` as a secondary link in Minimalist).
- `filter-and-keys`: borderless tonal `312px` `recessed` `role="listbox"` rail (no vertical divider borders against the sidebar or preview `canvas`) with short filter segments + `SegOption.meta` tabular counts (`All · Ask · Tasks · System` / `全部 · 提问 · 任务 · 提案`, with no duplicate title count badge), sibling `24×24px` `↗` row trigger, and silently active keyboard triage (`j`/`k`, `Up`/`Down`, `o` to open deliverable PR, `1–9` option keys without boxed keycaps, `Cmd/Ctrl+Enter` primary resolution incl. `routine_draft` confirm, and `Enter` to open the source target incl. `rd:<id>` in chat) without a bottom shortcut hint footer.
- `structured-pr-deliverables`: tonal `next-inbox-deliverables` strip (no header/count strip or nested light-mode border) fed by `BoardTaskDetail.pullRequests` (`workspace.branch` / `github_pr` watch probe + `finish_task` summary fallback) with state glyph, `#number` / `repo#number`, title, `head → base`, `+add −del`, expandable CI checks drawer, compact `#number ✓` badge on `InboxListRow`, inline `20px` `#number` chips in `NextMarkdown`, and collapsed `Referenced` caption for historical/superseded PRs.
- `pinned-triage-dock`: optional `44px` preview header with bottom hairline divider and right-aligned quick-open actions (no left breadcrumb, no `< 1/N >` queue stepper, no duplicate PR chip), scrollable middle `<NextScroll>`, and a pinned bottom Triage Dock (`next-inbox-triage-dock`, `flexShrink: 0`, top hairline divider, shown once item detail is ready) holding one primary CTA per variant. For `question` items, `next-inbox-reply-input` sits directly under the option list above the dock. For `review` and `blocked` tasks, the dock offers safe actions (`Mark Done`, `Open task`, `Rerun` with confirmation, and native `Share` when `Share.available()` is true, with native `Share` also on deliverable PR rows) with no inline send-back/rework input box.
- `inline-resolution`: `inbox.answer`, approve/reject Captain proposal, confirm/discard task draft, confirm/edit/discard `routine_draft` (`routines.confirmDraft` / `discardDraft`, also surfaced in Legacy `Pending` / `PendingBoard`), mark task done, and mark routine seen (plus batch mark-routines-read button). ACP `elicitation.form` (`elicitation/create`) prompts route here as `question` items via `session.ask` (`SessionRuntimeInput.ask`).
- `per-item-isolation`: independent preview loading and error/retry states per item.
- `blocked-face`: the executor's face of a `blocked` task runs into a wall in the preview and holds that pose in its row (`taskFaceState`).

## How to get to it (user POV)

Click Pending (`next-nav-pending`) in the sidebar or use `Cmd/Ctrl+K`. Select rows by click or `Up`/`Down`, resolve inline in the preview pane, or press `Enter` to jump to the source.

## How to verify

```sh
bun run --cwd apps/client test test/next-inbox-loading.test.tsx
bun run --cwd apps/client test test/next-inbox-tasks.test.tsx
```

- On a Colorful phone, check review and blocked tasks at 390px and 320px. Back, Pending, Tasks and Open share one 44px row directly above the scroll area. At large text sizes the actions can switch to icons. Check Back returns to the list, Tasks opens the task page, and Open goes to the conversation with the task selected in the panel. Reopen a cached review and check the PR card and dock.
- Questions (including task-origin ones) keep just Open. A phone proposal with neither an origin nor a Captain conversation has only Back and Pending. At tablet width (600–1023px), task previews omit the quick-open bar and divider. Check the stacked Back row and dock, then use Open task. At desktop width the separate quick-open bar returns.
- Seed or trigger a pending question, task draft, or review task, resolve it inline in `NextInboxPreview`, and confirm the row leaves Pending.
- Verify updated `interaction`, `task`, or `captain` state in `eta.sqlite` (and resumed session), then reload to confirm it stays resolved.
- In Colorful, open a Pending row on a phone and go back. The row should look like its unselected neighbors even though the current item is retained. On desktop the current row stays highlighted beside the preview.
- Test empty freeform rejection (`inbox.answer`) and isolated per-item error/retry rendering.

## Gotchas

- `inbox.answer` rejects empty `freeform` strings or empty `selections` arrays.
- Every Pending badge (Next sidebar and `NextPhoneTabBar`) counts `inboxItemsFromHost(host)`, the same list as `NextInboxPage`; never count `host.list("inbox")` directly — that section also carries settled question history.
- `Up`/`Down`/`Enter` shortcuts use `when: "notEditing"` and pause under open modals; typing inside an answer input must not change selection.
- Host restarts expire pending questions (`expirePending`); one failing item preview must isolate retry without breaking sibling rows.
- ACP `session/request_permission` remains auto-approved (`allow_once` / `allow_always`) and never opens an Inbox card; only ACP `elicitation.form` (`elicitation/create`) creates Inbox questions (and cancels them on turn stop, `$/cancel_request`, or agent exit).
- Task-origin `InteractionView` rows persist `interaction.task_id` (nullable for backward compatibility with historical rows and omitted on chat-origin asks). `Inbox.askObserve` resolves `ownerOf(meta.conversationId, taskOfRun)` before converting to `conversationOf(...)` so task-origin questions always record `taskId`, `replyId: null`, and their task's conversation.
