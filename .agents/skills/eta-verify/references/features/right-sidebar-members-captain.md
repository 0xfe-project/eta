# Right Sidebar Members & Captain

Chat right rail tabs, member management, `MemberInspectModal` Trace/Context inspection, and Captain controls.

## Sub-features

- `right-rail-tabs`: 5-tab bar (`members`, `tasks`, `artifacts`, `files`, `terminal`) with drag-reorder (`eta.next.chat.rightTabs`) and resize (`eta.next.panel.width`, `eta.panel.open`).
- `member-cards`: live status, context usage ring, up to 3 `in_progress` tasks, invite/remove, steward switch, and reset context.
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

- Drag-reorder right-sidebar tabs and resize the handle; reload and verify `eta.next.chat.rightTabs` and `eta.next.panel.width` in `Storage`.
- Invite/remove a member or switch steward, then verify `participant` and `conversation` rows in `eta.sqlite`.
- Open `MemberInspectModal` across `Trace` and `Context` (testing `sessions.stopTask` when active), and update Captain model/thinking with reload read-back.
- Check that `task_in_review` appears as “Ready for review” in a Captain observation. Both reviewer switches may be off and the observation still arrives. Acceptance is opt-in under Settings → Tasks.

## Gotchas

- On native desktop, toggle Window transparency. In both styles the inline right panel should match the left sidebar while the conversation stays opaque. Check the parent row for a solid fill if the right side looks flat. Overlay drawers keep a solid background.
- Below `1200px` the right rail becomes an overlay drawer; keeping subscriptions warm across tab switches prevents blank avatar rings.
- `MemberCard` keys by `conversationId` and caps displayed tasks to 3 `in_progress` items (other statuses are excluded).
- Captain model/thinking controls render only in Captain conversations; external ACP runtimes read `acp` target metadata instead of `eta` context sections.
