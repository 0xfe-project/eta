# Tasks Board & Plan DAG

Workspace task management (`NextTasksPage`): List, Kanban Board drag-and-drop, Plan DAG dependencies, and detail pane/modals.

## Sub-features

- `view-modes`: List view, Kanban Board (`next-tasks-board`) with `PanResponder` drag-and-drop, and Plan DAG (`NextTasksPlanBoard`) with SVG dependency edges.
- `header-filters`: status tabs, agent avatar filter, text search, and Display Options (grouping, Show Done, Show Archived, card props).
- `plan-dependencies`: drag-connect handles and `NextAddDependencyModal` (`tasks.addDependency` / `removeDependency`).
- `detail-and-create`: side `NextTaskDetailPane`, `NextTaskDetailModal`, and `CreateTaskModal`. External waits in both Next UI (`NextExternalWaitCard`) and Legacy UI (`TaskWatchPanel`) collapse by default to one row with status indicator, 1-line phase/summary, optional direct CI link (`TaskWatchSummaryView.link`), expand toggle, and Cancel wait while active.
- `executor-face`: the executor's face acts out a blocked task (`taskFaceState`): it moves beside the task that is open and holds one pose in the list, on the board and in the plan. Minimalist shows it in the task's properties.

## How to get to it (user POV)

Click Tasks (`next-nav-tasks`) in the sidebar or "Go to Tasks" via `Cmd/Ctrl+K`. Switch List / Board / Plan in the header, drag cards across Board columns, or connect Plan DAG nodes.

## How to verify

```sh
bun run --cwd apps/client test test/next-tasks-inbox-stack4.test.tsx
bun run --cwd apps/eta test test/task-graph.test.ts
```

- In Colorful, open a task on a phone and go back. The list row, board card or plan node should have its resting appearance. Desktop selection and drag targets still have their highlights.
- Create a parent task, subtask, and dependency edge; confirm `task` rows in `eta.sqlite` and SVG edge rendering in Plan view.
- Drag a card across Board columns (confirming `NextTaskRunConfirm` if prompted), reload, and verify updated `status` in `eta.sqlite`.
- Attempt a cyclic dependency and verify host `graph.ts` rejects cleanly with no corrupt edge persisted.
- Move a task to Blocked. The executor's face runs into a wall in the open detail and holds that pose in List, Board and Plan; move the task on, or archive it, and the face is at rest.
- Open a Git task from the board. In **View changes**, check the starting revision, select a file with both committed and uncommitted edits and inspect its net diff. Refresh after modifying a second file. Older tasks without a recorded start show an explicit uncommitted-only comparison. Check that untracked nested repositories have no preview button, non-UTF-8 diffs show a notice and only diffs larger than 128 KiB show a truncation warning.

## Gotchas

- Board view hides header status tabs and excludes `done` unless Show Done is enabled; Plan view always keeps `done` prerequisites visible.
- Dropping a card onto its own lane or cancelling drag must issue zero `tasks.update` calls.
- Moving a task to a workable status (`todo`/`in_progress`) may trigger run/workspace confirmation and queue a `task_run`.
- The host refuses a task it cannot read a project for, so both new task forms start in the open conversation and keep Create off, saying why, until there is a conversation or a parent task. Under a parent task the Colorful form leaves the conversation to the parent until one is picked.
- Minimalist's Board and its List by status fold independently: only Backlog and Cancelled fold on the board, and folding either never touches the other view.
- In a group only members can execute a task or be named in a comment on it, and Captain never can (`eligibleTaskExecutors`, `taskMentionMembers`). A step added in Minimalist's plan goes to the parent's executor, or the first agent the host takes.
- A task with subtasks takes its status from them: both UIs offer only Cancelled (`reachableStatuses`), and neither Send back nor Rerun.
- Entering Tasks from the sidebar, phone tab, or command palette (`go-tasks`, new task) does not open a detail. A detail opens only from a list, board, or plan row, or when search or inbox passes a task id. Closing the detail forgets that id, so the next visit stays closed.
- Task display preferences (view, grouping, Show Done, Show Archived, and the Run state / Usage / Updated fields) persist on this device in `eta.tasks.display.v1` across reloads and shared by Next and Legacy; search, status tabs, agent filter, open detail and group folds stay transient.
- At 360 points a Colorful task row shows its title on the first line, and its run, owner and time on the second.
