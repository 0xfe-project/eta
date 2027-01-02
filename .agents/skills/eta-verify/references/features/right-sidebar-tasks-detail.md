# Right Sidebar Tasks & Detail

Conversation-scoped task list (`NextTasksTab`), 3-zone `DockedTaskDetail`, comments, and status transitions.

## Sub-features

- `tasks-tab`: conversation/project task list with sort menu, collapsible parent/subtask tree, needing-you highlights, and create button.
- `docked-detail`: 3-zone `DockedTaskDetail` (header with back/share/expand-modal, timeline/goal/deliverable PRs/dependencies/live-run strip/questions, bottom `NextTaskCommentBox` with `@` mention, `#` task completion, `/` and `@` session skill completion when linked to a `conversationId`, iOS/iPadOS `InputAccessoryView` quick toolbar, and `NextTaskStatusPicker`). External waits render directly above the task reply box through the compact right-sidebar mode in both UIs (`compact` on `NextExternalWaitCard` in Next `DockedTaskDetail`, and active-only `docked` on `TaskWatchPanel` in Legacy `PanelTask`): collapsed by default with 1-line status/phase, compact clickable CI link chip (`CI ↗`, full label preserved in tooltip/accessibility), expand chevron, and compact Cancel button; expanding reveals full `summary`, `Next check` / `Expires`, `lastProbeSummary`, and `lastError` (omitting `State trail` and `Handoff` in the narrow docked strip).
- `detail-modal-and-prompts`: `NextTaskDetailModal`, `NextTaskRunConfirm` (status/rerun confirmation), and `NextTaskReturnModal`, with native `Share` for task summaries and deliverable PR links when `Share.available()` is true.
- `executor-face`: beside a blocked task the executor's face runs into a wall (`taskFaceState`), moving in `DockedTaskDetail` and `NextTaskDetailModal`, still in the list.

## How to get to it (user POV)

Open the Tasks tab in the chat right sidebar, click a task row for `DockedTaskDetail`, click the expand-modal icon for `NextTaskDetailModal`, or click `+` to create a task.

In a task detail, **View source message** opens the original card or reply from the task's creation. **Open source conversation** opens the original conversation when a message cannot be located. Tasks without an identifiable origin do not show a source action.

## How to verify

```sh
bun run --cwd apps/client test test/next-tasks-tab.test.tsx
bun run --cwd apps/client test test/next-task-detail-parity.test.tsx
bun run --cwd apps/client test test/task-stepper-timeline.test.tsx
bun run --cwd apps/client test test/next-ios-input-accessory.test.tsx
bun run --cwd apps/client test test/task-run-attribution.test.tsx
```

- Create a task, transition status via `NextTaskStatusPicker` (confirming `NextTaskRunConfirm` if shown), and post a comment with an attachment.
- Inspect `task`, `task_activity`, and attachment records in `eta.sqlite` to confirm persistence.
- Follow a dependency chip (`next-docked-edge-*`), go back, verify per-task scroll restoration, and reload to confirm read-back.
- Confirm a chat draft, relink the resulting task to a different group, and open it from Tasks. Use `next-task-view-source` (Colorful) or `task-view-source` (Minimalist) and check that the original conversation opens. Repeat after the source is outside the newest history window. Verify that only the original card highlights when neighboring cards share its row, including when the group is collapsed.
- For an older direct `create_task`, verify the saved tool result resolves to the original reply. For a manually created task with a source conversation, verify that the action opens the group without a message highlight.
- In a task returned by Captain, check the defects and verification steps on its timeline. The original executor resumes without a user decision. Resubmission re-enters review.
- On a task whose creator differs from its assignee, let a run fail: the stuck/failed card, the status chip, and the `run_queued` / `run_started` / `run_failed` / blocked timeline entries must name the agent that ran it, while comments keep their own author and the header still shows assignee and creator as separate, labelled values.
- Check that a task without the Host’s `workspace.canViewChanges` flag or `tasks.changes` RPC hides the action. For a supported workspace, open **View changes** in the task thread or under its Inbox summary (`task-view-changes`), pick a file and return to the list. On a Minimalist phone, check that the title, refresh, back and close controls remain visible above the task scroll area. Close the dialog and ask for a correction in the same task. Shared projects show **Workspace changes** and a warning about other contributors. Stage an untracked file with the preview open and refresh. Its diff stays visible. Revert the selected file and refresh. Confirm the viewer says the file left the list and lets you go back.

## Gotchas

- Commenting on `backlog`, `done`, or `cancelled` tasks logs the comment without starting an executor run.
- `DockedTaskDetail` intentionally omits a Mark Done button above the reply box; initial load must show a skeleton until `tasks.<id>` settles.
- Scroll position restores per task ID; moving or rerunning tasks with active runs or worktrees prompts for confirmation first.
- `NextTaskCommentBox` creates a unique per-instance `inputAccessoryViewID` on iOS/iPadOS (preventing collisions when pane and docked composers coexist) and renders zero accessory chrome on Android, desktop, and web.
- `DockedTaskDetail` renders on the `recessed` right-sidebar surface and passes `bubbleVariant="card"` to `NextTaskTimeline` and `variant="card"` to `NextTaskBackgroundList` and `NextTaskQuestions` so those cards keep elevated `cardStyle` contrast in Light and Dark themes (while `NextTaskDetailPane` on `canvas` uses default `"surface"`).
- Both Colorful (`NextTaskTimeline`) and Minimalist (`TaskActivity`) group consecutive non-comment activity runs between comments onto a `16px` vertical stepper spine (`7px` semantic/hollow dots on a `1px` `border` rail, broken cleanly around comments), expanding collapsed `updates` groups inline along the same continuous rail.
- A run's events read as the agent that works in the run, never as the task's maker or last commenter: `lineActor` keeps an agent the host wrote on the entry, otherwise takes the run record's `workingAgentId`, then the run's `agentId`, and only then the task's executor (`assigneeAgentId ?? createdBy.agentId`) for a host that says nothing of it. The failed-run chip (`taskRunFailedBy`) and the blocked banner (`taskBlockedBy`) name that agent only when the newest executor run really failed, so a dependency-cancelled block stays unnamed.
- Artifact links in `DockedTaskDetail` and its `NextTaskDetailModal` go through the right sidebar/page-level `onOpenArtifact` callback rather than only local preview state; on narrow layouts that callback closes the drawer while the page-level preview remains. This keeps a task artifact preview alive when the drawer unmounts, and preserves the selected docked task for reopening after the preview closes.
