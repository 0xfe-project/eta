import type {
  AgentView,
  BoardTaskDetail,
  BoardTaskView,
  CaptainIdentitySection,
  CaptainOperationView,
  ConversationSummary,
  InteractionView,
  ProjectView,
  RoutineSummary,
  TaskActivityView,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { colorScheme, mount, signal } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { NextWorkspace } from "../../src/next/workspace";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;

function Fixture() {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const theme = signal<Theme>("system");
  const uiVersion = signal<UiVersion>("colorful");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const makeConv = (
    id: string,
    name: string,
    preview: string,
    unread: number,
  ): ConversationSummary => ({
    id,
    projectId: "proj-1",
    kind: "group",
    name,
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
    readSeq: 2 - unread,
    unread,
    preview,
    lastMessageAt: minsAgo(5),
    createdAt: minsAgo(30),
    updatedAt: minsAgo(5),
  });

  const convEta = makeConv("conv-eta", "eta", "Phase 2A ready", 1);
  const convDesign = makeConv(
    "conv-design",
    "Swiss Redesign",
    "Tokens synced",
    0,
  );

  const captainIdentity: { sections: { identity: CaptainIdentitySection } } = {
    sections: {
      identity: {
        agentId: "captain",
        name: "Captain",
        home: "/home/captain",
        model: "fake:model",
        conversationId: "captain-chat",
        createdAt: minsAgo(60),
        conversation: {
          ...makeConv("captain-chat", "Captain", "", 0),
          kind: "captain",
          participants: [
            {
              agentId: "captain",
              sessionId: null,
              lastSeq: 1,
              status: "idle",
            },
          ],
        },
      },
    },
  };

  const agents: AgentView[] = [
    { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
    {
      id: "neon",
      name: "Neon",
      model: "gemini-4-neon",
      runtime: "eta",
      status: "working",
      avatar: null,
      createdAt: minsAgo(60),
      updatedAt: minsAgo(5),
    } as unknown as AgentView,
    {
      id: "hydrogen",
      name: "Hydrogen",
      model: "claude-sonnet-4",
      runtime: "eta",
      status: "idle",
      avatar: null,
      createdAt: minsAgo(60),
      updatedAt: minsAgo(5),
    } as unknown as AgentView,
  ];

  const projects: ProjectView[] = [
    {
      id: "proj-1",
      name: "eta",
      path: "~/Developer/eta",
      machineId: "m-1",
      createdAt: minsAgo(60),
      updatedAt: minsAgo(5),
    } as ProjectView,
  ];

  const task811: BoardTaskView = {
    id: "task-811",
    number: 811,
    title: "Rebase and merge #1322",
    status: "in_progress",
    createdBy: { kind: "agent", agentId: "hydrogen" },
    assigneeAgentId: "hydrogen",
    conversationId: "conv-eta",
    runStatus: "running",
    runStartedAt: minsAgo(5),
    comments: 2,
    createdAt: minsAgo(20),
    updatedAt: minsAgo(4),
  };

  const task812: BoardTaskView = {
    id: "task-812",
    number: 812,
    title: "Audit focus ring contrast in Dark Mode",
    status: "in_progress",
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-eta",
    runStatus: "running",
    runStartedAt: minsAgo(8),
    comments: 1,
    createdAt: minsAgo(25),
    updatedAt: minsAgo(6),
  };

  const task810: BoardTaskView = {
    id: "task-810",
    number: 810,
    title: "Upgrade nsh-file-dialogs to 0.9.0",
    status: "in_review",
    createdBy: { kind: "agent", agentId: "hydrogen" },
    assigneeAgentId: "hydrogen",
    conversationId: "conv-eta",
    runStatus: "completed",
    comments: 1,
    createdAt: minsAgo(30),
    updatedAt: minsAgo(7),
  };

  const task814: BoardTaskView = {
    id: "task-814",
    number: 814,
    title: "Windows signing verification failed",
    status: "blocked",
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-eta",
    runStatus: "failed",
    comments: 1,
    createdAt: minsAgo(40),
    updatedAt: minsAgo(9),
  };

  const task815: BoardTaskView = {
    id: "task-815",
    number: 815,
    title: "Add layout stability regression tests",
    status: "todo",
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "neon",
    conversationId: "conv-design",
    runStatus: null,
    comments: 0,
    createdAt: minsAgo(45),
    updatedAt: minsAgo(10),
  };

  const task806: BoardTaskView = {
    id: "task-806",
    number: 806,
    title: "Fix Windows setup-nsh unzip",
    status: "done",
    createdBy: { kind: "agent", agentId: "hydrogen" },
    assigneeAgentId: "hydrogen",
    conversationId: "conv-eta",
    runStatus: "completed",
    comments: 0,
    createdAt: minsAgo(90),
    updatedAt: minsAgo(20),
  };

  const makeDetail = (
    task: BoardTaskView,
    description: string,
  ): BoardTaskDetail =>
    ({
      ...task,
      description,
      projectId: "proj-1",
      originConversationId: task.conversationId,
      children: [],
      artifacts: [],
      runs: [],
    }) as unknown as BoardTaskDetail;

  const emptyActivity: TaskActivityView[] = [];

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
      options: ["Ask author to split", "Review as-is", "Hold for CI"],
      multi: false,
      status: "pending",
      answer: null,
      revision: 1,
      createdAt: minsAgo(2),
      updatedAt: minsAgo(2),
    },
    {
      id: "q-2",
      sessionId: "sess-hydrogen",
      questionId: "tool-2",
      agentId: "hydrogen",
      conversationId: "conv-design",
      replyId: "msg-1",
      prompt: "Lock Light/Dark borders across hover and active transitions?",
      context: "Eliminates Dark Mode 1px cardStyle border toggle jitter.",
      options: ["Approve", "Reject"],
      multi: false,
      status: "pending",
      answer: null,
      revision: 1,
      createdAt: minsAgo(3),
      updatedAt: minsAgo(3),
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
        path: "~/Developer/nsh-file-dialogs",
        memberIds: ["neon", "hydrogen"],
        stewardId: "neon",
        originConversationId: "conv-eta",
      },
      result: null,
      error: null,
      createdAt: minsAgo(15),
      updatedAt: minsAgo(15),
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
      createdAt: minsAgo(50),
      updatedAt: minsAgo(50),
      runs: [
        {
          id: "rrun-1",
          routineId: "r-1",
          sessionId: null,
          startedBy: "schedule",
          status: "failed",
          startedAt: minsAgo(50),
          finishedAt: minsAgo(49),
          title: "2 outdated lockfile entries",
        },
      ],
    },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([convEta, convDesign]),
      agents: list(agents),
      projects: list(projects),
      inbox: list(pendingQuestions),
      tasks: list([task811, task812, task810, task814, task815, task806]),
      routines: list(routines),
      artifacts: list([]),
      captain: {
        ...captainIdentity,
        sections: {
          ...captainIdentity.sections,
          operations: captainOps,
        },
        revisions: {},
        version: 0,
      },
      "conversations.conv-eta": {
        sections: {
          info: convEta,
          timeline: {
            messages: [
              {
                id: "msg-1",
                conversationId: "conv-eta",
                seq: 1,
                kind: "message",
                author: "user",
                agentId: null,
                text: "Verify hover and active layout stability across Next UI.",
                thinking: "",
                status: "done",
                revision: 1,
                mentions: [],
                rootMessageId: null,
                replyToId: null,
                data: {},
                createdAt: minsAgo(10),
                updatedAt: minsAgo(10),
              },
              {
                id: "msg-2",
                conversationId: "conv-eta",
                seq: 2,
                kind: "message",
                author: "agent",
                agentId: "neon",
                text: "Ready for layout stability checks.",
                thinking: "",
                status: "done",
                revision: 1,
                mentions: [],
                rootMessageId: "msg-1",
                replyToId: "msg-1",
                data: {},
                createdAt: minsAgo(5),
                updatedAt: minsAgo(5),
              },
            ],
          },
          members: [],
        },
        revisions: {},
        version: 0,
      },
      "conversations.conv-design": {
        sections: {
          info: convDesign,
          timeline: { messages: [] },
          members: [],
        },
        revisions: {},
        version: 0,
      },
      "tasks.task-811": {
        sections: {
          task: makeDetail(task811, "Rebase branch onto origin/main."),
          activity: emptyActivity,
        },
        revisions: {},
        version: 0,
      },
      "tasks.task-812": {
        sections: {
          task: makeDetail(task812, "Verify contrast on active focus ring."),
          activity: emptyActivity,
        },
        revisions: {},
        version: 0,
      },
      "tasks.task-810": {
        sections: {
          task: makeDetail(task810, "Upgrade nsh-file-dialogs package."),
          activity: emptyActivity,
        },
        revisions: {},
        version: 0,
      },
      "tasks.task-814": {
        sections: {
          task: makeDetail(
            task814,
            "Check Windows signing verification failure.",
          ),
          activity: emptyActivity,
        },
        revisions: {},
        version: 0,
      },
    },
  }));

  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>() => ({ ok: true }) as unknown as T;

  const resolvedTheme = () => (theme() === "system" ? colorScheme() : theme());
  const c = () => palette(resolvedTheme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <SavedHosts.Provider value={savedHosts}>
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
        </SavedHosts.Provider>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
