# Chat Stream & Process

Chat header, message stream, decision cards, jump bar, and live/historical execution trajectory (`NextProcessModal`).

## Sub-features

- `chat-header`: title, shortened project path chip (`next-chat-header-path`), and right-sidebar toggle (`next-chat-rail-toggle`).
- `message-stream`: virtualized `NextMessageStream`, older-history paging, and hover-revealed Copy/Retry bottom bars.
- `decision-cards`: inline `ask_user`, Captain proposals, `task_draft` confirm/discard, and `NextPendingJumpBar`.
- `rich-cards`: inline artifact cards/trays, widgets, and centered system notices.
- `process-modal`: live process window plus `NextProcessModal` (`next-process-timing` bar, continuous trajectory steps, tool outputs).

## How to get to it (user POV)

Select any conversation or Captain chat. Send a prompt, hover a completed message for Copy/Retry, scroll up to load older history, or click a reply's process pill to open `NextProcessModal`.

## How to verify

```sh
bun run --cwd apps/client test test/next-chat-stack3.test.tsx
bun run --cwd apps/client test test/next-process.test.tsx
```

- Send a prompt and wait on settled completion (never fixed sleeps); verify `message` rows in `eta.sqlite` and `sessions/<id>/journal.jsonl`.
- Open `NextProcessModal` to inspect `next-process-timing` segments and expanded tool input/output blocks.
- Confirm or discard a `task_draft`, verify single in-place transition + `task` row in `eta.sqlite`, then reload to confirm persistence.

## Gotchas

- On-screen decision cards stay hidden from `NextPendingJumpBar`; only off-screen pending cards appear.
- `task_draft` and `task_card` folding bind by `turnMessageId`; Captain chats omit the project path chip.
- Task artifact events in task threads render as activity lines rather than cards; sending must not blank `NextMessageStream` on scroll-to-bottom.
