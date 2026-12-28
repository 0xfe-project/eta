# New Conversation & Places

Two-step wizard to pick a machine and folder (or clone a repo), select agents and steward, and start a conversation.

## Sub-features

- `machine-switch`: pick target primary or online daemon machine in Step 1.
- `managed-folder`: choose **Let Eta manage the folder** in Step 1 to auto-create `<dataDir>/group/<slug>` (`~/.eta/group/<slug>` on default installs and remote daemons) via `projects.createManaged` with collision-safe suffixes and live slug preview in Step 2.
- `place-search-browse`: search recent places and local repositories (`places.search`), browse directories (`places.list`), and create folders (`places.mkdir`).
- `repo-clone`: list GitHub repos (`places.repos`) and clone (`places.clone`) with mid-clone cancel (`places.cancelClone`).
- `member-steward-pick`: Step 2 in Colorful and Minimalist searches names, filters candidates by runtime and full model ID (`agentAllowedOnMachine`), sets/clears steward, and names the group.
- `project-create`: auto-creates any missing `project` (`projects.create` or `projects.createManaged`) before opening the new `conversation`.

## How to get to it (user POV)

Click New Conversation in the sidebar header or run the new-group action in `Cmd/Ctrl+K`. Pick **Let Eta manage the folder** (or pick/create a directory or clone a repo) in Step 1, name the group and choose members and steward in Step 2, then create.

## How to verify

```sh
bun run --cwd packages/client-contracts test
bun run --cwd apps/eta test test/places.test.ts test/reset.test.ts
bun run --cwd apps/client test test/conversation-submits.test.tsx
bun run --cwd apps/client test test/next-chat-stack3.test.tsx
bun run --cwd apps/client test test/external-runtime-bounds.test.tsx
```

- Choose **Let Eta manage the folder**, enter a group name (e.g. `Q2 发布计划`), confirm the Step 2 live preview updates (`~/.eta/group/q2-发布计划`), create the group, and verify `<dataDir>/group/q2-发布计划` exists on disk.
- Archive the group (and/or project, or remove a remote daemon machine) and confirm `<dataDir>/group/<slug>` and its files remain intact on disk; creating another managed group with the same name allocates a fresh suffixed folder (`<slug>-<4hex>`).
- Create a folder via `places.mkdir`, complete Step 2, and verify the new directory exists on disk.
- In each style, keep the default member A, search for B with mixed case and surrounding spaces, then select B and make B steward. Combine runtime and model filters to hide B, verify the footer still counts both members, and create. Use **Clear filters** in a separate run to confirm all candidates return and keep their checked state. Compare no matches with the original empty inventory.
- Check `project`, `conversation`, and `participant` rows in `eta.sqlite` for both member IDs and the steward ID, then reload to confirm the group and members show in the sidebar and recent places.
- Cancel mid-wizard (including after choosing managed mode) and confirm zero stray directories, `project`, or `conversation` rows were written; verify directory search completes from known parent paths.

## Gotchas

- Managed folders are preserved across group archiving, project archiving, daemon machine removal, and host resets (`KEPT` in `apps/eta/src/reset.ts`).
- `projects.createManaged` never reuses an existing active or archived project path; on collision it appends a 4-hex suffix and sanitizes traversal/reserved names via `managedGroupSlug`.
- Clients skip a redundant `places.remember` call for managed groups because `projects.createManaged` records the resolved path on the host.
- The **Let Eta manage the folder** card only appears on online non-SSH machines when `host.can("projects.createManaged")` and directory creation (`capabilities().mkdir`) is available.
- At 390×844 in Minimalist, verify the member step retains the wizard’s tall sheet and that its filters and Start button are reachable without overlap.
- Agents pinned to another machine stay disabled in Step 2; switching machines in Step 1 recalculates compatible members.
- GitHub repo listing only enables when `capabilities().gh === "ready"`.
- Directory search completes from known parent folders (`apps/eta/src/places/`); selecting zero members keeps Create disabled.
- On phones the wizard is a bottom sheet: Cancel, Close, the scrim, Escape and dragging it down share one rule. While a clone runs they cancel the clone and leave the sheet open; while the conversation is being created they do nothing.
