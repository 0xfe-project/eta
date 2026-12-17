# Sidebar & Navigation

Persistent workspace shell: left rail, utility nav order, groups, `Cmd/Ctrl+K` palette, and host switching.

## Sub-features

- `sidebar-toggle-resize`: hide/show (`Cmd/Ctrl+B`, `Cmd/Ctrl+\`) and drag-resize (`eta.sidebar.width`).
- `utility-nav-order`: drag-reorder items between `pinned` (`next-nav-pending`, `next-nav-tasks`) and `More` (`next-nav-routines`, `next-nav-plugins`, `next-nav-usage`).
- `conversation-rows`: Captain and group rows with unread/active badges and empty preview fallback.
- `group-actions`: context menu to rename, reset context, or archive a conversation.
- `search-palette`: `Cmd/Ctrl+K` switcher across groups, tasks, messages, agents, artifacts, and quick actions.
- `host-switcher`: `ETA ⌄` (`next-host-btn`) popover plus reconnecting banner and client update notice.

## How to get to it (user POV)

Open desktop/tablet workspace (`width >= 600px`). Press `Cmd/Ctrl+B` or `Cmd/Ctrl+\` to collapse the rail, `Cmd/Ctrl+K` to search, click `ETA ⌄` for hosts, right-click a group row for actions, or drag `next-nav-*` rows.

## How to verify

```sh
bun run --cwd apps/client test test/captain-context-menu.test.tsx
bun run --cwd apps/client test test/next-shell-stack2.test.tsx
bun run --cwd apps/eta test conversation-reset-context
bun run --cwd apps/client test test/next-shell-parity.test.tsx
bun run --cwd apps/client test test/next-drag-customization.test.tsx
```

- Toggle and drag-resize the sidebar, reload, and confirm `eta.sidebar.width` and `eta.next.sidebar.nav` persist in `Storage`.
- Rename and archive a group, check the `conversation` row in `eta.sqlite`, then reload to confirm state survives.
- Search groups, messages, and actions via `Cmd/Ctrl+K`, and check narrow layouts (`< 1080px` auto-collapse, `< 600px` phone shell).

- Right-click Captain on the expanded sidebar and collapsed rail in both shells. Long-press the phone Captain tab. Only Clear context should appear. Cancel and check that the session stays bound, then confirm and verify `participant.session_id` is null. A running reply blocks confirmation. Reload and send another message to check that the journal starts fresh while chat history stays visible.

## Gotchas

- Width `< 1080px` auto-collapses the Next sidebar; `< 600px` (or iOS/Android) unconditionally falls back to legacy `Workspace`.
- Empty conversations show a localized fallback string in `NextSidebar` and must never render blank.
- Active chat card borders clip if horizontal list padding shrinks; native desktop context menus differ from web and need manual checks.
