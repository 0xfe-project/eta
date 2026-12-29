# New Conversation & Places

Open New Group from the sidebar, the phone conversation list or the command palette. Both styles use the same three steps.

## Sub-features

- `machine-switch` defaults to the online primary machine. Use the machine menu to switch to an online daemon. The new machine has its own directory queries and eligible members.
- `place-search-browse` shows recent folders before a source is chosen. Open one directly or use Choose folder to open the file-manager folder browser (clickable breadcrumbs / editable path bar, quick places & Windows drives, inline directory filter, inline new folder, hidden-folder toggle, single-click select & double-click/`›` open).
- `managed-folder` offers New folder alongside Choose folder and Clone repo. The name previews the folder under `~/.eta/group`. Edit lets the user choose a different location.
- `repo-clone` accepts a Git URL or a GitHub repository. Pick a parent and explicitly start the clone. The user can cancel a running clone or reuse an existing checkout.
- `member-steward-pick` supports name, runtime and model filters. The first selected member is the initial steward. Change or clear the steward in the preview.
- `project-create` resolves the folder and project before creating the conversation. The optional opening message uses the chat outbox after creation.

## How to get to it (user POV)

1. Choose a recent folder, choose another folder, create a folder or clone a repository. Only the New folder form asks for a group name here.
2. Select at least one member. The selected count toggles between everyone and the selection. Continue to the preview.
3. Edit the name, folder or members from the preview. Check the steward and the recipient hint. Create the group with or without an opening message.

## How to verify

```sh
eval "$(nshvm env)" && nshvm use
bun run --cwd packages/client-contracts test
bun run --cwd apps/eta test test/places.test.ts test/reset.test.ts
bun run --cwd apps/client test test/conversation-submits.test.tsx
bun run --cwd apps/client test test/next-chat-stack3.test.tsx
bun run --cwd apps/client test test/next-chat-stack3-unit.test.ts
bun run --cwd apps/client test test/external-runtime-bounds.test.tsx
bun run --cwd apps/client test test/next-modal-backdrop-and-buttons.test.tsx
```

- In both styles on desktop and a 390×844 phone, verify all three options start unselected and every footer is reachable without dragging the sheet higher. Pick a recent folder, rename the group in preview and create. Check that the existing folder is unchanged and no opening message was sent.
- Enter `Q2 发布计划` under New folder. Check the live preview, go to the preview and back, then cancel. No project, conversation or new folder should exist. Repeat and create. Check `<dataDir>/group/q2-发布计划` and the recorded project path. Try a custom folder too. Fail project creation after mkdir and retry. The folder should be created once.
- Switch to a remote machine, check the path separators and confirm incompatible agents are disabled. Type a Git URL, select a clone parent, start the clone and test cancellation.
- Select A and B. Hide B with the filters and verify both stay selected. Toggle the selected count, clear the filters and check that all agents return. Compare no results with an empty inventory.
- Make A steward. Mention B in the first message and edit the members from the preview. Check the draft, the recipient hint and the submit label on return. Submit twice quickly. Verify one conversation, two participants, A as steward and one user message mentioning B in `eta.sqlite`. Reload and check the new chat.
- Reject conversation creation after resolving a project, then retry. Verify the same project ID is used. Reject a first send and verify the group stays open with a retryable outbox entry.

## Gotchas

- The managed location requires `projects.createManaged` and directory creation support on an online non-SSH machine. Older hosts can still offer ordinary folders. The host resolves name collisions and may append a four-digit hex suffix. Managed projects already record the resolved location.
- Managed files survive group or project archival, daemon removal and host resets. Check the `KEPT` list in `apps/eta/src/reset.ts`.
- GitHub listing requires `capabilities().gh === "ready"`. Explicit cloning is a separate filesystem action. Cancelling group creation leaves a completed checkout intact.
- While cloning, closing the sheet requests cancellation and leaves it open. During creation, repeated submits and dismissal are blocked.
