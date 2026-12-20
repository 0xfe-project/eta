# New Conversation & Places

Two-step wizard to pick a machine and folder (or clone a repo), select agents and steward, and start a conversation.

## Sub-features

- `machine-switch`: pick target primary or online daemon machine in Step 1.
- `place-search-browse`: search recent places and local repositories (`places.search`), browse directories (`places.list`), and create folders (`places.mkdir`).
- `repo-clone`: list GitHub repos (`places.repos`) and clone (`places.clone`) with mid-clone cancel (`places.cancelClone`).
- `member-steward-pick`: Step 2 filters compatible agents (`agentAllowedOnMachine`), sets/clears steward, and names the group.
- `project-create`: auto-creates any missing `project` (`projects.create`) before opening the new `conversation`.

## How to get to it (user POV)

Click New Conversation in the sidebar header or run the new-group action in `Cmd/Ctrl+K`. Pick or create a directory (or clone a repo) in Step 1, choose members and steward in Step 2, then create.

## How to verify

```sh
bun run --cwd apps/eta test test/places.test.ts
```

- Create a folder via `places.mkdir`, complete Step 2, and verify the new directory exists on disk.
- Check `project`, `conversation`, and `participant` rows in `eta.sqlite`, then reload to confirm the group shows in the sidebar and recent places.
- Cancel mid-wizard and confirm zero stray `project` or `conversation` rows were written; verify directory search completes from known parent paths.

## Gotchas

- Agents pinned to another machine stay disabled in Step 2; switching machines in Step 1 recalculates compatible members.
- GitHub repo listing only enables when `capabilities().gh === "ready"`.
- Directory search completes from known parent folders (`apps/eta/src/places/`); selecting zero members keeps Create disabled.
- On phones the wizard is a bottom sheet: Cancel, Close, the scrim, Escape and dragging it down share one rule. While a clone runs they cancel the clone and leave the sheet open; while the conversation is being created they do nothing.
