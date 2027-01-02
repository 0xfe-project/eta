# Chat Stream & Process

Chat header, message stream, decision cards, jump bar, and live/historical execution trajectory (`NextProcessModal`).

## Sub-features

- `chat-header`: title, shortened project path chip (`next-chat-header-path`), zero-idle-footprint group routines pill (`next-chat-routines-pill` / `legacy-chat-routines-pill`, returning `null` / `0px` when `groupRoutines.length === 0` or in Captain DM, opening Toggle / Run now / Open in Automations popover), and right-sidebar toggle (`next-chat-rail-toggle`). No new right-sidebar tab and no watch-to-routine conversion UI.
- `message-stream`: virtualized `NextMessageStream`, older-history paging, opt-in long-reply collapsing (`Settings → Appearance → Collapse long replies`, off by default — when off, long completed replies render directly in full with no `Expand`/`Collapse` toggle, fade, or wrapper; when on, long completed Agent final Markdown replies collapse into `next-reply-body` / `reply-body` with bottom fade and `Expand` / `Collapse` (`展开全文` / `收起回复`) toggle while short replies, streaming/working replies, process windows, cards, attachments, and widgets stay uncollapsed), reply-attached live watch trigger (`NextReplyWatches` / `ReplyWatches`, bound via `task_watch.turn_message_id` / `ConversationWatchView.turnMessageId` for `wait_for` / `list_watches` / `cancel_watch`, `0px` when idle, opening an upward `Background Triggers` popover with per-item hover Stop via `conversations.cancelWatch` solely beneath the originating reply with no duplicate strip above the composer (no right-sidebar watch tab, no watch-to-routine conversion UI); inline live countdown renders only for `timer` mode while `declarative`/`esm`/`event` rows show phase/status or `"Backing off"` and disclose cadence, expiry, and error/backoff details on expand), and hover-revealed Copy/Share/Retry bottom bars (native `Share` on messages and code blocks with `anchor` popover when `Share.available()` is true).
- `reply-face`: the sender's face thinks, works or writes with the newest step of a reply in flight (`replyFaceState`), then celebrates or melts once when it ends; replies opened later are at rest.
- `decision-cards`: inline `ask_user`, Captain proposals (keeping `captain_proposal` `create_routine` read-compat), `task_draft` confirm/discard, `routine_draft` / `routine_card` with compact Dry-Run `<PipelineSpine />` and Edit (`RuleConfigView` / `RoutineEditor` `draftConfirm`) / Confirm / Discard, and `NextPendingJumpBar` (`rd:<id>`).
- `rich-cards`: inline artifact cards/trays, grouped `send_file` image galleries and lightboxes, on-demand video previews for user and agent attachments, native Markdown UI blocks (`plot`, `diff`, `metrics`/`cards` with `onDraft`, `:::tabs` / `:::tab[Label]`), `show_html` WebView escape hatch (with historical `show_widget` compatibility), clickable `routine_report` delivery rows (`next-routine-report-row` / `legacy-routine-report-row` deep-linking `/automations/<routineId>?run=<runId>`), and centered system notices.
- `process-modal`: live process window plus `NextProcessModal` (`next-process-timing` bar, continuous trajectory steps, tool outputs).

## How to get to it (user POV)

Select any conversation or Captain chat. Send a prompt, hover a completed message for Copy/Retry, click a media image card to open the lightbox, scroll up to load older history, click a reply's process pill to open `NextProcessModal`, confirm/edit/discard an inline `routine_draft`, open the group header routines pill when group routines exist, or click a `routine_report` row to open its run.

## How to verify

- In both UIs, type a draft while a group reply is working. Double-click **Move to task** beside **Stop**. Before the turn ends, verify **Moving…** is disabled on another connected client and after a refresh. The live member flag clears on failure or turn end. Check for one private steer to that member, one standard `create_task` call, a short group reply and an independent task session. Reload and verify the draft and task survived with no extra user row. A late click should show an error without starting a turn. Check that Insert and Stop still work and the button is absent outside active, working group replies.

- In both desktop UIs, fill the latest 50 rows with 25 pairs of `@Ada prior` and a reply. At the bottom, choose Bob from the mention menu and send `@Bob unique`. Check the new chip before and after reload, then repeat with the names reversed. Minimalist should open the named member on press. Colorful user bubbles show the name without a member action. A reused text view can keep the same Markdown placeholder when the member changes.

- In both desktop UIs, wheel over a fully visible HTML card, including its buttons: the transcript should scroll and the buttons should still work. A card taller than the height cap must still scroll internally. Resize back below the cap and check that the transcript takes the wheel again.

- With Antigravity over ACP, call Eta's `show_html` with a widget larger than 400 characters and a `sendPrompt` button. Check desktop chat both immediately and after reopening the conversation: the button fills the composer without sending. Unrelated MCP servers and failed calls must not draw cards. Old rows that retained only truncated arguments cannot be replayed as widgets.

