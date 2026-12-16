import type {
  AgentMessage,
  BoardTaskDetail,
  BoardTaskView,
  TaskActivityView,
  TaskRunView,
  TranscriptSection,
  ViewCore,
  ViewMessageRow,
} from "@eta/client-contracts";
import { host as nshHost, mount, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { NextTasksTab } from "../../src/next/pages/chat/tasks-tab";
import { NextTaskDetailPane } from "../../src/next/pages/tasks/task-detail-pane";
import { createHost, Host } from "../../src/services/host";
import {
  createProcessDetail,
  ProcessDetails,
} from "../../src/services/process-detail";
import { palette, Palette } from "../../src/shared/theme";

const base = Date.UTC(2026, 10, 21, 9, 0);
const t1 = base + 10_000;
const t2 = base + 60_000;
const t3 = base + 120_000;
const t4 = base + 180_000;
const t5 = base + 240_000;

function row(
  seq: number,
  at: number,
  message: Record<string, unknown>,
): ViewMessageRow {
  return {
    entryId: `e-${seq}`,
    seq,
    at,
    message: {
      timestamp: at,
      ...message,
    } as unknown as AgentMessage,
  };
}

const completedRuns: TaskRunView[] = [
  {
    id: "run-1",
    agentId: null,
    status: "completed",
    queueReason: null,
    machineId: "mac-1",
    sessionId: "sess-shared",
    continuesRunId: null,
    workspace: "/tmp/wt-1",
    nudged: false,
    error: null,
    createdAt: t1 - 1000,
    startedAt: t1,
    finishedAt: t2,
  },
  {
    id: "run-2",
    agentId: null,
    status: "completed",
    queueReason: null,
    machineId: "mac-1",
    sessionId: "sess-shared",
    continuesRunId: "run-1",
    workspace: "/tmp/wt-1",
    nudged: false,
    error: null,
    createdAt: t2 - 1000,
    startedAt: t2,
    finishedAt: t3,
  },
  {
    id: "run-loading",
    agentId: null,
    status: "completed",
    queueReason: null,
    machineId: "mac-1",
    sessionId: "sess-loading",
    continuesRunId: null,
    workspace: "/tmp/wt-1",
    nudged: false,
    error: null,
    createdAt: t5 - 1000,
    startedAt: t5,
    finishedAt: t5 + 5000,
  },
  {
    id: "run-failed",
    agentId: null,
    status: "failed",
    queueReason: null,
    machineId: "mac-1",
    sessionId: null,
    continuesRunId: null,
    workspace: "/tmp/wt-1",
    nudged: false,
    error: "Build command failed",
    createdAt: t5 + 5500,
    startedAt: t5 + 6000,
    finishedAt: t5 + 7000,
  },
];

const completedSummary: BoardTaskView = {
  id: "task-completed",
  number: 901,
  title: "Multi-run task",
  status: "done",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: "ada",
  conversationId: "conv-1",
  runStatus: "completed",
  runStartedAt: t2,
  comments: 0,
  createdAt: base,
  updatedAt: t5 + 7000,
} as unknown as BoardTaskView;

const completedDetail: BoardTaskDetail = {
  ...completedSummary,
  description: "Verify run slicing, loading, and failure logs.",
  projectId: "proj-1",
  runs: completedRuns,
  artifacts: [],
} as unknown as BoardTaskDetail;

const completedActivity: TaskActivityView[] = [
  {
    id: "ev-run-1",
    kind: "run_completed",
    runId: "run-1",
    actor: { kind: "agent", agentId: "ada" },
    body: null,
    data: {},
    createdAt: t2,
  },
  {
    id: "ev-run-2",
    kind: "run_completed",
    runId: "run-2",
    actor: { kind: "agent", agentId: "ada" },
    body: null,
    data: {},
    createdAt: t3,
  },
  {
    id: "ev-run-loading",
    kind: "run_completed",
    runId: "run-loading",
    actor: { kind: "agent", agentId: "ada" },
    body: null,
    data: {},
    createdAt: t5 + 5000,
  },
  {
    id: "ev-run-failed",
    kind: "run_failed",
    runId: "run-failed",
    actor: { kind: "agent", agentId: "ada" },
    body: "Build command failed",
    data: {},
    createdAt: t5 + 7000,
  },
];

const liveSummary: BoardTaskView = {
  id: "task-live",
  number: 902,
  title: "Active streaming task",
  status: "in_progress",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: "ada",
  conversationId: "conv-1",
  runStatus: "running",
  runStartedAt: t4,
  comments: 0,
  createdAt: base,
  updatedAt: t4,
} as unknown as BoardTaskView;

const liveDetail: BoardTaskDetail = {
  ...liveSummary,
  description: "Verify live streaming log.",
  projectId: "proj-1",
  runs: [
    {
      id: "run-live",
      agentId: null,
      status: "running",
      queueReason: null,
      machineId: "mac-1",
      sessionId: "sess-live",
      continuesRunId: null,
      workspace: "/tmp/wt-2",
      nudged: false,
      error: null,
      createdAt: t4 - 1000,
      startedAt: t4,
      finishedAt: null,
    },
  ],
  artifacts: [],
} as unknown as BoardTaskDetail;

const queuedSummary: BoardTaskView = {
  id: "task-queued",
  number: 903,
  title: "Queued task",
  status: "in_progress",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: "ada",
  conversationId: "conv-1",
  runStatus: "queued",
  runStartedAt: null,
  comments: 0,
  createdAt: base,
  updatedAt: t5,
} as unknown as BoardTaskView;

const queuedDetail: BoardTaskDetail = {
  ...queuedSummary,
  description: "Verify queued -> running transition.",
  projectId: "proj-1",
  runs: [
    {
      id: "run-queued",
      agentId: null,
      status: "queued",
      queueReason: "capacity",
      machineId: "mac-1",
      sessionId: null,
      continuesRunId: null,
      workspace: null,
      nudged: false,
      error: null,
      createdAt: t5,
      startedAt: null,
      finishedAt: null,
    },
  ],
  artifacts: [],
} as unknown as BoardTaskDetail;

const sharedTranscript: TranscriptSection = {
  messages: [
    row(1, t1, { role: "user", content: "Work on run 1" }),
    row(2, t1 + 1000, {
      role: "assistant",
      api: "anthropic-messages",
      timestamp: t1 + 500,
      content: [
        { type: "thinking", thinking: "Plan run 1" },
        { type: "text", text: "Checking run 1 files." },
        {
          type: "toolCall",
          id: "tool-r1",
          name: "read_file",
          arguments: { path: "src/run1.ts" },
        },
      ],
    }),
    row(3, t1 + 2500, {
      role: "toolResult",
      toolCallId: "tool-r1",
      toolName: "read_file",
      isError: false,
      content: [{ type: "text", text: "run-1-result" }],
    }),
    row(4, t1 + 4000, {
      role: "assistant",
      api: "anthropic-messages",
      timestamp: t1 + 3000,
      content: [{ type: "text", text: "Run 1 final answer" }],
    }),
    row(5, t2, { role: "user", content: "Work on run 2" }),
    row(6, t2 + 1000, {
      role: "assistant",
      api: "anthropic-messages",
      timestamp: t2 + 500,
      content: [
        { type: "thinking", thinking: "Plan run 2" },
        { type: "text", text: "Running run 2 command." },
        {
          type: "toolCall",
          id: "tool-r2",
          name: "bash",
          arguments: { command: "echo run-2" },
        },
      ],
    }),
    row(7, t2 + 2500, {
      role: "toolResult",
      toolCallId: "tool-r2",
      toolName: "bash",
      isError: false,
      content: [{ type: "text", text: "run-2-result" }],
    }),
    row(8, t2 + 4000, {
      role: "assistant",
      api: "anthropic-messages",
      timestamp: t2 + 3000,
      content: [{ type: "text", text: "Run 2 final answer" }],
    }),
  ],
};

const liveTranscript: TranscriptSection = {
  messages: [
    row(1, t4, { role: "user", content: "Investigate live issue" }),
    row(2, t4 + 1000, {
      role: "assistant",
      api: "anthropic-messages",
      timestamp: t4 + 500,
      content: [
        { type: "thinking", thinking: "Thinking live" },
        {
          type: "toolCall",
          id: "tool-live-1",
          name: "grep",
          arguments: { pattern: "nextTaskRunAt" },
        },
      ],
    }),
    row(3, t4 + 2000, {
      role: "toolResult",
      toolCallId: "tool-live-1",
      toolName: "grep",
      isError: false,
      content: [{ type: "text", text: "found match" }],
    }),
  ],
};

const liveStreamingBase = {
  role: "assistant",
  api: "anthropic-messages",
  timestamp: t4 + 3000,
  content: [{ type: "text", text: "Streaming live output" }],
} as unknown as AgentMessage;

function Fixture() {
  const host = createHost();
  const processDetail = createProcessDetail();
  const mode = signal<"pane" | "docked">("pane");
  const selectedId = signal("task-completed");
  const tasks = [completedSummary, liveSummary, queuedSummary];

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["tasks", "tasks.interrupt", "tasks.commentRoute"],
    targets: {
      ...s.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: { list: [{ id: "ada", name: "Ada" }] },
      },
      tasks: {
        version: 1,
        revisions: {},
        sections: { list: tasks },
      },
      artifacts: { version: 1, revisions: {}, sections: { list: [] } },
      conversations: {
        version: 1,
        revisions: {},
        sections: {
          list: [{ id: "conv-1", name: "Dev", projectId: "proj-1" }],
        },
      },
      "tasks.task-completed": {
        version: 1,
        revisions: {},
        sections: { task: completedDetail, activity: completedActivity },
      },
      "tasks.task-live": {
        version: 1,
        revisions: {},
        sections: { task: liveDetail, activity: [] },
      },
      "tasks.task-queued": {
        version: 1,
        revisions: {},
        sections: { task: queuedDetail, activity: [] },
      },
      "sessions.sess-shared": {
        version: 1,
        revisions: {},
        sections: {
          transcript: sharedTranscript,
          core: { running: false } as unknown as ViewCore,
          model: {
            provider: "anthropic",
            model: "claude",
            thinkingLevel: "high",
            thinkingAsked: "high",
          },
        },
      },
      "sessions.sess-live": {
        version: 1,
        revisions: {},
        sections: {
          transcript: liveTranscript,
          core: {
            running: true,
            status: "working",
            streaming: liveStreamingBase,
          } as unknown as ViewCore,
          model: {
            provider: "anthropic",
            model: "claude",
            thinkingLevel: "high",
            thinkingAsked: "high",
          },
        },
      },
    },
  }));

  host.call = (async () => ({})) as typeof host.call;

  function appendStream() {
    host.state.update((s) => {
      const target = s.targets["sessions.sess-live"]!;
      const prevCore = target.sections.core as ViewCore;
      return {
        ...s,
        targets: {
          ...s.targets,
          "sessions.sess-live": {
            ...target,
            version: target.version + 1,
            sections: {
              ...target.sections,
              core: {
                ...prevCore,
                streaming: {
                  role: "assistant",
                  api: "anthropic-messages",
                  timestamp: t4 + 3000,
                  content: [
                    { type: "text", text: "Streaming live output — step 2" },
                  ],
                } as unknown as AgentMessage,
              },
            },
          },
        },
      };
    });
  }

  function finishLoadingTranscript() {
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        "sessions.sess-loading": {
          version: 1,
          revisions: {},
          sections: {
            transcript: {
              messages: [
                row(1, t5, { role: "user", content: "Load late" }),
                row(2, t5 + 1000, {
                  role: "assistant",
                  api: "anthropic-messages",
                  timestamp: t5 + 500,
                  content: [{ type: "text", text: "Loaded late transcript" }],
                }),
              ],
            } satisfies TranscriptSection,
            core: { running: false } as unknown as ViewCore,
          },
        },
      },
    }));
  }

  function promoteQueuedRun() {
    host.state.update((s) => {
      const target = s.targets["tasks.task-queued"]!;
      const prevTask = target.sections.task as BoardTaskDetail;
      return {
        ...s,
        targets: {
          ...s.targets,
          "tasks.task-queued": {
            ...target,
            version: target.version + 1,
            sections: {
              ...target.sections,
              task: {
                ...prevTask,
                runStatus: "running",
                runStartedAt: t4,
                runs: [
                  {
                    ...prevTask.runs[0]!,
                    status: "running",
                    queueReason: null,
                    sessionId: "sess-live",
                    startedAt: t4,
                  },
                ],
              },
            },
          },
        },
      };
    });
  }

  nshHost.on("finish-loading", finishLoadingTranscript);
  nshHost.on("append-stream", appendStream);
  nshHost.on("promote-queued", promoteQueuedRun);

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <Palette.Provider value={() => palette("light")}>
          <ProcessDetails.Provider value={processDetail}>
            <View style={{ width: 640, height: 860 }}>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 6,
                  padding: 6,
                }}
              >
                <Text
                  testID="test-mode-pane"
                  role="button"
                  onPress={() => mode.set("pane")}
                >
                  Pane
                </Text>
                <Text
                  testID="test-mode-docked"
                  role="button"
                  onPress={() => mode.set("docked")}
                >
                  Docked
                </Text>
                <Text
                  testID="test-task-completed"
                  role="button"
                  onPress={() => selectedId.set("task-completed")}
                >
                  Completed
                </Text>
                <Text
                  testID="test-task-live"
                  role="button"
                  onPress={() => selectedId.set("task-live")}
                >
                  Live
                </Text>
                <Text
                  testID="test-task-queued"
                  role="button"
                  onPress={() => selectedId.set("task-queued")}
                >
                  Queued
                </Text>
                <Text
                  testID="test-append-stream"
                  role="button"
                  onPress={appendStream}
                >
                  Append Stream
                </Text>
                <Text
                  testID="test-finish-loading"
                  role="button"
                  onPress={finishLoadingTranscript}
                >
                  Finish Loading
                </Text>
                <Text
                  testID="test-promote-queued"
                  role="button"
                  onPress={promoteQueuedRun}
                >
                  Promote Queued
                </Text>
              </View>
              <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
                <If
                  when={mode() === "pane"}
                  else={
                    <NextTasksTab
                      tasks={tasks}
                      dockedTaskId={selectedId()}
                      onSelectTask={(id) => selectedId.set(id)}
                      onCreateTask={() => {}}
                    />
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
          </ProcessDetails.Provider>
        </Palette.Provider>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
