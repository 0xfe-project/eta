import type {
  ArtifactView,
  BoardTaskDetail,
  BoardTaskView,
  TaskActivityView,
  TaskRunView,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, Text, View } from "nsh";
import { NextTasksTab } from "../../src/next/pages/chat/tasks-tab";
import { NextTaskDetailPane } from "../../src/next/pages/tasks/task-detail-pane";
import { createHost, Host } from "../../src/services/host";
import { nextElevation, palette, Palette } from "../../src/shared/theme";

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

function makeRun(
  id: string,
  status: TaskRunView["status"],
  startedMinutesAgo: number | null,
  finishedMinutesAgo: number | null,
  extra?: Partial<TaskRunView>,
): TaskRunView {
  return {
    id,
    agentId: null,
    status,
    queueReason: null,
    machineId: "mac-1",
    sessionId: `sess-${id}`,
    continuesRunId: null,
    workspace: null,
    nudged: false,
    error: null,
    createdAt: minsAgo((startedMinutesAgo ?? 5) + 1),
    startedAt: startedMinutesAgo === null ? null : minsAgo(startedMinutesAgo),
    finishedAt:
      finishedMinutesAgo === null ? null : minsAgo(finishedMinutesAgo),
    ...extra,
  };
}

const task2Detail = {
  ...tasks[3],
  description: "Verify auth token refresh and error handling.",
  projectId: "proj-1",
  runs: [makeRun("run-2-done", "completed", 15, 12)],
  artifacts: [],
} as unknown as BoardTaskDetail;

function makeDetail(
  id: string,
  number: number,
  title: string,
  status: BoardTaskView["status"],
  extra?: Partial<BoardTaskDetail>,
): BoardTaskDetail {
  return {
    id,
    number,
    title,
    status,
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "ada",
    conversationId: "conv-1",
    runStatus: null,
    comments: 0,
    createdAt: minsAgo(30),
    updatedAt: minsAgo(1),
    description: `${title} description.`,
    projectId: "proj-1",
    runs: [],
    artifacts: [],
    ...extra,
  } as unknown as BoardTaskDetail;
}

const extraDetails: Record<string, BoardTaskDetail> = {
  "task-active-run": makeDetail(
    "task-active-run",
    201,
    "Active running task",
    "in_progress",
    {
      runStatus: "running",
      runStartedAt: minsAgo(2),
      runs: [makeRun("run-live", "running", 2, null)],
    },
  ),
  "task-in-review-delivered": makeDetail(
    "task-in-review-delivered",
    202,
    "Delivered review task",
    "in_review",
    {
      runStatus: "completed",
      runs: [makeRun("run-delivered", "completed", 5, 1)],
    },
  ),
  "task-in-review-mention": makeDetail(
    "task-in-review-mention",
    203,
    "Review with active mention",
    "in_review",
    {
      runStatus: "completed",
      runs: [
        makeRun("run-delivered-m", "completed", 5, 2),
        makeRun("run-mention", "running", 1, null, { agentId: "bo" }),
      ],
    },
  ),
  "task-done-finished": makeDetail(
    "task-done-finished",
    204,
    "Done finished task",
    "done",
    {
      runStatus: "completed",
      runs: [makeRun("run-done", "completed", 10, 6)],
    },
  ),
  "task-cancelled-finished": makeDetail(
    "task-cancelled-finished",
    205,
    "Cancelled finished task",
    "cancelled",
    {
      runStatus: "interrupted",
      runs: [makeRun("run-int", "interrupted", 10, 7)],
    },
  ),
  "task-wait-active": makeDetail(
    "task-wait-active",
    206,
    "External wait active task",
    "in_progress",
    {
      watchDetail: {
        id: "w-active",
        status: "active",
        summary: "Waiting for CI checks",
        currentState: "polling",
        phaseLabel: "Watching PR",
        nextCheckAt: now + 120_000,
        expiresAt: now + 600_000,
        consecutiveFailures: 0,
        lastError: "Transient timeout on previous check",
        lastProbeSummary: "PR #1694 (open) · 2 pass, 1 pending",
        history: [],
        lastEffects: [],
        link: {
          label: "PR #1694 CI",
          url: "https://github.com/0xfe-project/eta/pull/1694/checks",
        },
      } as unknown as BoardTaskDetail["watchDetail"],
    },
  ),
  "task-wait-settled": makeDetail(
    "task-wait-settled",
    207,
    "Settled watch task",
    "in_review",
    {
      runStatus: "completed",
      runs: [makeRun("run-woken", "completed", 5, 1)],
      watchDetail: {
        id: "w-woken",
        status: "woken",
        summary: "Old CI wait",
        currentState: "done",
        phaseLabel: "Done",
        nextCheckAt: now - 60_000,
        expiresAt: now + 600_000,
      } as unknown as BoardTaskDetail["watchDetail"],
    },
  ),
  "task-wait-cancelled": makeDetail(
    "task-wait-cancelled",
    208,
    "Cancelled watch task",
    "in_progress",
    {
      watchDetail: {
        id: "w-cancelled",
        status: "cancelled",
        summary: "Cancelled wait",
        currentState: "cancelled",
        phaseLabel: "Cancelled",
        nextCheckAt: now - 60_000,
        expiresAt: now - 10_000,
      } as unknown as BoardTaskDetail["watchDetail"],
    },
  ),
  "task-blocked": makeDetail("task-blocked", 209, "Blocked task", "blocked", {
    runStatus: "failed",
    runs: [
      makeRun("run-err", "failed", 4, 3, {
        error: "Missing API credentials",
      }),
    ],
  }),
  "task-archived": makeDetail("task-archived", 210, "Archived task", "done", {
    archivedAt: minsAgo(10),
  }),
  "task-hover-rich": makeDetail(
    "task-hover-rich",
    211,
    "Hover parity check task",
    "in_progress",
    {
      ancestors: [
        {
          taskId: "task-1",
          number: 10,
          title: "Parent epic",
          status: "in_progress",
        },
      ],
      children: [
        {
          taskId: "task-1a",
          number: 11,
          title: "Subtask in review",
          status: "in_review",
        },
      ],
      dependsOn: [
        {
          taskId: "task-3",
          number: 18,
          title: "Wire login button",
          status: "todo",
          requireDone: true,
          state: "waiting",
        },
      ],
    },
  ),
};

