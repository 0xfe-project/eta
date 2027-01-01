# Right Sidebar Members & Captain

Chat right rail tabs, member management, `MemberInspectModal` Trace/Context inspection, and Captain controls.

## Sub-features

- `right-rail-tabs`: 5-tab bar (`members`, `tasks`, `artifacts`, `files`, `terminal`) with drag-reorder (`eta.next.chat.rightTabs`) and resize (`eta.next.panel.width`, `eta.panel.open`).
- `member-cards`: live status, a face that acts it out (`memberFaceState`), context usage ring, up to 3 `in_progress` tasks, invite/remove, steward switch, compact/reset context, and restart agent process (`conversations.releaseSession` for external runtimes).
- `channel-accounts`: a read-only list below the agent grid, one allowed sender per bound channel, including silent senders. Captain and group bindings are separate. Agent counts and actions exclude these rows.
- `member-inspect`: `MemberInspectModal` with `Trace` (live background tasks + `sessions.stopTask`, timing bar, transcript) and `Context` (prompt blocks + tools copy).
- `captain-controls`: the Captain's face (`captain.setAvatar`, drawn or put together by hand), `CaptainModelControls` (model + thinking level) and `NextCaptainReview` observation cards.
- In Captain's chat, `list_machines` finds a target for `propose_group` even before it has any projects or agents.

## How to get to it (user POV)

Open a conversation (`>= 1200px` inline rail, or click `next-chat-rail-toggle` below `1200px`). Open Members, click a card to inspect, or open Captain to adjust its model/thinking.

## How to verify

```sh
bun run --cwd apps/eta test test/captain-groups.test.ts
bun run --cwd apps/client test test/desktop-window.test.tsx
bun run --cwd apps/client test test/next-members-tab.test.tsx
bun run --cwd apps/client test test/social-accounts.test.tsx
bun run --cwd apps/client test test/next-captain-model.test.tsx
bun run --cwd apps/client test test/captain-avatar.test.tsx
```

- Bind two channels to a group in Settings → Channels. Include the same sender on both. Open Members, then switch to another group and Captain. Check that only the current bindings appear. Change the target or sender list, verify the channel rows in SQLite and reload. An unbound group has no Social accounts heading.
- Check a profile photo, a missing profile and a failed image. The platform logo stays visible while waiting or on failure. Verify the name priority (settings, platform, latest non-ID message name, localized platform account label).
- Drag-reorder right-sidebar tabs and resize the handle; reload and verify `eta.next.chat.rightTabs` and `eta.next.panel.width` in `Storage`.
- Send a message to a member. Its face moves while the reply is queued, working, waiting for an answer or stopping, on its card, in the message header and in the conversation row, and holds still once it is idle. A flat (2D) and a solid (3D) face of one character act each state out the same way. With reduced motion it shows one still pose.
- In each style, open Invite Agents. Confirm existing members are absent and agents pinned to another machine are disabled with the machine reason. Select A, filter by a mixed-case partial name and runtime/model to hide A, then select B. Check that no matches and all-agents-already-members are distinct, clearing retains both selections, and the invite button counts both even when one is hidden. Invite, reload, and verify both `participant` rows and the existing steward in `conversation`. Also verify member removal and steward changes in those rows.
- Open `MemberInspectModal` across `Trace` and `Context` (testing `sessions.stopTask` when active), and update Captain model/thinking with reload read-back.
- In the Captain's chat, change its face under Members (Colorful) or Context (Minimalist). Check `agent.avatar_seed` of the row with `system_role = 'captain'`, reload, and find the face in the sidebar, the messages and the Captain's cards.
- Ask Captain to propose a group by machine name and absolute path on a newly approved online daemon. Check that `list_machines` returns only `id`, `name`, `primary` and `status`, and that `propose_group` uses that `id` as `machineId`. Reject once and verify no project or group was created. Confirm a second proposal, restart and join `conversation.project_id` to `project` to check `machine_id` and `path`. Omitting `machineId` selects the primary. A regular member must neither see nor be able to call `list_machines`.
- Check that `task_in_review` appears as “Ready for review” in a Captain observation. Both reviewer switches may be off and the observation still arrives. Acceptance is opt-in under Settings → Tasks.
- For an idle external-runtime member (`isExternalRuntime`, e.g. `acp.*`, `claude`, `codex`) with an existing `sessionId` when `host.can("conversations.releaseSession")`, open Actions → **Restart agent process** in both Next (`next-member-action-release-<agentId>`) and Legacy (`ConversationMembers`). Verify the action is omitted for built-in `eta` agents and members without a `sessionId`, disabled while working/compacting/releasing, stops only that room's child process while keeping participant `sessionId` and history, queues any message sent mid-release until release finishes, and refuses busy or non-resumable agents without killing their process.

## Gotchas

- The chat page subscribes to `channels`. Rows and profiles use both channel ID and sender ID. Platform alone cannot distinguish two accounts.
- On native desktop, toggle Window transparency. In both styles the inline right panel should match the left sidebar while the conversation stays opaque. Check the parent row for a solid fill if the right side looks flat. Overlay drawers keep a solid background.
- Below `1200px` the right rail becomes an overlay drawer; keeping subscriptions warm across tab switches prevents blank avatar rings.
- `MemberCard` keys by `conversationId` and caps displayed tasks to 3 `in_progress` items (other statuses are excluded).
- Captain model/thinking controls render only in Captain conversations; external ACP runtimes read `acp` target metadata instead of `eta` context sections.
