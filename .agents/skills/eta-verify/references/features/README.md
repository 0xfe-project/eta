# Eta feature map

Behavior-level inventory of Eta (web/desktop `nsh` client and Bun host). Agents use this map to scope checks and verify real persisted side effects; humans use it as a regression checklist.

## Baseline preconditions

- Run an isolated host (`HOME="$VERIFY_HOME"`) on non-default ports (`18787` / `13000`); build `apps/client/dist/Eta` via `bun run --cwd apps/client package:web` or run `bun run dev`.
- Confirm fresh `GET /up` and `GET /version` before driving; clear stale bundles.
- Remember `eta.appearance.uiVersion` defaults to `"legacy"` (Minimalist). Switch to Colorful (`"next"`) in Settings → Appearance to test `src/next/` surfaces (requires `width >= 600` on non-mobile OS).
- Prefer `testID`, ARIA roles/labels, and keyboard shortcuts over coordinates; use `eval` only for post-action state inspection, never to bypass UI paths.
- Clean up `agent-browser` sessions, background PIDs, and `"$VERIFY_HOME"` on exit.

## Proof and skip reporting

For a fix or feature, read the matching feature file first. When a change spans shells, shortcuts, tasks, or host restarts, also read `multi-surface-journeys.md`.

- Exercise every reachable entry point, mode, and success, cancel, error, empty, and persistence path the change can affect.
- Record the action plus the observed side effect (SQLite rows in `eta.sqlite`/`logs.sqlite`, `config.json`, `mcp.json`, `sessions/<id>/journal.jsonl`, client `Storage`, and browser reload / host restart read-back).
- Mocks count only at the real external-dependency boundary; never skip the client UI, wire/tRPC layer, or storage under test.
- When a path is unreachable, name it, state the blocker (OS native dialog, external OAuth/API key, Tailscale, mobile/desktop target), and cover the closest real path.

## Full sweep

Walk this index top to bottom for broad regression sweeps, ending with `multi-surface-journeys.md`. Keep feature docs behavior-level, concise (~30–40 lines), and accurate to `origin/main`.

## Workspace & Navigation

- [sidebar-navigation](sidebar-navigation.md): Left sidebar collapse/resize, nav reorder, conversation rows, group menu, `Cmd/Ctrl+K` palette, host switcher.
- [new-conversation-places](new-conversation-places.md): Three-step group creation, folder selection and cloning, members, steward and optional opening message.

## Chat & Right Sidebar

- [chat-stream-process](chat-stream-process.md): Header, message stream, history paging, Copy/Retry, decision cards, jump bar, `NextProcessModal` timing/steps.
- [chat-composer](chat-composer.md): `EtaEditor` markdown, sticky recipients, `@`/`#` mentions, quote, `+` attachments, held queue/outbox, draft persistence.
- [right-sidebar-members-captain](right-sidebar-members-captain.md): Right rail tabs/resize/order, member cards, `MemberInspectModal` Trace/Context, Captain model & review cards.
- [right-sidebar-tasks-detail](right-sidebar-tasks-detail.md): Conversation Tasks tab tree/sort, 3-zone `DockedTaskDetail`, comments/attachments, status picker & confirm modals.
- [right-sidebar-artifacts-preview](right-sidebar-artifacts-preview.md): Artifacts search/filter popover/day groups, `ArtifactPreviewModal` versions, sandboxed `/preview/` & `/share/`, browser picker.
- [right-sidebar-files-terminal](right-sidebar-files-terminal.md): `NextFilesTab` tree, search, `NextFilePreviewModal` + `@mention`, `NextTerminalTab` interactive PTY & reconnect.

## Work, Triage & Analytics

- [tasks-board-plan-dag](tasks-board-plan-dag.md): Full Tasks page List/Board/Plan modes, Kanban drag-and-drop, Plan DAG dependency graph, task detail & create modals.
- [inbox-triage](inbox-triage.md): Unified Pending triage across 6 item types, filter tabs, `Up`/`Down`/`Enter` navigation, inline resolution, per-item error/retry.
- [automations-usage](automations-usage.md): Automations duty roster/attention cards, rule/trigger & webhook panels, report reader, Usage analytics & live quotas.

## Settings

- [settings-models-agents](settings-models-agents.md): Settings search, Model Services/CPA wizard, Agents 3-tab CRUD, External ACP agents, Runtimes, Plugins, Channels.
- [settings-machines-mcp-web](settings-machines-mcp-web.md): Machines & phone pairing/Tailscale, Saved Hosts, MCP servers (`mcp.json` & OAuth), Network Web Search & private allowlist.
- [settings-appearance-diagnostics](settings-appearance-diagnostics.md): Appearance (`uiVersion`, theme, `NextFontPicker`, widths), Diagnostics 6 tabs, backups/restore/reset, Updates, Memory.

## Host & Cross-Surface

- [desktop-bootstrap](desktop-bootstrap.md): Packaged launcher, host discovery, first download, supervision and upgrades.
- [host-tasks-sessions](host-tasks-sessions.md): SQLite schema/WAL/migrations, session `meta.json`/`journal.jsonl`, `task_run` queue & worktrees, group wake budget, crash cleanup.
- [multi-surface-journeys](multi-surface-journeys.md): End-to-end chat-to-task-to-inbox loop, concurrent session isolation, shortcut & responsive sweep, reload + restart persistence.

## Entry contract

Every feature file under `references/features/` (except this README) strictly contains these four H2 sections in ~30–40 lines:

1. `## Sub-features`
2. `## How to get to it (user POV)`
3. `## How to verify`
4. `## Gotchas`
