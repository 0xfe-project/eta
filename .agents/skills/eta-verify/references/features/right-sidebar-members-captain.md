# Right Sidebar Members & Captain

Chat right rail tabs, member management, `MemberInspectModal` Trace/Context inspection, and Captain controls.

## Sub-features

- `right-rail-tabs`: 5-tab bar (`members`, `tasks`, `artifacts`, `files`, `terminal`) with drag-reorder (`eta.next.chat.rightTabs`) and resize (`eta.next.panel.width`, `eta.panel.open`).
- `member-cards`: live status, context usage ring, up to 3 `in_progress` tasks, invite/remove, steward switch, and reset context.
- `channel-accounts`: a read-only list below the agent grid, one allowed sender per bound channel, including silent senders. Captain and group bindings are separate. Agent counts and actions exclude these rows.
- `member-inspect`: `MemberInspectModal` with `Trace` (live background tasks + `sessions.stopTask`, timing bar, transcript) and `Context` (prompt blocks + tools copy).
- `captain-controls`: `CaptainModelControls` (model + thinking level) and `NextCaptainReview` observation cards.

## How to get to it (user POV)

Open a conversation (`>= 1200px` inline rail, or click `next-chat-rail-toggle` below `1200px`). Open Members, click a card to inspect, or open Captain to adjust its model/thinking.

## How to verify

```sh
bun run --cwd apps/client test test/desktop-window.test.tsx
bun run --cwd apps/client test test/next-members-tab.test.tsx
bun run --cwd apps/client test test/next-captain-model.test.tsx
```

- Bind two channels to a group in Settings → Channels. Include the same sender on both. Open Members, then switch to another group and Captain. Check that only the current bindings appear. Change the target or sender list, verify the channel rows in SQLite and reload. An unbound group has no Social accounts heading.
- Check a profile photo, a missing profile and a failed image. The platform logo stays visible while waiting or on failure. Verify the name priority (settings, platform, latest non-ID message name, localized platform account label).
- Drag-reorder right-sidebar tabs and resize the handle; reload and verify `eta.next.chat.rightTabs` and `eta.next.panel.width` in `Storage`.
- Invite/remove a member or switch steward, then verify `participant` and `conversation` rows in `eta.sqlite`.
- Open `MemberInspectModal` across `Trace` and `Context` (testing `sessions.stopTask` when active), and update Captain model/thinking with reload read-back.
- Check that `task_in_review` appears as “Ready for review” in a Captain observation. Both reviewer switches may be off and the observation still arrives. Acceptance is opt-in under Settings → Tasks.

## Gotchas

- The chat page subscribes to `channels`. Rows and profiles use both channel ID and sender ID. Platform alone cannot distinguish two accounts.
- On native desktop, toggle Window transparency. In both styles the inline right panel should match the left sidebar while the conversation stays opaque. Check the parent row for a solid fill if the right side looks flat. Overlay drawers keep a solid background.
- Below `1200px` the right rail becomes an overlay drawer; keeping subscriptions warm across tab switches prevents blank avatar rings.
- `MemberCard` keys by `conversationId` and caps displayed tasks to 3 `in_progress` items (other statuses are excluded).
- Captain model/thinking controls render only in Captain conversations; external ACP runtimes read `acp` target metadata instead of `eta` context sections.
