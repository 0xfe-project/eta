# Right Sidebar Artifacts & Preview

Conversation artifacts tab, full-bleed `ArtifactPreviewModal`, versioning, sandboxed previews, and public shares.

## Sub-features

- `artifacts-tab`: search box, funnel filter popover (sort, task-linked-only, publisher with active dot + 1-click reset), and day groups (Today/Yesterday/Earlier).
- `preview-modal`: full-bleed `ArtifactPreviewModal` with version switcher, sandboxed iframe or PDF viewer, and ZIP download.
- `sharing-and-browsers`: public `/share/<token>/` create/copy/revoke, native `Share` button + `anchor` `ViewRef` popover on iPad/macOS for public share links and Export PDF/ZIP downloads, plus Option/Alt+Click browser picker.

## How to get to it (user POV)

Open the Artifacts tab in the chat right sidebar (or click an artifact card under a message/task) to launch `ArtifactPreviewModal`. Use the funnel button to filter, or Option/Alt+Click to pick a browser.

## How to verify

```sh
bun run --cwd apps/client test test/next-previewers-parity.test.tsx
bun run --cwd apps/client test test/next-artifact-browser-picker.test.tsx
```

- Publish or seed a multi-version artifact, switch versions in `ArtifactPreviewModal`, and confirm the rendered entry updates to match.
- On localhost and LAN hosts, verify that public link creation and copying are hidden in both preview layouts. Existing shares can still be revoked. Preview and downloads remain available. Use a public host for the share flow below.
- Create a share link and `curl -i` `/share/<token>/` and `/preview/<cap>/files/<entry>` to confirm `200`, `Content-Security-Policy: sandbox ...` (without `allow-same-origin`), `Referrer-Policy: no-referrer`, and no `Set-Cookie`.
- Revoke the share link and verify `404` (not SPA fallback), then inspect `artifact` and `artifact_share` rows in `eta.sqlite`.

## Gotchas

- The built-in `artifact-report` skill guides Agent-authored HTML. For a report-guidance check, compare outputs from the same completed-task context and source evidence. Read the opening visual and its captions alone. Can you explain the change, why it matters, and what remains unverified? Then check each acceptance status and its supporting evidence against the input. The viewer renders the HTML the Agent publishes.
- `/preview/` and `/share/` HTML runs in an opaque origin (`Access-Control-Allow-Origin: *`); missing or revoked shares must return `404`, never `index.html`.
- Switching directly to another artifact while `ArtifactPreviewModal` stays open must reset `selectedVersion` to the new artifact.
- Task artifact events in task timelines render as activity lines rather than standalone artifact cards.
- Opening an artifact from the Artifacts tab or a docked task detail on a phone/narrow layout closes the right sidebar drawer first; the preview is owned by `NextChatPage` so it stays open even if the drawer unmounts. Do not move `previewArtifact` (or task-detail timeline preview state) back inside the drawer; closing the preview leaves the prior right tab and docked task selected for reopening.
