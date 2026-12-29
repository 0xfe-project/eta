# Sidebar & Navigation

Persistent workspace shell: left rail, utility nav order, groups, `Cmd/Ctrl+K` palette, and host switching.

## Sub-features

- `desktop-window-bar` integrates window controls with navigation. In both styles, ETA follows the window controls, search and collapse sit at the right edge in that order, and the plus sits beside Groups or Groups & chats. Minimalist keeps its 1px row dividers. macOS uses native controls. Windows and Linux use square controls at the top left.
- `sidebar-toggle-resize`: hide/show (`Cmd/Ctrl+B`, `Cmd/Ctrl+\`) and drag-resize (`eta.sidebar.width`, `260–420px`, default `288px`). In Colorful, `SettingsNav`, `Plugins` (`Installed` / `Skills`), `Pending`, and `Automations` report run rails inherit the same persisted `eta.sidebar.width` with responsive per-view clamps (`src/shared/next-sidebar-width.ts`), and each split rail exposes its own `PaneHandle` (`pane-handle-settings`, `pane-handle-plugins`, `pane-handle-skills`, `pane-handle-inbox`, `pane-handle-automations`) using per-instance focus state so simultaneous handles never double-fire keyboard arrows.
- `utility-nav-order`: drag-reorder items between `pinned` (`next-nav-pending`, `next-nav-tasks`) and `More` (`next-nav-routines`, `next-nav-plugins`, `next-nav-usage`).
- `conversation-rows`: Captain and group rows with unread/active badges and empty preview fallback. Expanded vs collapsed avatar sizes stay monotonic (`Captain`: `28px` → `20px`; groups: `20px` stack → `18px` lead inside a `28×28px` cell).
- `collapsed-rail`: the collapsed Colorful rail stays at 56px with single-line hover tooltips (`nextHintTooltip`) on each collapsed item (Captain status, pinned items, groups with unread count, New group, Settings) and a compact `···` (`next-nav-more`) button that opens a `NextPopover` (`next-nav-more-popover`) for More items.
- `group-actions`: context menu to rename, reset context, or archive a conversation.
- `scrollable-tiling`: with Appearance → Scrollable Tiling on (not on phones), the sidebar stays exactly as it is without it and is the strip's tab bar; there is no top bar. A group row, the Captain card (also on the collapsed rail, from `Cmd/Ctrl+K`, a notification or a chat link) opens its column at the end of `next-tiling-strip`, or scrolls to it when it is open; activity never reorders columns. While Captain's column has the focus no group row is marked. Each column's header has `next-chat-tile-close` (a quiet 24px `×`, in view while the column is hovered or the button is focused, always where there is no hover pointer), which closes the column only: the focus moves at once to the group column on the left, and the column shrinks and fades over 180ms before it leaves (at once under reduced motion); the last group column has none. A column's right panel (`next-chat-rail-toggle`) starts closed and stays as the reader left it per column for the visit. Columns are resizable: the edge between two columns (`next-tiling-tile-resize-<id>`, a `role="adjustable"` labelled Resize column) drags the chat on its left between 360 and 1280px, and a panel's own `pane-handle-nextPanel` moves the line between the panel and its chat while the column keeps its width (the chat never under 360px); the panel width is the device's `eta.next.panel.width` until dragged in that column. Open columns are kept per host in `eta.next.tiling.open:<origin>` (Captain's as `@captain`) and their dragged widths in `eta.next.tiling.sizes:<origin>` (`{<id>: {chat, panel?}}`), both come back after a reload, scrolled to the focused column.
- `search-palette`: `Cmd/Ctrl+K` switcher across groups, tasks, messages, agents, artifacts, and quick actions.
- `host-switcher`: `ETA ⌄` (`next-host-btn`) popover plus reconnecting banner and client update notice.
- `android-back-stack`: unified LIFO `BackHandler` stack (`src/shared/back-handler.ts`, priority `overlay > drawer > detail > navigation > root`) across Colorful (`NextWorkspace` and Next overlays/sub-pages) and Minimalist (`Workspace` and Legacy overlays/layers) down to `BackHandler.exitApp()`. Includes Android 14+ Predictive Back (`BackHandler.on("progress")` / `dispatchBackProgress`) with reactive root-level listener release (so system back-to-home preview stays intact at root), interactive scrub/cancel/seamless-pop in `createPushTransition` & `PushStack`, compositor-only preview feedback in `NextBottomSheet`, `NextModal`, `NextFullscreenOverlay`, and narrow left/right sidebar drawers, `registerNativeNavStack` coordination with mobile native `<NavStack>` (`PushStack`) so overlays still intercept back first while native stack pops yield cleanly without double-pop, and an iOS-only native Liquid Glass `<TabBar>` (`useNativePhoneTabBar` in `src/next/navigation/phone-tab-bar.tsx`, keeping Android's custom `NextPhoneTabBar`).

## How to get to it (user POV)

Open desktop/tablet workspace (`width >= 600px`). Press `Cmd/Ctrl+B` or `Cmd/Ctrl+\` to collapse the rail, `Cmd/Ctrl+K` to search, click `ETA ⌄` for hosts, right-click a group row for actions, or drag `next-nav-*` rows.

## How to verify

```sh
bun run --cwd apps/client test test/captain-context-menu.test.tsx
bun run --cwd apps/client test test/next-shell-stack2.test.tsx
bun run --cwd apps/client test test/next-collapsed-sidebar-peek.test.tsx
bun run --cwd apps/client test test/next-sidebar-proportions-and-width.test.tsx
bun run --cwd apps/eta test conversation-reset-context
bun run --cwd apps/client test test/desktop-window.test.tsx
bun run --cwd apps/client test test/macos-overlay-insets.test.tsx
bun run --cwd apps/client test test/next-shell-parity.test.tsx
bun run --cwd apps/client test test/next-tiling.test.tsx
bun run --cwd apps/client test test/tiling-columns.test.ts
bun run --cwd apps/client test test/next-tiling-read.test.tsx
bun run --cwd apps/client test test/tiling-visibility.test.ts
bun run --cwd apps/client test test/next-tiling-archived.test.tsx
bun run --cwd apps/client test test/tiling-archived.test.ts
bun run --cwd apps/client test test/next-drag-customization.test.tsx
bun run --cwd apps/client test test/back-handler.test.ts
bun run --cwd apps/client test test/push-transition.test.tsx
bun run --cwd apps/client test test/mobile-nav-tabbar.test.tsx
bun run --cwd apps/client test test/android-back-navigation.test.tsx
```

- Toggle and drag-resize the sidebar, switch across Settings, Plugins, Skills, Pending, and Automations reports, reload, and confirm `eta.sidebar.width` and `eta.next.sidebar.nav` persist and carry across views in `Storage`.
- On narrow tablets (`600px–1079px`), the outer sidebar clamps to leave `>=420px` for the canvas (`348px` max at `768px`), `Pending` stacks via `PushStack` when container width drops below `620px`, and `Automations` falls back to a fixed `180px` compact rail when room is tight.
- Rename and archive a group, check the `conversation` row in `eta.sqlite`, then reload to confirm state survives.
- With Scrollable Tiling on, open an idle group from the sidebar (a column appears at the end, the others stay put), press an open group's row (only scrolls), press the Captain card (a Captain column, still in the strip), close a column from its header, then reload and confirm the same columns come back in the same order.
- Search groups, messages, and actions via `Cmd/Ctrl+K`, and check narrow layouts (`600px–1079px` tablet/foldable default-expanded & collapsible, `< 600px` phone shell).

- Right-click Captain on the expanded sidebar and collapsed rail in both shells. Long-press the phone Captain tab. Only Clear context should appear. Cancel and check that the session stays bound, then confirm and verify `participant.session_id` is null. A running reply blocks confirmation. Reload and send another message to check that the journal starts fresh while chat history stays visible.

## Gotchas

- Colorful keeps the left sidebar expanded by default across tablet and desktop (`>= 600px`, including unfolded foldables, collapsible via toggle/shortcut or Android Back on `600px–1079px` with smooth collapse/expand animation) and switches to the phone layout below `600px` (while auto-collapsing the inline right rail below `1200px`). Both interface styles support phone layouts.
- Beside that sidebar a page at `768px` has about 480 points: Usage goes by its own width, so amounts and names stay whole.
- Collapse and reopen both Minimalist and Colorful. Check that the chat stays at the same height, the rail contains the expand button beneath the controls, and the sidebar returns to its previous width. While collapsed, use the plus above the groups to open creation and `Cmd/Ctrl+K` to search. Hover collapsed Colorful items to check single-line tooltips, and click `···` (`next-nav-more`) to open the More popover, navigate to a More item, and confirm it closes.
- Check for a single top-left control cluster when collapsing, reconnecting, opening Settings and resizing. Hover to check the marks. Native window buttons use system hit-testing, so verify minimize, restore, maximize and close on a disposable platform window.
- On macOS desktop, overlays, modals, lightboxes, and `NextPhonePage` keep their backdrops full-bleed while reserving reactive hidden `titleBar().height` (`44px`, `0` in native full screen or default title-bar mode) via `overlaySafeInsets()` without padding the root `<SafeArea>` workspace.
- A conversation's preview is the last thing said as plain words: Markdown marks and the data of drawn blocks are left out (a block's title stays), and a failed reply is skipped (`apps/eta/src/conversations/preview.ts`).
- With Scrollable Tiling on, confirm no column shows `next-right-sidebar` until its `next-chat-rail-toggle` is pressed, and that the panel stays open when another column is picked. Drag a panel's `pane-handle-nextPanel` left: the panel widens by as much, its chat narrows by as much, the column's width and the other columns do not change, and the edge stays under the pointer. Drag `next-tiling-tile-resize-<id>` right: that chat widens, the next column moves over by as much. Reload: the widths come back (`eta.next.tiling.sizes:<origin>` is written ~250ms after the drag). While a drag moves a column's width, its chat list's scroll indicator is hidden (`scrollbar={false}`, back 200ms after the last change): nsh's indicator does not follow a width change on the web, and a visible one would stay inside the column as a stale vertical bar.
- With Scrollable Tiling on, hover a column (or focus its close button) and see `next-chat-tile-close` fade in; press it and watch the column shrink and fade over ~180ms with the next column sliding into place, then leave.
- With Scrollable Tiling on, an archived group picked from `Cmd/Ctrl+K` (or reached by a link) gets a column like a live group; the column shows the chat page's Archived bar with Unarchive. Closing its column removes it; a live group archived while its column is open still loses the column.
- With Scrollable Tiling on, a column marks its conversation read only after at least two thirds of it (or of the strip) has stayed on screen for 0.8s: a column cut off at the strip's edge, or one a scroll passes over, keeps its unread in the column and in the sidebar until the user brings it into view.
- Empty conversations show a localized fallback string in `NextSidebar` and must never render blank.
- Active chat card borders clip if horizontal list padding shrinks; native desktop context menus differ from web and need manual checks.
