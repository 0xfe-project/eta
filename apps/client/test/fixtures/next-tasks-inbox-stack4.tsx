import type {
  AgentView,
  BoardTaskDetail,
  BoardTaskStatus,
  BoardTaskView,
  ConversationSummary,
  InteractionView,
  ProjectView,
  RoutineSummary,
  RunView,
  TaskActivityView,
  TaskDependencyView,
  TaskRunUsage,
  TaskUsageView,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { mount, signal, Text, View } from "nsh";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const min = 60_000;

function Fixture() {
  const host = createHost();
  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("colorful");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const conv: ConversationSummary = {
    id: "conv-parity",
    projectId: "proj-1",
    kind: "group",
    name: "next-parity",
    archived: false,
    stewardId: "neon",
    participants: [
      { agentId: "neon", sessionId: "s-neon", lastSeq: 1, status: "idle" },
      {
        agentId: "hydrogen",
        sessionId: "s-hydrogen",
        lastSeq: 1,
        status: "working",
      },
    ],
    lastSeq: 1,
    readSeq: 1,
    unread: 0,
    preview: "Parity stack active",
    lastMessageAt: now - 2 * min,
    createdAt: now - 30 * min,
    updatedAt: now - 2 * min,
  };

  const agents: AgentView[] = [
    {
      id: "neon",
      name: "Neon",
      model: "gemini-4-neon",
      runtime: "eta",
      status: "idle",
      avatar: null,
      createdAt: now - 60 * min,
      updatedAt: now - 5 * min,
    } as unknown as AgentView,
    {
      id: "hydrogen",
      name: "Hydrogen",
      model: "claude-sonnet-4",
      runtime: "eta",
      status: "working",
      avatar: null,
      createdAt: now - 60 * min,
      updatedAt: now - 2 * min,
    } as unknown as AgentView,
  ];

  const projects: ProjectView[] = [
    {
      id: "proj-1",
      name: "acme-ui",
      path: "~/Developer/acme-ui",
      machineId: "m-1",
      createdAt: now - 60 * min,
      updatedAt: now - 5 * min,
    } as ProjectView,
  ];

  const dep = (prereq: BoardTaskView): TaskDependencyView => {
    const resolved = prereq.status === "done" || prereq.status === "in_review";
    return {
      taskId: prereq.id,
      number: prereq.number,
      title: prereq.title,
      status: prereq.status,
      requireDone: false,
      state: resolved ? "resolved" : "waiting",
    };
  };

  const parentTask: BoardTaskView = {
    id: "task-800",
    number: 800,
    title: "Next UI Parity Epic",
    status: "in_progress",
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-parity",
    runStatus: null,
    runStartedAt: null,
    subtasks: { total: 3, done: 1 },
    comments: 0,
    createdAt: now - 50 * min,
    updatedAt: now - 2 * min,
  };

  const sub1: BoardTaskView = {
    id: "task-801",
    number: 801,
    title: "Extract pure DAG math to shared",
    status: "done",
    parentId: "task-800",
    createdBy: { kind: "agent", agentId: "hydrogen" },
    assigneeAgentId: "hydrogen",
    conversationId: "conv-parity",
    runStatus: "completed",
    runStartedAt: null,
    comments: 0,
    createdAt: now - 45 * min,
    updatedAt: now - 20 * min,
  };

  const sub2: BoardTaskView = {
    id: "task-802",
    number: 802,
    title: "Build Plan SVG overlay & handles",
    status: "in_review",
    parentId: "task-800",
    dependsOn: [dep(sub1)],
    createdBy: { kind: "agent", agentId: "hydrogen" },
    assigneeAgentId: "hydrogen",
    conversationId: "conv-parity",
    runStatus: "completed",
    runStartedAt: null,
    comments: 1,
    createdAt: now - 40 * min,
    updatedAt: now - 3 * min,
  };

  const sub3: BoardTaskView = {
    id: "task-803",
    number: 803,
    title: "Verify Plan critical path",
    status: "todo",
    parentId: "task-800",
    dependsOn: [dep(sub2)],
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-parity",
    runStatus: null,
    runStartedAt: null,
    comments: 0,
    createdAt: now - 35 * min,
    updatedAt: now - 10 * min,
  };

  const chainA: BoardTaskView = {
    id: "task-805",
    number: 805,
    title: "Add board drag-and-drop & confirm",
    status: "todo",
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-parity",
    runStatus: null,
    runStartedAt: null,
    comments: 0,
    createdAt: now - 30 * min,
    updatedAt: now - 6 * min,
  };

  const chainB: BoardTaskView = {
    id: "task-806",
    number: 806,
    title: "Preserve Automation runId deep-link",
    status: "blocked",
    dependsOn: [dep(chainA)],
    createdBy: { kind: "agent", agentId: "hydrogen" },
    assigneeAgentId: "hydrogen",
    conversationId: "conv-parity",
    runStatus: "failed",
    runStartedAt: null,
    comments: 0,
    createdAt: now - 25 * min,
    updatedAt: now - 5 * min,
  };

  const doneChain1: BoardTaskView = {
    id: "task-790",
    number: 790,
    title: "Audit theme token compliance",
    status: "done",
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-parity",
    runStatus: "completed",
    runStartedAt: null,
    comments: 0,
    createdAt: now - 90 * min,
    updatedAt: now - 60 * min,
  };

  const doneChain2: BoardTaskView = {
    id: "task-791",
    number: 791,
    title: "Completed verification chain step",
    status: "done",
    dependsOn: [dep(doneChain1)],
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-parity",
    runStatus: "completed",
    runStartedAt: null,
    comments: 0,
    createdAt: now - 85 * min,
    updatedAt: now - 55 * min,
  };

  const archivedTask: BoardTaskView = {
    id: "task-780",
    number: 780,
    title: "Archived historical task",
    status: "todo",
    archivedAt: now - 100 * min,
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-parity",
    runStatus: null,
    runStartedAt: null,
    comments: 0,
    createdAt: now - 120 * min,
    updatedAt: now - 100 * min,
  };

  const initialTasks = [
    parentTask,
    sub1,
    sub2,
    sub3,
    chainA,
    chainB,
    doneChain1,
    doneChain2,
  ];

  const makeDetail = (
    t: BoardTaskView,
    extra?: Partial<BoardTaskDetail>,
  ): BoardTaskDetail => ({
    ...t,
    description: `Specification for #${t.number} ${t.title}.`,
    projectId: "proj-1",
    workspace: {
      mode: "worktree",
      base: "main",
      path: `/tmp/worktree-${t.number}`,
      branch: `eta/task-${t.number}`,
    },
    originConversationId: "conv-parity",
    children: [],
    artifacts: [],
    runs: [],
    ...extra,
  });

  const sub1Run = (id: string): TaskRunUsage => ({
    runId: id,
    taskId: "task-801",
    agentId: "hydrogen",
    mentioned: false,
    status: "completed",
    startedAt: now - 20 * min,
    finishedAt: now - 19 * min,
    tokens: {
      input: 1000,
      output: 500,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: null,
      total: 1500,
    },
    models: [
      {
        provider: "anthropic",
        model: "claude-sonnet-4",
        tokens: {
          input: 1000,
          output: 500,
          cacheRead: 0,
          cacheWrite: 0,
          reasoning: null,
          total: 1500,
        },
      },
    ],
  });

  const usage800: TaskUsageView = {
    taskId: "task-800",
    includesSubtasks: true,
    taskIds: ["task-800", "task-801", "task-802"],
    totals: {
      tokens: {
        input: 5000,
        output: 2500,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: null,
        total: 7500,
      },
      runs: 5,
      runsWithoutData: 0,
    },
    models: [
      {
        provider: "anthropic",
        model: "claude-sonnet-4",
        tokens: {
          input: 5000,
          output: 2500,
          cacheRead: 0,
          cacheWrite: 0,
          reasoning: null,
          total: 7500,
        },
        runs: 5,
        runsWithoutData: 0,
      },
    ],
    runs: [
      {
        runId: "run-802-1",
        taskId: "task-802",
        agentId: "hydrogen",
        mentioned: false,
        status: "completed",
        startedAt: now - 10 * min,
        finishedAt: now - 9 * min,
        tokens: {
          input: 1000,
          output: 500,
          cacheRead: 0,
          cacheWrite: 0,
          reasoning: null,
          total: 1500,
        },
        models: [
          {
            provider: "anthropic",
            model: "claude-sonnet-4",
            tokens: {
              input: 1000,
              output: 500,
              cacheRead: 0,
              cacheWrite: 0,
              reasoning: null,
              total: 1500,
            },
          },
        ],
      },
      sub1Run("run-801-1"),
      sub1Run("run-801-2"),
      sub1Run("run-801-3"),
      sub1Run("run-801-4"),
    ],
  };

  const question: InteractionView = {
    id: "q-1",
    sessionId: "s-neon",
    questionId: "tool-1",
    conversationId: "conv-parity",
    replyId: null,
    agentId: "neon",
    prompt: "Confirm Inbox keyboard ring style?",
    options: ["2px inset ring", "Surface tint", "Left accent bar"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: now - 2 * min,
    updatedAt: now - 1 * min,
  };

  const routineSummary: RoutineSummary = {
    id: "rt-nightly",
    name: "Nightly Parity Check",
    schedule: null,
    timezone: "UTC",
    enabled: true,
    nextRunAt: null,
    revising: false,
    unseenReports: 0,
    unseenFailures: 1,
    createdAt: now - 120 * min,
    updatedAt: now - 7 * min,
    runs: [
      {
        id: "run-latest-fail",
        routineId: "rt-nightly",
        sessionId: null,
        startedBy: "schedule",
        status: "failed",
        title: "Dark mode border failure",
        startedAt: now - 7 * min,
        finishedAt: now - 6 * min,
      },
      {
        id: "run-prev-ok",
        routineId: "rt-nightly",
        sessionId: null,
        startedBy: "schedule",
        status: "sent",
        title: "Yesterday check green",
        startedAt: now - 80 * min,
        finishedAt: now - 79 * min,
      },
    ],
  };

  const fullRuns: RunView[] = [
    {
      id: "run-latest-fail",
      routineId: "rt-nightly",
      sessionId: null,
      startedBy: "schedule",
      status: "failed",
      startedAt: now - 7 * min,
      finishedAt: now - 6 * min,
      title: "Dark mode border failure",
      report: "Regression check failed on dark theme contrast verification.",
      error: "AssertionError: missing contrast",
      gateReason: null,
      steps: [],
      feedback: [],
      seenAt: null,
    },
    {
      id: "run-prev-ok",
      routineId: "rt-nightly",
      sessionId: null,
      startedBy: "schedule",
      status: "sent",
      startedAt: now - 80 * min,
      finishedAt: now - 79 * min,
      title: "Yesterday check green",
      report: "Everything passed yesterday with zero warnings.",
      error: null,
      gateReason: null,
      steps: [],
      feedback: [],
      seenAt: now - 75 * min,
    },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: [
      "tasks.moveAnswer",
      "tasks.update",
      "tasks.comment",
      "tasks.addDependency",
      "tasks.rerun",
    ],
    meta: { projectId: "proj-1" },
    targets: {
      ...s.targets,
      agents: list(agents),
      projects: list(projects),
      conversations: list([conv]),
      "conversations.conv-parity": {
        sections: { messages: [], members: [] },
        revisions: {},
        version: 0,
      },
      tasks: list(initialTasks),
      "tasks.archived": list([archivedTask]),
      inbox: list([question]),
      artifacts: list([]),
      captain: { sections: { operations: [] }, revisions: {}, version: 1 },
      routines: list([routineSummary]),
      "routines.status": {
        sections: { status: { captainOn: true } },
        revisions: {},
        version: 0,
      },
      "routines.rt-nightly": {
        sections: { runs: fullRuns },
        revisions: {},
        version: 0,
      },
      "tasks.task-800": {
        sections: {
          task: makeDetail(parentTask, {
            children: [
              {
                taskId: "task-801",
                number: 801,
                title: sub1.title,
                status: "done",
              },
              {
                taskId: "task-802",
                number: 802,
                title: sub2.title,
                status: "in_review",
              },
              {
                taskId: "task-803",
                number: 803,
                title: sub3.title,
                status: "todo",
              },
            ],
          }),
          activity: [],
          usage: usage800,
        },
        revisions: {},
        version: 0,
      },
      "tasks.task-802": {
        sections: {
          task: makeDetail(sub2),
          activity: [],
        },
        revisions: {},
        version: 0,
      },
      "tasks.task-805": {
        sections: {
          task: makeDetail(chainA),
          activity: [],
        },
        revisions: {},
        version: 0,
      },
      "tasks.task-806": {
        sections: {
          task: makeDetail(chainB, {
            runs: [
              {
                id: "run-806-1",
                agentId: "hydrogen",
                status: "failed",
                queueReason: null,
                machineId: "m-1",
                sessionId: "s-hydrogen",
                continuesRunId: null,
                workspace: "",
                nudged: false,
                error: "Waiting on prerequisite",
                createdAt: now - 20 * min,
                startedAt: now - 20 * min,
                finishedAt: now - 19 * min,
              },
            ],
          }),
          activity: [],
        },
        revisions: {},
        version: 0,
      },
    },
  }));

  const calls = signal<{ target: string; action: string; args: unknown }[]>([]);
  const origCall = host.call.bind(host);
  const origCan = host.can.bind(host);

  host.can = (action: string) =>
    action === "tasks.moveAnswer" || origCan(action);

  host.call = (async (target: string, action: string, args?: unknown) => {
    calls.update((prev) => [...prev, { target, action, args }]);
    if (target === "tasks" && action === "workspaceFor") {
      return { mode: "worktree" } as never;
    }
    if (target === "tasks" && action === "moveAnswer") {
      const a = args as { taskId: string; status: BoardTaskStatus };
      if (a.taskId === "task-805" && a.status === "in_progress") {
        return {
          answer: {
            ambiguous: true,
            choices: ["start"],
            causes: ["run_would_start"],
            stopsRuns: false,
          },
        } as never;
      }
      return {
        answer: {
          ambiguous: false,
          choices: [],
          causes: [],
          stopsRuns: false,
        },
      } as never;
    }
    if (target === "tasks" && action === "update") {
      const u = args as { taskId: string; status?: BoardTaskStatus };
      host.state.update((s) => {
        const curTasks =
          (s.targets.tasks?.sections.list as BoardTaskView[]) ?? [];
        const nextTasks = curTasks.map((t) =>
          t.id === u.taskId && u.status ? { ...t, status: u.status } : t,
        );
        const detailKey = `tasks.${u.taskId}`;
        const prevDetailTarget = s.targets[detailKey];
        const nextDetailTarget = prevDetailTarget
          ? {
              ...prevDetailTarget,
              sections: {
                ...prevDetailTarget.sections,
                task: {
                  ...(prevDetailTarget.sections.task as BoardTaskDetail),
                  ...(u.status ? { status: u.status } : {}),
                },
              },
            }
          : undefined;
        return {
          ...s,
          targets: {
            ...s.targets,
            tasks: list(nextTasks),
            ...(nextDetailTarget ? { [detailKey]: nextDetailTarget } : {}),
          },
        };
      });
      return { task: makeDetail(sub2) } as never;
    }
    if (target === "tasks" && action === "addDependency") {
      const d = args as { taskId: string; dependsOn: string };
      host.state.update((s) => {
        const curTasks =
          (s.targets.tasks?.sections.list as BoardTaskView[]) ?? [];
        const srcTask = curTasks.find((t) => t.id === d.dependsOn);
        const nextTasks = curTasks.map((t) =>
          t.id === d.taskId && srcTask
            ? {
                ...t,
                dependsOn: [...(t.dependsOn ?? []), dep(srcTask)],
              }
            : t,
        );
        return { ...s, targets: { ...s.targets, tasks: list(nextTasks) } };
      });
      return { ok: true } as never;
    }
    if (target === "tasks" && action === "comment") {
      const cArgs = args as { taskId: string; body: string };
      const ev: TaskActivityView = {
        id: `ev-${Date.now()}`,
        kind: "comment",
        runId: null,
        actor: { kind: "user", agentId: null },
        body: cArgs.body,
        data: {},
        createdAt: Date.now(),
      };
      return { task: makeDetail(sub2), activity: ev } as never;
    }
    if (target === "tasks" && action === "rerun") {
      return { ok: true } as never;
    }
    if (target === "tasks" && action === "create") {
      const created: BoardTaskView = {
        ...chainA,
        id: "task-950",
        number: 950,
        title: "Step created from Plan",
      };
      host.state.update((s) => ({
        ...s,
        targets: {
          ...s.targets,
          tasks: list([
            ...(s.targets.tasks?.sections.list as BoardTaskView[]),
            created,
          ]),
        },
      }));
      return { tasks: [created] } as never;
    }
    if (target === "inbox" && action === "answer") {
      host.state.update((s) => ({
        ...s,
        targets: { ...s.targets, inbox: list([]) },
      }));
      return { ok: true } as never;
    }
    if (target === "routines" && action === "seen") {
      host.state.update((s) => ({
        ...s,
        targets: {
          ...s.targets,
          routines: list([{ ...routineSummary, unseenFailures: 0 }]),
        },
      }));
      return { ok: true } as never;
    }
    return origCall(target, action, args);
  }) as typeof host.call;

  host.address.set({ origin: "http://example.invalid" });

  const c = () => palette(theme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1 }}>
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
          <View style={{ height: 1, overflow: "hidden" }}>
            <Text>{`calls:${JSON.stringify(calls())}`}</Text>
          </View>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
