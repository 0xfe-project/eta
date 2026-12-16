# Inbox Triage

Unified pending-items queue (`NextInboxPage` + `NextInboxPreview`) for resolving questions, tasks, drafts, proposals, and routines.

## Sub-features

- `six-variants`: unified triage across `question`, `review` task, `blocked` task, `task_draft`, `captain` proposal, and `routine` report/failure.
- `filter-and-keys`: filter segments with live counts, `Up`/`Down` list selection, and `Enter` to open the source target.
- `inline-resolution`: `inbox.answer`, approve/reject Captain proposal, confirm/discard task draft, review/return task, and mark routine seen.
- `per-item-isolation`: independent preview loading and error/retry states per item.

## How to get to it (user POV)

Click Pending (`next-nav-pending`) in the sidebar or use `Cmd/Ctrl+K`. Select rows by click or `Up`/`Down`, resolve inline in the preview pane, or press `Enter` to jump to the source.

## How to verify

```sh
bun run --cwd apps/client test test/next-inbox-loading.test.tsx
bun run --cwd apps/client test test/next-inbox-tasks.test.tsx
```

- Seed or trigger a pending question, task draft, or review task, resolve it inline in `NextInboxPreview`, and confirm the row leaves Pending.
- Verify updated `interaction`, `task`, or `captain` state in `eta.sqlite` (and resumed session), then reload to confirm it stays resolved.
- Test empty freeform rejection (`inbox.answer`) and isolated per-item error/retry rendering.

## Gotchas

- `inbox.answer` rejects empty `freeform` strings or empty `selections` arrays.
- `Up`/`Down`/`Enter` shortcuts use `when: "notEditing"` and pause under open modals; typing inside an answer input must not change selection.
- Host restarts expire pending questions (`expirePending`); one failing item preview must isolate retry without breaking sibling rows.
