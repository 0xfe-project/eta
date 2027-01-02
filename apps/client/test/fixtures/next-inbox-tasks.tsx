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
import { mount, signal, Storage } from "nsh";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const fiveMinsAgo = now - 5 * 60_000;
const twentyMinsAgo = now - 20 * 60_000;

function Fixture(props: { mode?: string }) {
  const host = createHost();
  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("colorful");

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
    projectId: "proj-1",
    workspace: {
      mode: "worktree",
      base: "main",
      path: "/tmp/worktree-811",
      branch: "eta/task-811",
    },
    originConversationId: "conv-eta",
    watchDetail: {
      id: "watch-1",
      summary: "Waiting for PR #1322 CI checks",
      currentState: "pending",
      phaseLabel: "CI running",
      nextCheckAt: now + 60_000,
      expiresAt: now + 3_600_000,
      consecutiveFailures: 0,
      lastError: null,
      link: {
        label: "PR #1322 CI",
        url: "https://github.com/0xfe-project/eta/pull/1322/checks",
      },
      mode: "declarative",
      status: "active",
      handoff: "",
      history: [
        {
          from: "queued",
          to: "pending",
          label: "CI started",
          at: fiveMinsAgo + 30_000,
        },
      ],
      lastEffects: [],
      lastProbeSummary: "PR #1322 (open) · 1 pass, 2 pending",
      createdAt: fiveMinsAgo,
      updatedAt: fiveMinsAgo,
      finishedAt: null,
    },
    children: [
      {
        taskId: "task-810",
        number: 810,
        title: "Upgrade nsh-file-dialogs to 0.9.0",
        status: "in_review",
      },
    ],
    artifacts: [
      {
        artifactId: "art-1",
        title: "rebase-report.md",
        version: 1,
      },
    ],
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
    projectId: "proj-1",
    workspace: {
      mode: "worktree",
      base: "main",
      path: "/tmp/worktree-810",
      branch: "eta/task-810",
    },
    originConversationId: "conv-eta",
    watchDetail: {
      id: "watch-1",
      summary: "Waiting for PR #1322 CI checks",
      currentState: "pending",
      phaseLabel: "CI running",
      nextCheckAt: now + 60_000,
      expiresAt: now + 3_600_000,
      consecutiveFailures: 0,
      lastError: null,
      link: {
        label: "PR #1322 CI",
        url: "https://github.com/0xfe-project/eta/pull/1322/checks",
      },
      mode: "declarative",
      status: "active",
      handoff: "",
      history: [
        {
          from: "queued",
          to: "pending",
          label: "CI started",
          at: fiveMinsAgo + 30_000,
        },
      ],
      lastEffects: [],
      lastProbeSummary: "PR #1322 (open) · 1 pass, 2 pending",
      createdAt: fiveMinsAgo,
      updatedAt: fiveMinsAgo,
      finishedAt: null,
    },
    children: [
      {
        taskId: "task-810",
        number: 810,
        title: "Upgrade nsh-file-dialogs to 0.9.0",
        status: "in_review",
      },
    ],
    artifacts: [
      {
        artifactId: "art-1",
        title: "rebase-report.md",
        version: 1,
      },
    ],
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
      body: "Rebase complete, **waiting for CI**.",
      data: {},
      createdAt: fiveMinsAgo + 30_000,
    },
    {
      id: "ev-3",
      kind: "artifact",
      runId: null,
      actor: { kind: "agent", agentId: "hydrogen" },
      body: null,
      data: {
        artifactId: "art-1",
        title: "rebase-report.md",
        version: 1,
      },
      createdAt: fiveMinsAgo + 45_000,
    },
  ];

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
      createdAt: fiveMinsAgo,
      updatedAt: fiveMinsAgo,
    },
    ...(props.mode === "task-question"
      ? [
          {
            id: "q-task",
            sessionId: "sess-hydrogen",
            questionId: "elicit-1",
            agentId: "hydrogen",
            conversationId: "conv-eta",
            replyId: null,
            taskId: "task-811",
            prompt: "Cut release branch from main?",
            options: ["Confirm", "Deny"],
            multi: false,
            status: "pending" as const,
            answer: null,
            revision: 1,
            createdAt: fiveMinsAgo + 10_000,
            updatedAt: fiveMinsAgo + 10_000,
          },
        ]
      : []),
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
        path: "~/Developer/nsh-file-dialogs",
        memberIds: ["neon", "hydrogen"],
        stewardId: "neon",
        originConversationId: props.mode === "no-source" ? null : "conv-eta",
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
      runs: [
        {
          id: "rrun-1",
          routineId: "r-1",
          sessionId: null,
          startedBy: "schedule",
          status: "failed",
          startedAt: twentyMinsAgo,
          finishedAt: twentyMinsAgo + 60_000,
          title: "2 outdated lockfile entries",
        },
      ],
    },
  ];

  const activity810: TaskActivityView[] = [
    {
      id: "ev-810-1",
      kind: "comment",
      runId: null,
      actor: { kind: "agent", agentId: "hydrogen" },
      body: "Upgraded `nsh-file-dialogs` to 0.9.0 in https://github.com/0xfe-project/eta/pull/1398.",
      data: {},
      createdAt: fiveMinsAgo - 90_000,
    },
    {
      id: "ev-810-2",
      kind: "status",
      runId: null,
      actor: { kind: "agent", agentId: "hydrogen" },
      body: null,
      data: { from: "in_progress", to: "in_review" },
      createdAt: fiveMinsAgo - 60_000,
    },
  ];

  const detail814: BoardTaskDetail = {
    ...taskBlocked,
    description: "Verify Windows signing configuration.",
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
        error: "Signing certificate validation failed",
        createdAt: fiveMinsAgo - 120_000,
        startedAt: fiveMinsAgo - 120_000,
        finishedAt: fiveMinsAgo - 100_000,
      },
    ],
  } as unknown as BoardTaskDetail;

  const activity814: TaskActivityView[] = [];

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
      artifacts: list([
        {
          id: "art-1",
          title: "rebase-report.md",
          publisherAgentId: "hydrogen",
          taskId: "task-810",
          conversationId: "conv-eta",
          versions: 1,
          createdAt: fiveMinsAgo,
          updatedAt: fiveMinsAgo,
        },
      ]),
      captain: {
        sections: { operations: captainOps },
        revisions: {},
        version: 0,
      },
      "conversations.conv-eta": {
        sections: {
          info: conv,
          timeline: {
            messages: [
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
                createdAt: fiveMinsAgo - 30_000,
                updatedAt: fiveMinsAgo - 30_000,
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
                createdAt: fiveMinsAgo,
                updatedAt: fiveMinsAgo,
              },
            ],
          },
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
        sections: { task: detail810, activity: activity810 },
        revisions: {},
        version: 0,
      },
      "tasks.task-814": {
        sections: { task: detail814, activity: activity814 },
        revisions: {},
        version: 0,
      },
      "routines.r-1": {
        sections: {
          runs: [
            {
              id: "rrun-1",
              routineId: "r-1",
              startedBy: "schedule",
              status: "failed",
              startedAt: twentyMinsAgo,
              finishedAt: twentyMinsAgo + 60_000,
              title: "2 outdated lockfile entries",
              report: "Found outdated lockfile entries in `bun.lock`.",
              error: "audit exited with code 1",
              seenAt: null,
            },
          ],
        },
        revisions: {},
        version: 0,
      },
    },
  }));
  const calls: { target: string; action: string; args: unknown }[] = [];
  const origCall = host.call.bind(host);
  host.call = (async (target: string, action: string, args?: unknown) => {
    calls.push({ target, action, args });
    if (target === "tasks" && action === "workspaceFor") {
      return { mode: "worktree" } as never;
    }
    if (target === "tasks" && action === "create") {
      return {
        tasks: [
          {
            ...taskInProgress,
            id: "task-999",
            number: 999,
            title: "New created task",
          },
        ],
      } as never;
    }
    if (target === "tasks" && action === "comment") {
      const commentArgs = args as { body?: string; wake?: boolean };
      const newEv: TaskActivityView = {
        id: `ev-${Date.now()}`,
        kind: "comment",
        runId: null,
        actor: { kind: "user", agentId: null },
        body: commentArgs?.body ?? "",
        data: { wake: commentArgs?.wake },
        createdAt: Date.now(),
      };
      host.state.update((s) => {
        const cur = s.targets["tasks.task-811"];
        if (!cur) return s;
        const prevList =
          (cur.sections.activity as TaskActivityView[] | undefined) ?? [];
        return {
          ...s,
          targets: {
            ...s.targets,
            "tasks.task-811": {
              ...cur,
              sections: {
                ...cur.sections,
                activity: [...prevList, newEv],
              },
            },
          },
        };
      });
      return {
        task: detail811,
        activity: newEv,
      } as never;
    }
    if (target === "tasks" && action === "update") {
      return { task: detail811 } as never;
    }
    if (
      target === "tasks" &&
      (action === "archive" ||
        action === "unarchive" ||
        action === "delete" ||
        action === "addDependency" ||
        action === "removeDependency" ||
        action === "cancelWatch")
    ) {
      return { task: detail811, taskId: "task-811" } as never;
    }
    if (target === "artifacts" && action === "preview") {
      return { url: "/preview/art-1" } as never;
    }
    if (target === "inbox" && action === "answer") {
      host.state.update((s) => ({
        ...s,
        targets: { ...s.targets, inbox: list([]) },
      }));
      return { ok: true } as never;
    }
    if (target === "captain" && action === "decideOperation") {
      host.state.update((s) => ({
        ...s,
        targets: {
          ...s.targets,
          captain: { sections: { operations: [] }, revisions: {}, version: 1 },
        },
      }));
      return { ok: true } as never;
    }
    if (target === "routines" && action === "seen") {
      host.state.update((s) => ({
        ...s,
        targets: { ...s.targets, routines: list([]) },
      }));
      return { ok: true } as never;
    }
    if (target === "tasks" && action === "rerun") {
      return { ok: true } as never;
    }
    return origCall(target, action, args);
  }) as typeof host.call;
  (globalThis as Record<string, unknown>).__nextTasksCalls = calls;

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

void Storage.getItem("mode").then((mode) =>
  mount(() => <Fixture mode={mode ?? undefined} />),
);