const switchableIds = Object.keys(extraDetails);

const hoverArtifact = {
  id: "art-task-1",
  title: "Hover verification report",
  publisherAgentId: "ada",
  taskId: "task-hover-rich",
  conversationId: "conv-1",
  versions: [
    {
      number: 2,
      kind: "html",
      viewer: "iframe",
      files: 1,
      bytes: 4200,
      size: 4200,
      createdAt: minsAgo(2),
      archiveUrl: "/artifacts/art-task-1/2.zip",
      shareUrl: null,
      sharedAt: null,
    },
  ],
  createdAt: minsAgo(5),
  updatedAt: minsAgo(2),
} as ArtifactView;

const taskHoverRichActivity: TaskActivityView[] = [
  {
    id: "ev-art-1",
    kind: "artifact",
    runId: null,
    actor: { kind: "agent", agentId: "ada" },
    body: "",
    data: {
      artifactId: "art-task-1",
      title: "Hover verification report",
      version: 2,
    },
    createdAt: minsAgo(2),
  },
];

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
  const viewMode = signal<"docked" | "pane">("docked");
  const calls = signal<string[]>([]);

  host.call = (async (plugin: string, op: string, args: unknown) => {
    calls.update((prev) => [
      ...prev,
      `${plugin}.${op}:${JSON.stringify(args)}`,
    ]);
    return { ok: true };
  }) as typeof host.call;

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
      artifacts: {
        version: 1,
        revisions: {},
        sections: { list: [hoverArtifact] },
      },
      "tasks.task-2": {
        version: 1,
        revisions: {},
        sections: { task: task2Detail, activity: task2Activity },
      },
      ...Object.fromEntries(
        Object.entries(extraDetails).map(([id, detail]) => [
          `tasks.${id}`,
          {
            version: 1,
            revisions: {},
            sections: {
              task: detail,
              activity: id === "task-hover-rich" ? taskHoverRichActivity : [],
            },
          },
        ]),
      ),
    },
  }));

  const c = () => palette(colorScheme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View
          style={{
            width: viewMode() === "pane" ? 480 : 292,
            height: 780,
            padding: 12,
            backgroundColor: nextElevation(c()).recessed,
          }}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 2 }}>
            <View
              testID="test-mode-docked"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => viewMode.set("docked")}
            />
            <View
              testID="test-mode-pane"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => viewMode.set("pane")}
            />
            <Each of={switchableIds}>
              {(id) => (
                <View
                  testID={`test-open-${id()}`}
                  role="button"
                  style={{ width: 8, height: 8 }}
                  onPress={() => dockedTaskId.set(id())}
                />
              )}
            </Each>
            <If when={calls().length > 0}>
              <Text testID="test-calls">{`calls:${calls().join("|")}`}</Text>
            </If>
          </View>
          <If
            when={viewMode() === "docked"}
            else={
              <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
                <NextTaskDetailPane
                  taskId={dockedTaskId() || "task-in-review-delivered"}
                  isBoard={false}
                  onClose={() => {}}
                  onOpenInChat={() => {}}
                  onOpenModal={() => {}}
                  onSelectTask={(id) => dockedTaskId.set(id)}
                />
              </View>
            }
          >
            <NextTasksTab
              tasks={tasks}
              dockedTaskId={dockedTaskId()}
              onSelectTask={(id) => dockedTaskId.set(id)}
              onCreateTask={() => {}}
            />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
