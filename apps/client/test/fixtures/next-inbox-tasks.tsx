import type {
  AgentView,
  BoardTaskDetail,
  BoardTaskView,
  CaptainOperationView,
  ConversationSummary,
  InteractionView,
  ProjectView,
  RoutineSummary,
  TaskActivityView,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { mount, signal } from "nsh";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const fiveMinsAgo = now - 5 * 60_000;
const twentyMinsAgo = now - 20 * 60_000;

function Fixture() {
  const host = createHost();
  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("next");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const conv: ConversationSummary = {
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
        status: "working",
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
    preview: "Phase 2A ready",
    lastMessageAt: fiveMinsAgo,
    createdAt: twentyMinsAgo,
    updatedAt: fiveMinsAgo,
  };

  const agents: AgentView[] = [
    {
      id: "neon",
      name: "Neon",
      model: "gemini-4-neon",
      runtime: "eta",
      status: "working",
      avatar: null,
      createdAt: twentyMinsAgo,
      updatedAt: fiveMinsAgo,
    } as unknown as AgentView,
    {
      id: "hydrogen",
      name: "Hydrogen",
      model: "claude-sonnet-4",
      runtime: "eta",
      status: "idle",
      avatar: null,
      createdAt: twentyMinsAgo,
      updatedAt: fiveMinsAgo,
    } as unknown as AgentView,
  ];

  const projects: ProjectView[] = [
    {
      id: "proj-1",
      name: "eta",
      path: "~/Developer/eta",
      machineId: "m-1",
      createdAt: twentyMinsAgo,
      updatedAt: fiveMinsAgo,
    } as ProjectView,
  ];

  const taskInProgress: BoardTaskView = {
    id: "task-811",
    number: 811,
    title: "Rebase and merge #1322",
    status: "in_progress",
    createdBy: { kind: "agent", agentId: "hydrogen" },
    assigneeAgentId: "hydrogen",
    conversationId: "conv-eta",
    runStatus: "running",
    runStartedAt: fiveMinsAgo,
    comments: 2,
    usage: {
      tokens: {
        input: 12_000,
        output: 6_400,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: null,
        total: 18_400,
      },
      model: "claude-sonnet-4",
      models: 1,
      runs: 1,
      runsWithoutData: 0,
      liveSessionId: null,
    },
    createdAt: twentyMinsAgo,
    updatedAt: fiveMinsAgo,
  };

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
    createdAt: twentyMinsAgo,
    updatedAt: fiveMinsAgo - 60_000,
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
    createdAt: twentyMinsAgo,
    updatedAt: fiveMinsAgo - 120_000,
  };

  const taskDone: BoardTaskView = {
    id: "task-806",
    number: 806,
    title: "Fix Windows setup-nsh unzip",
    status: "done",
    createdBy: { kind: "agent", agentId: "hydrogen" },
    assigneeAgentId: "hydrogen",
    conversationId: "conv-eta",
    runStatus: "completed",
    comments: 0,
    createdAt: twentyMinsAgo,
    updatedAt: twentyMinsAgo,
  };

  const detail811: BoardTaskDetail = {
    ...taskInProgress,
    description: "Rebase claude/logs-debugging-polish onto origin/main.",
    artifacts: [],
    projectId: "proj-1",
    workspace: {
      mode: "worktree",
      base: "main",
      path: "/tmp/worktree-811",
      branch: "eta/task-811",
    },
    originConversationId: "conv-eta",
    runs: [
      {
        id: "run-1",
        agentId: "hydrogen",
        status: "running",
        queueReason: null,
        machineId: "m-1",
        sessionId: "sess-1",
        continuesRunId: null,
        workspace: "/tmp/worktree-811",
        nudged: false,
        error: null,
        createdAt: fiveMinsAgo,
        startedAt: fiveMinsAgo,
        finishedAt: null,
      },
    ],
  };

  const detail810: BoardTaskDetail = {
    ...taskInReview,
    description: "Upgraded nsh-core to 0.9.0 and opened upstream PR #1.",
    artifacts: [],
    projectId: "proj-1",
    workspace: {
      mode: "worktree",
      base: "main",
      path: "/tmp/worktree-810",
      branch: "eta/task-810",
    },
    originConversationId: "conv-eta",
    runs: [],
  };

  const activity811: TaskActivityView[] = [
    {
      id: "ev-1",
      kind: "run_started",
      runId: "run-1",
      actor: { kind: "agent", agentId: "hydrogen" },
      body: "Started rebasing onto origin/main",
      data: {},
      createdAt: fiveMinsAgo,
    },
    {
      id: "ev-2",
      kind: "comment",
      runId: null,
      actor: { kind: "agent", agentId: "hydrogen" },
      body: "Rebase complete, waiting for CI.",
      data: {},
      createdAt: fiveMinsAgo + 30_000,
    },
  ];

  const pendingQuestions: InteractionView[] = [
    {
      id: "q-1",
      sessionId: "sess-neon",
      questionId: "tool-1",
      agentId: "neon",
      conversationId: "conv-eta",
      replyId: null,
      prompt: "Split PR #1329 into a minimal PR?",
      context: "PR #1329 touches 108 files across runner and TUI.",
      options: ["Ask author to split", "Review as-is"],
      multi: false,
      status: "pending",
      answer: null,
      revision: 1,
      createdAt: fiveMinsAgo,
      updatedAt: fiveMinsAgo,
    },
  ];

  const captainOps: CaptainOperationView[] = [
    {
      id: "op-1",
      kind: "create_group",
      actorAgentId: null,
      status: "pending",
      requiresApproval: true,
      payload: {
        name: "nsh-file-dialogs",
        dir: "~/Developer/nsh-file-dialogs",
        originConversationId: "conv-eta",
      },
      result: null,
      error: null,
      createdAt: twentyMinsAgo,
      updatedAt: twentyMinsAgo,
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
      createdAt: twentyMinsAgo,
      updatedAt: twentyMinsAgo,
      runs: [],
    },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv]),
      agents: list(agents),
      projects: list(projects),
      inbox: list(pendingQuestions),
      tasks: list([taskInProgress, taskInReview, taskBlocked, taskDone]),
      routines: list(routines),
      captain: {
        sections: { operations: captainOps },
        revisions: {},
        version: 0,
      },
      "conversations.conv-eta": {
        sections: {
          info: conv,
          timeline: { messages: [] },
          members: [],
        },
        revisions: {},
        version: 0,
      },
      "tasks.task-811": {
        sections: { task: detail811, activity: activity811 },
        revisions: {},
        version: 0,
      },
      "tasks.task-810": {
        sections: { task: detail810, activity: [] },
        revisions: {},
        version: 0,
      },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });

  const c = () => palette(theme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <NextWorkspace
          layout="desktop"
          theme={theme()}
          onTheme={theme.set}
          paletteId="default"
          onPalette={() => {}}
          flavor="mocha"
          onFlavor={() => {}}
          chatWidth="standard"
          onChatWidth={() => {}}
          chatRail={false}
          onChatRail={() => {}}
          onFonts={() => {}}
          uiVersion={uiVersion()}
          onUiVersion={uiVersion.set}
          onConnect={() => {}}
        />
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
