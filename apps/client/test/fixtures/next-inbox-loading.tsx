import type {
  AgentView,
  ArtifactView,
  BoardTaskDetail,
  BoardTaskView,
  ConversationSummary,
  InteractionView,
  MessageView,
  ProjectView,
  RoutineSummary,
  RunView,
  TaskActivityView,
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { NextInboxPage } from "../../src/next/pages/inbox/inbox-page";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;

const list = <T,>(items: T[]) => ({
  sections: { list: items },
  revisions: {},
  version: 0,
});

const convEta: ConversationSummary = {
  id: "conv-eta",
  projectId: "proj-1",
  kind: "group",
  name: "eta",
  archived: false,
  stewardId: "neon",
  participants: [
    {
      agentId: "neon",
      sessionId: "sess-neon",
      lastSeq: 2,
      status: "waiting_for_input",
    },
    {
      agentId: "hydrogen",
      sessionId: "sess-hydrogen",
      lastSeq: 2,
      status: "idle",
    },
  ],
  lastSeq: 2,
  readSeq: 2,
  unread: 0,
  preview: "Waiting on review",
  lastMessageAt: minsAgo(2),
  createdAt: minsAgo(40),
  updatedAt: minsAgo(2),
};

const agents: AgentView[] = [
  {
    id: "neon",
    name: "Neon",
    model: "gemini-4-neon",
    runtime: "eta",
    status: "waiting_for_input",
    avatar: null,
    createdAt: minsAgo(40),
    updatedAt: minsAgo(2),
  } as unknown as AgentView,
  {
    id: "hydrogen",
    name: "Hydrogen",
    model: "claude-sonnet-4",
    runtime: "eta",
    status: "idle",
    avatar: null,
    createdAt: minsAgo(40),
    updatedAt: minsAgo(2),
  } as unknown as AgentView,
];

const projects: ProjectView[] = [
  {
    id: "proj-1",
    name: "eta",
    path: "~/Developer/eta",
    machineId: "m-1",
    createdAt: minsAgo(40),
    updatedAt: minsAgo(2),
  } as ProjectView,
];

const taskInReview: BoardTaskView = {
  id: "task-810",
  number: 810,
  title: "Upgrade nsh-file-dialogs to 0.9.0",
  status: "in_review",
  createdBy: { kind: "agent", agentId: "hydrogen" },
  assigneeAgentId: "hydrogen",
  conversationId: "conv-eta",
  runStatus: "completed",
  comments: 1,
  createdAt: minsAgo(20),
  updatedAt: minsAgo(2),
};

const taskBlocked: BoardTaskView = {
  id: "task-814",
  number: 814,
  title: "Windows signing verification failed",
  status: "blocked",
  createdBy: { kind: "agent", agentId: "neon" },
  assigneeAgentId: "neon",
  conversationId: "conv-eta",
  runStatus: "failed",
  comments: 1,
  createdAt: minsAgo(30),
  updatedAt: minsAgo(8),
};

const detail810: BoardTaskDetail = {
  ...taskInReview,
  description: "Upgraded nsh-file-dialogs to 0.9.0 and verified dialogs.",
  projectId: "proj-1",
  originConversationId: "conv-eta",
  children: [],
  artifacts: [
    {
      artifactId: "art-1",
      title: "upgrade-report.md",
      version: 1,
    },
  ],
  runs: [],
} as unknown as BoardTaskDetail;

const activity810: TaskActivityView[] = [
  {
    id: "ev-810-1",
    kind: "comment",
    runId: null,
    actor: { kind: "agent", agentId: "hydrogen" },
    body: "Upgraded `nsh-file-dialogs` to 0.9.0 in https://github.com/0xfe-project/eta/pull/1398.",
    data: {},
    createdAt: minsAgo(2),
  },
];

const detail814: BoardTaskDetail = {
  ...taskBlocked,
  description: "Signing certificate check failed on Windows runner.",
  projectId: "proj-1",
  originConversationId: "conv-eta",
  children: [],
  artifacts: [],
  runs: [
    {
      id: "run-814-1",
      agentId: "neon",
      status: "failed",
      queueReason: null,
      machineId: "m-1",
      sessionId: "sess-neon",
      continuesRunId: null,
      workspace: "/tmp/worktree-814",
      nudged: false,
      error: "Authenticode timestamp server returned 503",
      createdAt: minsAgo(10),
      startedAt: minsAgo(10),
      finishedAt: minsAgo(8),
    },
  ],
} as unknown as BoardTaskDetail;

const activity814: TaskActivityView[] = [];

const pendingQuestions: InteractionView[] = [
  {
    id: "q-1",
    sessionId: "sess-neon",
    questionId: "tool-1",
    agentId: "neon",
    conversationId: "conv-eta",
    replyId: "msg-2",
    prompt: "Split PR #1329 into a minimal PR?",
    context: "PR #1329 touches 108 files across runner and TUI.",
    options: ["Ask author to split", "Review as-is"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: minsAgo(5),
    updatedAt: minsAgo(5),
  },
];

const routines: RoutineSummary[] = [
  {
    id: "r-1",
    name: "Nightly Dependency Audit",
    schedule: null,
    timezone: "UTC",
    enabled: true,
    nextRunAt: null,
    revising: false,
    unseenReports: 0,
    unseenFailures: 1,
    createdAt: minsAgo(15),
    updatedAt: minsAgo(15),
    runs: [
      {
        id: "rrun-1",
        routineId: "r-1",
        sessionId: null,
        startedBy: "schedule",
        status: "failed",
        startedAt: minsAgo(15),
        finishedAt: minsAgo(14),
        title: "2 outdated lockfile entries",
      },
    ],
  },
];

const routineRuns: RunView[] = [
  {
    id: "rrun-1",
    routineId: "r-1",
    sessionId: null,
    startedBy: "schedule",
    status: "failed",
    startedAt: minsAgo(15),
    finishedAt: minsAgo(14),
    title: "2 outdated lockfile entries",
    report: "Found outdated lockfile entries in `bun.lock`.",
    error: "audit exited with code 1",
    gateReason: null,
    steps: [],
    seenAt: null,
    feedback: [],
  },
];

const convMessages: MessageView[] = [
  {
    id: "msg-1",
    conversationId: "conv-eta",
    seq: 1,
    kind: "message",
    author: "user",
    agentId: null,
    text: "Should we split PR #1329?",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: minsAgo(6),
    updatedAt: minsAgo(6),
  },
  {
    id: "msg-2",
    conversationId: "conv-eta",
    seq: 2,
    kind: "message",
    author: "agent",
    agentId: "neon",
    text: "Before reviewing, please choose how to handle #1329.",
    thinking: "",
    status: "waiting_for_input",
    revision: 1,
    mentions: [],
    rootMessageId: "msg-1",
    replyToId: "msg-1",
    data: {},
    createdAt: minsAgo(5),
    updatedAt: minsAgo(5),
  },
];

const artifacts: ArtifactView[] = [
  {
    id: "art-1",
    title: "upgrade-report.md",
    publisherAgentId: "hydrogen",
    taskId: "task-810",
    conversationId: "conv-eta",
    versions: [
      {
        number: 1,
        kind: "site",
        viewer: "iframe",
        files: 1,
        bytes: 128,
        size: 128,
        createdAt: minsAgo(2),
        archiveUrl: "/artifacts/art-1/1/archive.zip",
        shareUrl: null,
        sharedAt: null,
      },
    ],
    createdAt: minsAgo(2),
    updatedAt: minsAgo(2),
  },
];

function Fixture() {
  const wakeCalls = signal(0);
  const retryCalls = signal(0);

  const host = createHost();
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    targets: {
      agents: list(agents),
      projects: list(projects),
      conversations: list([convEta]),
      artifacts: list(artifacts),
      captain: {
        version: 1,
        revisions: {},
        sections: { operations: [] },
      },
      inbox: list(pendingQuestions),
      tasks: list([taskInReview, taskBlocked]),
      routines: list(routines),
    },
  }));

  host.retry = () => {
    retryCalls.update((n) => n + 1);
    host.disconnected.set(false);
    host.state.update((prev) => ({
      ...prev,
      status: "open",
      missing: {},
    }));
  };

  host.wake = () => {
    wakeCalls.update((n) => n + 1);
    host.disconnected.set(false);
    host.state.update((prev) => ({
      ...prev,
      status: "open",
    }));
  };

  const setMissing = (target: string) => {
    host.disconnected.set(false);
    host.state.update((prev) => ({
      ...prev,
      status: "open",
      missing: { ...prev.missing, [target]: true },
    }));
  };

  const setOffline = (target: string) => {
    host.disconnected.set(true);
    host.state.update((prev) => {
      const { [target]: _drop, ...restMissing } = prev.missing;
      return {
        ...prev,
        status: "reconnecting",
        missing: restMissing,
      };
    });
  };

  const setReady = (target: string, sections: Record<string, unknown>) => {
    host.disconnected.set(false);
    host.state.update((prev) => {
      const { [target]: _drop, ...restMissing } = prev.missing;
      return {
        ...prev,
        status: "open",
        missing: restMissing,
        targets: {
          ...prev.targets,
          [target]: { version: 1, revisions: {}, sections },
        },
      };
    });
  };

  const resetTarget = (target: string) => {
    host.disconnected.set(false);
    host.state.update((prev) => {
      const nextTargets = { ...prev.targets };
      delete nextTargets[target];
      const { [target]: _drop, ...restMissing } = prev.missing;
      return {
        ...prev,
        status: "open",
        targets: nextTargets,
        missing: restMissing,
      };
    });
  };

  const setPagePending = () => {
    host.disconnected.set(false);
    host.state.update((prev) => {
      const nextTargets = { ...prev.targets };
      delete nextTargets.inbox;
      delete nextTargets.tasks;
      delete nextTargets.routines;
      return {
        ...prev,
        status: "open",
        missing: {},
        targets: nextTargets,
      };
    });
  };

  const setPageEmpty = () => {
    setReady("inbox", { list: [] });
    setReady("tasks", { list: [] });
    setReady("routines", { list: [] });
  };

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <Palette.Provider value={() => palette("light")}>
          <View style={{ flex: 1, minHeight: 0 }}>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 8,
                padding: 8,
              }}
            >
              <Text
                testID="test-task810-missing"
                role="button"
                onPress={() => setMissing("tasks.task-810")}
              >
                Task810 Missing
              </Text>
              <Text
                testID="test-task810-offline"
                role="button"
                onPress={() => setOffline("tasks.task-810")}
              >
                Task810 Offline
              </Text>
              <Text
                testID="test-task810-ready"
                role="button"
                onPress={() =>
                  setReady("tasks.task-810", {
                    task: detail810,
                    activity: activity810,
                  })
                }
              >
                Task810 Ready
              </Text>
              <Text
                testID="test-task810-reset"
                role="button"
                onPress={() => resetTarget("tasks.task-810")}
              >
                Task810 Reset
              </Text>

              <Text
                testID="test-task814-missing"
                role="button"
                onPress={() => setMissing("tasks.task-814")}
              >
                Task814 Missing
              </Text>
              <Text
                testID="test-task814-ready"
                role="button"
                onPress={() =>
                  setReady("tasks.task-814", {
                    task: detail814,
                    activity: activity814,
                  })
                }
              >
                Task814 Ready
              </Text>
              <Text
                testID="test-task814-reset"
                role="button"
                onPress={() => resetTarget("tasks.task-814")}
              >
                Task814 Reset
              </Text>

              <Text
                testID="test-routine-missing"
                role="button"
                onPress={() => setMissing("routines.r-1")}
              >
                Routine Missing
              </Text>
              <Text
                testID="test-routine-ready"
                role="button"
                onPress={() => setReady("routines.r-1", { runs: routineRuns })}
              >
                Routine Ready
              </Text>
              <Text
                testID="test-routine-reset"
                role="button"
                onPress={() => resetTarget("routines.r-1")}
              >
                Routine Reset
              </Text>

              <Text
                testID="test-conv-missing"
                role="button"
                onPress={() => setMissing("conversations.conv-eta")}
              >
                Conv Missing
              </Text>
              <Text
                testID="test-conv-ready"
                role="button"
                onPress={() =>
                  setReady("conversations.conv-eta", {
                    info: convEta,
                    timeline: { messages: convMessages, held: [] },
                    members: convEta.participants,
                  })
                }
              >
                Conv Ready
              </Text>
              <Text
                testID="test-conv-reset"
                role="button"
                onPress={() => resetTarget("conversations.conv-eta")}
              >
                Conv Reset
              </Text>

              <Text
                testID="test-page-pending"
                role="button"
                onPress={setPagePending}
              >
                Page Pending
              </Text>
              <Text
                testID="test-page-ready-empty"
                role="button"
                onPress={setPageEmpty}
              >
                Page Empty
              </Text>
              <Text>{`wakes:${wakeCalls()} retries:${retryCalls()}`}</Text>
            </View>

            <View style={{ flex: 1, minHeight: 0 }}>
              <NextInboxPage
                onOpenTaskInChat={() => {}}
                onOpenConversation={() => {}}
                onOpenTaskPage={() => {}}
                onOpenRoutines={() => {}}
              />
            </View>
          </View>
        </Palette.Provider>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
