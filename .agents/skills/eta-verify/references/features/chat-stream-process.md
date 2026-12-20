# Chat Stream & Process

Chat header, message stream, decision cards, jump bar, and live/historical execution trajectory (`NextProcessModal`).

## Sub-features

- `chat-header`: title, shortened project path chip (`next-chat-header-path`), and right-sidebar toggle (`next-chat-rail-toggle`).
- `message-stream`: virtualized `NextMessageStream`, older-history paging, and hover-revealed Copy/Share/Retry bottom bars (native `Share` on messages and code blocks with `anchor` popover when `Share.available()` is true).
- `decision-cards`: inline `ask_user`, Captain proposals, `task_draft` confirm/discard, and `NextPendingJumpBar`.
- `rich-cards`: inline artifact cards/trays, grouped `send_file` image media galleries/lightboxes, widgets, and centered system notices.
- `process-modal`: live process window plus `NextProcessModal` (`next-process-timing` bar, continuous trajectory steps, tool outputs).

## How to get to it (user POV)

Select any conversation or Captain chat. Send a prompt, hover a completed message for Copy/Retry, click a media image card to open the lightbox, scroll up to load older history, or click a reply's process pill to open `NextProcessModal`.

## How to verify

- Exhaust a group steward's quota with another eligible member present. Check the failed reply and Inbox choice. Dismissal must leave `conversation.steward_id` unchanged; selecting a replacement changes only the group's steward and posts the normal system announcement.

```sh
bun run --cwd apps/client test test/next-chat-stack3.test.tsx
bun run --cwd apps/client test test/next-process.test.tsx
bun run --cwd apps/client test test/next-media-gallery.test.tsx
bun run --cwd apps/client test test/legacy-media-gallery.test.tsx
```

- Send a prompt and wait on settled completion (never fixed sleeps); verify `message` rows in `eta.sqlite` and `sessions/<id>/journal.jsonl`.
- Verify consecutive agent `send_file` images share one grouped media gallery (preserving per-image captions in cards and lightbox) and toggle `Images in messages` (`expanded` default vs `compact`) in Settings.
- Open `NextProcessModal` to inspect `next-process-timing` segments and expanded tool input/output blocks.
- Confirm or discard a `task_draft`, verify single in-place transition + `task` row in `eta.sqlite`, then reload to confirm persistence.

## Gotchas

- On-screen decision cards stay hidden from `NextPendingJumpBar`; only off-screen pending cards appear.
- `task_draft`, `task_card`, and consecutive agent `send_file` image grouping bind within the same agent turn (`turnMessageId` / `rootMessageId`); Captain chats omit the project path chip.
- Task artifact events in task threads render as activity lines rather than cards; sending must not blank `NextMessageStream` on scroll-to-bottom.
