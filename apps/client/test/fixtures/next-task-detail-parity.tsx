import type {
  ArtifactView,
  BoardTaskDetail,
  BoardTaskView,
  InteractionView,
  TaskActivityView,
  TaskStepView,
  TranscriptSection,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, Text, View } from "nsh";
import { NextTasksTab } from "../../src/next/pages/chat/tasks-tab";
import { NextTaskDetailPane } from "../../src/next/pages/tasks/task-detail-pane";
import { createHost, Host } from "../../src/services/host";
import { nextElevation, palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;

const tasks: BoardTaskView[] = [
  {
    id: "task-1",
    number: 101,
    title: "Parity task",
    status: "in_progress",
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "ada",
    conversationId: "conv-1",
    runStatus: "running",
    runStartedAt: minsAgo(2),
    comments: 2,
    createdAt: minsAgo(20),
    updatedAt: minsAgo(1),
  } as unknown as BoardTaskView,
  {
    id: "task-2",
    number: 102,
    title: "Prerequisite task",
    status: "done",
    createdBy: { kind: "agent", agentId: "bo" },
    assigneeAgentId: "bo",
    conversationId: "conv-1",
    runStatus: null,
    comments: 0,
    createdAt: minsAgo(30),
    updatedAt: minsAgo(10),
  } as unknown as BoardTaskView,
];

const detail1: BoardTaskDetail = {
  ...tasks[0]!,
  description: "Full parity check.",
  workspace: {
    mode: "worktree",
    adapter: "test-review",
    canViewChanges: true,
    path: "/work/review",
  },
  projectId: "proj-1",
  runs: [
    {
      id: "run-1",
      agentId: null,
      sessionId: "sess-1",
      status: "running",
      startedAt: minsAgo(2),
      finishedAt: null,
      error: null,
    } as unknown as BoardTaskDetail["runs"][number],
  ],
  artifacts: [],
  pending: {
    runId: "run-1",
    background: 1,
    tasks: [
      {
        id: "bg-1",
        name: "bun test --watch",
        startedAt: minsAgo(1),
        status: "running",
        detail: "12 passed",
      },
    ],
  },
} as unknown as BoardTaskDetail;

const detail2: BoardTaskDetail = {
  ...tasks[1]!,
  description: "Second task.",
  workspace: { mode: "local", path: null, canViewChanges: true },
  projectId: "proj-1",
  runs: [],
  artifacts: [],
} as unknown as BoardTaskDetail;

const activity1: TaskActivityView[] = [
  {
    id: "ev-status",
    kind: "status",
    runId: null,
    actor: { kind: "user", agentId: null },
    body: null,
    data: { from: "todo", to: "in_progress" },
    createdAt: minsAgo(15),
  },
  {
    id: "ev-title",
    kind: "title",
    runId: null,
    actor: { kind: "user", agentId: null },
    body: null,
    data: { to: "Parity task" },
    createdAt: minsAgo(14),
  },
  {
    id: "ev-dep",
    kind: "dependency",
    runId: null,
    actor: { kind: "user", agentId: null },
    body: null,
    data: {
      action: "added",
      taskId: "task-2",
      number: 102,
      title: "Prerequisite task",
    },
    createdAt: minsAgo(13),
  },
  {
    id: "ev-art-live",
    kind: "artifact",
    runId: "run-1",
    actor: { kind: "agent", agentId: "ada" },
    body: null,
    data: { artifactId: "art-1", title: "spec.md", version: 1 },
    createdAt: minsAgo(12),
  },
  {
    id: "ev-art-deleted",
    kind: "artifact",
    runId: "run-1",
    actor: { kind: "agent", agentId: "ada" },
    body: null,
    data: { artifactId: "art-gone", title: "old.md", version: 1 },
    createdAt: minsAgo(11),
  },
  {
    id: "ev-fail",
    kind: "run_failed",
    runId: null,
    actor: { kind: "agent", agentId: "ada" },
    body: "Transient timeout",
    data: {},
    createdAt: minsAgo(10),
  },
  {
    id: "ev-comment-1",
    kind: "comment",
    runId: null,
    actor: { kind: "agent", agentId: "ada" },
    body: "Working on it",
    data: {
      attachments: [
        {
          id: "att-1",
          name: "log.txt",
          mimeType: "text/plain",
          size: 128,
        },
      ],
    },
    createdAt: minsAgo(5),
  },
  {
    id: "ev-comment-quiet",
    kind: "comment",
    runId: null,
    actor: { kind: "user", agentId: null },
    body: "Quiet note",
    data: { wake: false },
    createdAt: minsAgo(3),
  },
];

const steps1: TaskStepView[] = [
  { id: "st-1", content: "Inspect codebase", status: "completed" },
  { id: "st-2", content: "Write shared helpers", status: "in_progress" },
];

const transcript1: TranscriptSection = {
  messages: [
    {
      entryId: "m-1",
      seq: 1,
      at: minsAgo(2),
      message: {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "Checking test suite" },
          {
            type: "toolCall",
            id: "tool-1",
            name: "Bash",
            arguments: { command: "bun test" },
          },
        ],
      },
    },
    {
      entryId: "m-2",
      seq: 2,
      at: minsAgo(2),
      message: {
        role: "toolResult",
        toolCallId: "tool-1",
        toolName: "Bash",
        isError: false,
        content: [{ type: "text", text: "All green" }],
      },
    },
  ],
} as unknown as TranscriptSection;

const question1: InteractionView = {
  id: "q-1",
  kind: "question",
  sessionId: "sess-1",
  replyId: null,
  agentId: "ada",
  conversationId: "conv-1",
  prompt: "Should we enable strict mode?",
  options: ["Yes", "No"],
  multi: false,
  status: "pending",
  createdAt: minsAgo(1),
} as unknown as InteractionView;