```sh
bun run --cwd apps/client test test/reused-mentions.test.tsx
bun run --cwd apps/client test test/reply-collapse.test.tsx
bun run --cwd apps/client test test/next-chat-stack3.test.tsx
bun run --cwd apps/client test test/next-colorful-typography.test.tsx
bun run --cwd apps/client test test/active-watches.test.ts test/next-reply-watches.test.tsx test/legacy-reply-watches.test.tsx
bun run --cwd apps/client test test/next-chat-automations-presence.test.tsx test/legacy-chat-automations-presence.test.tsx test/system-notices.test.tsx
bun run --cwd apps/client test test/next-process.test.tsx
bun run --cwd apps/client test test/lightbox.test.tsx
bun run --cwd apps/client test test/agent-attachments.test.tsx
bun run --cwd apps/client test test/next-media-gallery.test.tsx
bun run --cwd apps/client test test/legacy-media-gallery.test.tsx
bun run --cwd apps/client test test/markdown-blocks.test.tsx
```

- In both skins, with Settings → Appearance → Collapse long replies off (default), long completed replies render directly in full with no `Expand`/`Collapse` button, fade, or collapse wrapper. Turn the setting on and verify long completed replies collapse by default (including after streaming finishes), toggle cleanly between `Expand` and `Collapse`, keep process, cards, and attachments visible, and restore direct full rendering with no toggle button when turned back off.
- In each skin, tap `picture-image` to zoom a landscape and portrait image. Tap a fitted or scrolled margin in `picture-stage` and the outer padding to close only the preview. Check toolbar, swipe, drag release, Escape and Back.
- Reopen a chat with a real MP4 and a `send_file` video. Verify no video GETs on scroll. Open each play icon, check the authenticated GET and paused player, play, pause, close while playing and verify silence. Download the original even on a decode error and compare bytes.
- Send a prompt and wait on settled completion (never fixed sleeps); verify `message` rows in `eta.sqlite` and `sessions/<id>/journal.jsonl`.
- Verify groups without routines render 0 DOM nodes (`0px`) for the header routines pill; groups with `>= 1` routine show count + running dot + working Toggle / Run now / Open in Automations popover.
- Confirm or discard a `task_draft` or `routine_draft`, verify single in-place transition (`routine_draft` -> `routine_card`) + `task`/`routine` row in `eta.sqlite`, then reload to confirm persistence.
- Click a `routine_report` row with `routineId` + `runId` and verify navigation to `/automations/<routineId>?run=<runId>` (and plain-text fallback when `routineId` is absent).

## Gotchas

- A task source link supplies both the card ID and its sequence to the history jump. A card grouped under an agent reply is highlighted by its own ID in either the open tray or the collapsed rows.
- The host serves videos as downloads. Only an open viewer gives local media to the platform player. Codec support varies by platform.
- On-screen decision cards stay hidden from `NextPendingJumpBar`; only off-screen pending cards appear.
- `task_draft`, `task_card`, and consecutive agent `send_file` image grouping bind within the same agent turn (`turnMessageId` / `rootMessageId`); Captain chats omit the project path chip.
- Dual-mode cross-group coordination (`coordinate_group`, `Steward` default or `Captain` via Settings → Tasks) renders as normal message rows with subtle inline header badges (no bespoke cards) in both Colorful (`NextMessageStream`) and Minimalist (`Message`): outbound (`→ <Group>` / `→ Captain`), inbound `groupCoordinationInbound` in target group or Captain chat (`From <Group> · <Agent>` / `来自 <群名> · <Agent>`, showing clean request prose), Steward-mode resolution (`From <Group> · Replied` / `From <Group> · Declined`), and Captain `resolve_group_request` (`Captain` + `Replied to <Agent>` / `Declined · <Agent>`, resolving Captain's avatar/name without group membership). Held `groupCoordinationInbound` and `groupCoordinationResolution` rows are treated as `isAgentNotice` (hidden from the user's composer queue) without being hidden from the transcript.
- Task artifact events in task threads render as activity lines rather than cards; sending must not blank `NextMessageStream` on scroll-to-bottom.
- Inline `NextMarkdown` chips (`next-file-chip`, `next-paste-chip`, `next-pr-chip`, `next-picture-chip`, mention) clamp to `LineRoom` via `clampInlineChipMaxWidth` inside user/agent bubbles and keep full filenames readable in `next-file-tooltip` on hover.
- Colorful `NextMarkdown` uses adaptive prose leading (`14/22` on Desktop/Tablet with `~68ch` / `680px` prose measure in Standard width without capping Wide mode or structured blocks, and `14/21` on Phone `< 600px`), high-density 3:1 heading spacing & tight tracking (`H1` `18/4` `-0.02em`, `H2` `16/4` `-0.015em`, `H3` `12/2` `-0.01em`, first heading `0` top margin), `8px` paragraph/list bottom spacing (`0` on last, `3px` list item gap), and `2px` hairline blockquotes, while Minimalist remains untouched.
- Active conversation triggers (`conversations.<id>` section `watches`) appear solely beneath their originating replies via `NextReplyWatches` / `ReplyWatches` (`0px` / zero timers when idle, no composer-above strip; one-shot `timer` watches wake as `"woken"`, never silent `"timed_out"`, and are the only mode showing a live inline countdown — polling and event watches keep cadence, expiry, and probe-error backoff details behind inline expand, matching the host scheduler's error-only exponential backoff).
