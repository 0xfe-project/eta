# Right Sidebar Files & Terminal

Project file tree, unified `NextFilePreviewModal`, and live interactive project PTY (`NextTerminalTab`).

## Sub-features

- `file-tree`: expandable `NextFilesTab` backed by TanStack Query (`projectsApi.queries.directory`), collapse-all, and path-flattening search.
- `file-preview`: `NextFilePreviewModal` for code, Markdown preview, and images, with copy-path and `@mention` into the composer.
- `terminal-pty`: `NextTerminalTab` (`projects.terminalList` / `terminalOpen`), live PTY over `projects.terminals.<id>`, exit banner, fresh shell, and reconnect replay.

## How to get to it (user POV)

Open a project conversation and pick Files or Terminal in the right sidebar. Expand folders or search files to preview and `@mention`, or type commands directly into Terminal.

## How to verify

```sh
bun run --cwd apps/client test test/next-right-sidebar-files.test.tsx
bun run --cwd apps/client test test/next-terminal-tab.test.tsx
```

- Expand subdirectories, open code/Markdown/image previews in `NextFilePreviewModal`, click `@mention`, and confirm the path inserts into the composer.
- In Terminal, write a marker file (`echo ok > .verify-term`), verify it on disk, reload/switch tabs to confirm PTY reattach keeps output, then remove the marker.
- Verify offline-machine error rendering when the project machine is disconnected.

## Gotchas

- `NextFilesTab` search scans only directories already loaded into `dirCache`/`subDirCache` — unexpanded deep folders will not appear until opened.
- Switching projects clears `expanded` and `subDirCache`; files larger than `MAX_PREVIEW_BYTES` skip full inline preview.
- `NextTerminalTab` buffers `data` events in `held` during reattach so reconnects neither drop nor interleave output; folder icons load from a pinned `material-icon-theme` CDN.