const artifacts: ArtifactView[] = [
  {
    id: "art-1",
    title: "spec.md",
    kind: "markdown",
    versions: [{ number: 1, content: "# Spec", createdAt: minsAgo(12) }],
  } as unknown as ArtifactView,
];

function Fixture() {
  const host = createHost();
  const mode = signal<"pane" | "docked">("pane");
  const selectedId = signal("task-1");
  const calls = signal<string[]>([]);
  const failNextComment = signal(false);
  let indexReads = 0;

  const origCall = host.call.bind(host);
  host.call = (async (target: string, action: string, args: unknown) => {
    calls.update((prev) => [...prev, `${target}.${action}`]);
    if (target === "tasks" && action === "changes") {
      const { taskId, path } = args as { taskId: string; path?: string };
      // Simulate the parent advancing to the next task during a refresh.
      if (taskId === "task-1" && path === "index.ts" && ++indexReads === 2)
        selectedId.set("task-2");
      if (taskId === "task-2" && path)
        calls.update((prev) => [...prev, "stale-path"]);
      return {
        scope: taskId === "task-1" ? "task" : "workspace",
        base: "123456789abcde",
        files:
          taskId === "task-1"
            ? [
                { path: "index.ts", status: "M" },
                { path: "legacy.txt", status: "M" },
                { path: "nested/", status: "?" },
              ]
            : [],
        truncated: false,
        ...(path && taskId === "task-1"
          ? {
              patch: {
                path,
                text:
                  path === "legacy.txt"
                    ? null
                    : "diff --git a/index.ts b/index.ts\n--- a/index.ts\n+++ b/index.ts\n@@ -1 +1 @@\n-old\n+new\n",
                truncated: false,
              },
            }
          : {}),
      };
    }
    if (target === "tasks" && action === "commentRoute") {
      const a = args as { mentions?: string[]; wake?: boolean };
      if (a.wake === false) {
        return {
          route: { reason: "quiet", quiet: "wake_off", recipients: [] },
        };
      }
      if (a.mentions?.length) {
        return {
          route: {
            reason: "mention",
            recipients: a.mentions.map((id) => ({
              agentId: id,
              kind: "mention",
            })),
          },
        };
      }
      return {
        route: {
          reason: "executor",
          recipients: [{ agentId: "ada", kind: "executor" }],
        },
      };
    }
    if (target === "tasks" && action === "comment") {
      if (failNextComment()) {
        failNextComment.set(false);
        throw new Error("network error");
      }
      return { ok: true };
    }
    if (target === "sessions" && action === "stopTask") {
      return { stopped: true };
    }
    if (target === "inbox" && action === "answer") {
      return { ok: true };
    }
    return origCall(target as never, action as never, args as never);
  }) as typeof host.call;

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: [
      "tasks",
      "tasks.attach",
      "tasks.changes",
      "tasks.commentRoute",
      "tasks.interrupt",
      "inbox",
    ],
    targets: {
      ...s.targets,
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
      artifacts: { version: 1, revisions: {}, sections: { list: artifacts } },
      inbox: { version: 1, revisions: {}, sections: { list: [question1] } },
      conversations: {
        version: 1,
        revisions: {},
        sections: {
          list: [{ id: "conv-1", name: "Dev", projectId: "proj-1" }],
        },
      },
      "tasks.task-1": {
        version: 1,
        revisions: {},
        sections: { task: detail1, activity: activity1, steps: steps1 },
      },
      "tasks.task-2": {
        version: 1,
        revisions: {},
        sections: { task: detail2, activity: [] },
      },
      "sessions.sess-1": {
        version: 1,
        revisions: {},
        sections: {
          transcript: transcript1,
          core: { running: true },
          background: detail1.pending!.tasks,
        },
      },
    },
  }));

  const c = () => palette(colorScheme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ width: 480, height: 1400 }}>
          <View style={{ flexDirection: "row", gap: 4 }}>
            <View
              testID="test-fail-next"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => failNextComment.set(true)}
            />
            <View
              testID="test-select-task-2"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => selectedId.set("task-2")}
            />
            <View
              testID="test-select-task-1"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => selectedId.set("task-1")}
            />
            <View
              testID="test-without-review-flag"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() =>
                host.state.update((s) => ({
                  ...s,
                  targets: {
                    ...s.targets,
                    "tasks.task-2": {
                      version: 2,
                      revisions: {},
                      sections: {
                        task: {
                          ...detail2,
                          workspace: { mode: "local", path: null },
                        },
                        activity: [],
                      },
                    },
                  },
                }))
              }
            />
            <View
              testID="test-without-review-rpc"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() =>
                host.state.update((s) => ({
                  ...s,
                  ops: s.ops.filter((op) => op !== "tasks.changes"),
                }))
              }
            />
            <View
              testID="test-mode-docked"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => mode.set("docked")}
            />
            <Text>{`calls:${calls().join(",")}`}</Text>
          </View>
          <View style={{ flex: 1, flexDirection: "row" }}>
            <If
              when={mode() === "pane"}
              else={
                <View
                  testID="test-docked-rail"
                  style={{
                    flex: 1,
                    backgroundColor: nextElevation(c()).recessed,
                  }}
                >
                  <NextTasksTab
                    tasks={tasks}
                    dockedTaskId={selectedId()}
                    onSelectTask={(id) => selectedId.set(id)}
                    onCreateTask={() => {}}
                  />
                </View>
              }
            >
              <NextTaskDetailPane
                taskId={selectedId()}
                isBoard={false}
                onClose={() => {}}
                onOpenInChat={() => {}}
                onOpenModal={() => {}}
                onSelectTask={(id) => selectedId.set(id)}
              />
            </If>
          </View>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
