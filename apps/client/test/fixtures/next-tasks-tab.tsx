import type {
  BoardTaskDetail,
  BoardTaskView,
  TaskActivityView,
} from "@eta/client-contracts";
import { mount, signal, View } from "nsh";
import { NextTasksTab } from "../../src/next/pages/chat/tasks-tab";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;

function makeTask(
  id: string,
  number: number,
  title: string,
  status: BoardTaskView["status"],
  updatedMinutesAgo: number,
  agentId: string,
  extra?: Partial<BoardTaskView>,
): BoardTaskView {
  return {
    id,
    number,
    title,
    status,
    createdBy: { kind: "agent", agentId },
    assigneeAgentId: agentId,
    conversationId: "conv-1",
    runStatus: null,
    comments: 0,
    createdAt: minsAgo(200),
    updatedAt: minsAgo(updatedMinutesAgo),
    ...extra,
  } as unknown as BoardTaskView;
}

const tasks: BoardTaskView[] = [
  makeTask("task-1", 10, "Parent epic", "in_progress", 185, "ada", {
    subtasks: { total: 2, done: 1 },
  }),
  makeTask("task-1a", 11, "Subtask in review", "in_review", 2, "bo", {
    parentId: "task-1",
  }),
  makeTask("task-1b", 12, "Subtask done", "done", 60, "ada", {
    parentId: "task-1",
  }),
  makeTask("task-2", 15, "Review auth flow", "in_review", 12, "bo"),
  makeTask("task-3", 18, "Wire login button", "todo", 1, "ada"),
  makeTask("task-4", 9, "Completed setup", "done", 30, "bo"),
  makeTask("task-5", 8, "Cancelled spike", "cancelled", 40, "ada"),
];

const task2Detail = {
  ...tasks[3],
  description: "Verify auth token refresh and error handling.",
  projectId: "proj-1",
  runs: [],
  artifacts: [],
} as unknown as BoardTaskDetail;

const task2Activity: TaskActivityView[] = [
  {
    id: "ev-1",
    kind: "comment",
    runId: null,
    actor: { kind: "agent", agentId: "bo" },
    body: "Ready for review.",
    data: {},
    createdAt: minsAgo(12),
  },
];

function Fixture() {
  const host = createHost();
  const dockedTaskId = signal("");

  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            { id: "ada", name: "Ada" },
            { id: "bo", name: "Bo" },
          ],
        },
      },
      tasks: { version: 1, revisions: {}, sections: { list: tasks } },
      "tasks.task-2": {
        version: 1,
        revisions: {},
        sections: { task: task2Detail, activity: task2Activity },
      },
    },
  }));

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ width: 292, padding: 12 }}>
          <NextTasksTab
            tasks={tasks}
            dockedTaskId={dockedTaskId()}
            onSelectTask={(id) => dockedTaskId.set(id)}
            onCreateTask={() => {}}
          />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
