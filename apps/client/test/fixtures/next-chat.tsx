import type {
  AgentView,
  ArtifactView,
  BoardTaskDetail,
  BoardTaskView,
  CaptainIdentitySection,
  ContextReading,
  ConversationSummary,
  MachineView,
  MemberView,
  MessageView,
  ProjectView,
  StoredTask,
  TaskActivityView,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { mount, signal } from "nsh";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const twoMinsAgo = now - 2 * 60 * 1000;
const yesterday = now - 26 * 60 * 60 * 1000;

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
        lastSeq: 3,
        status: "working",
      },
      { agentId: "gold", sessionId: "sess-gold", lastSeq: 2, status: "idle" },
    ],
    lastSeq: 3,
    readSeq: 3,
    unread: 0,
    preview: "Phase 1 ready",
    lastMessageAt: twoMinsAgo,
    createdAt: yesterday,
    updatedAt: twoMinsAgo,
  };

  const messages = [
    {
      id: "m1",
      conversationId: "conv-eta",
      seq: 1,
      author: "user",
      agentId: null,
      kind: "message",
      text: "Implement the desktop Chat page and 5 right-sidebar tabs.",
      data: {},
      createdAt: twoMinsAgo - 60_000,
    },
    {
      id: "m2",
      conversationId: "conv-eta",
      seq: 2,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "### Summary\n\nDone — **built** the `Chat` column with @Neon:\n\n- Attachment cards\n- All 5 sidebar tabs\n\n> Swiss typography\n\n```ts\nconst ready = true;\n```",
      data: {
        activity: [
          {
            type: "tool",
            id: "t1",
            name: "read_file",
            input: {},
            status: "completed",
          },
          {
            type: "tool",
            id: "t2",
            name: "typecheck",
            input: {},
            status: "completed",
          },
        ],
        artifacts: [
          {
            id: "ref-1",
            artifactId: "art-1",
            title: "Swiss Redesign Prototype",
            version: 73,
          },
        ],
      },
      createdAt: twoMinsAgo,
    },
    {
      id: "m3",
      conversationId: "conv-eta",
      seq: 3,
      author: "agent",
      agentId: "gold",
      kind: "task_draft",
      text: "",
      data: {
        title: "Polish dark mode shadows",
        description: "Verify surface contrast in dark theme",
        assignee: "gold",
        status: "todo",
      },
      createdAt: now - 30_000,
    },
  ] as unknown as MessageView[];

  const members: MemberView[] = [
    {
      agentId: "neon",
      sessionId: "sess-neon",
      status: "working",
      lastSeq: 3,
    },
    {
      agentId: "gold",
      sessionId: "sess-gold",
      status: "idle",
      lastSeq: 2,
    },
  ];

  const task1: BoardTaskView = {
    id: "task-817",
    number: 817,
    title: "Next UI Phase 1: Desktop Chat",
    status: "in_progress",
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "neon",
    conversationId: "conv-eta",
    runStatus: "running",
    runStartedAt: twoMinsAgo,
    comments: 1,
    createdAt: yesterday,
    updatedAt: twoMinsAgo,
  };

  const task2: BoardTaskView = {
    id: "task-816",
    number: 816,
    title: "Next UI Phase 0: Core primitives",
    status: "done",
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "gold",
    conversationId: "conv-eta",
    runStatus: null,
    comments: 0,
    createdAt: yesterday,
    updatedAt: yesterday,
  };

  const task1Detail = {
    ...task1,
    description: "Build desktop chat column and 5 right-sidebar tabs.",
    projectId: "proj-1",
    runs: [],
    artifacts: [],
  } as unknown as BoardTaskDetail;

  const task1Activity: TaskActivityView[] = [
    {
      id: "ev-1",
      kind: "comment",
      runId: null,
      actor: { kind: "agent", agentId: "neon" },
      body: "Started implementing Chat page.",
      data: {},
      createdAt: twoMinsAgo,
    },
    {
      id: "ev-artifact-1",
      kind: "artifact",
      runId: null,
      actor: { kind: "agent", agentId: "neon" },
      body: null,
      data: {
        artifactId: "art-1",
        title: "Swiss Redesign Prototype",
        version: 73,
      },
      createdAt: twoMinsAgo + 1000,
    },
  ];

  const artifacts: ArtifactView[] = [
    {
      id: "art-1",
      title: "Swiss Redesign Prototype",
      conversationId: "conv-eta",
      taskId: "task-817",
      publisherAgentId: "neon",
      versions: [
        {
          number: 73,
          kind: "html",
          viewer: "iframe",
          files: 1,
          bytes: 268_000,
          createdAt: twoMinsAgo,
          size: 268_000,
          archiveUrl: "/artifacts/art-1/v73.zip",
          shareUrl: null,
          sharedAt: null,
        },
      ],
      createdAt: yesterday,
      updatedAt: twoMinsAgo,
    } as unknown as ArtifactView,
    {
      id: "art-2",
      title: "Architecture Notes",
      conversationId: "conv-eta",
      taskId: null,
      publisherAgentId: "gold",
      versions: [
        {
          number: 2,
          createdAt: yesterday,
          size: 4200,
          viewer: "markdown",
        },
      ],
      createdAt: yesterday,
      updatedAt: yesterday,
    } as unknown as ArtifactView,
  ];

  const project: ProjectView = {
    id: "proj-1",
    name: "eta",
    path: "~/Developer/eta",
    machineId: "m-1",
    createdAt: yesterday,
  } as ProjectView;

  const machine: MachineView = {
    id: "m-1",
    name: "mac-studio",
    kind: "primary",
    status: "online",
  } as MachineView;

  const captainIdentity: { sections: { identity: CaptainIdentitySection } } = {
    sections: {
      identity: {
        agentId: "captain",
        name: "Captain",
        home: "/home/captain",
        model: "fake:model",
        conversationId: "captain-chat",
        createdAt: yesterday,
        conversation: {
          ...conv,
          id: "captain-chat",
          name: "Captain",
          kind: "captain",
          lastMessageAt: twoMinsAgo,
        },
      },
    },
  };

  const neonContext: ContextReading = {
    session: "sess-neon",
    runId: "run-1",
    model: "gemini-4-neon",
    used: 48_000,
    window: 128_000,
    source: "oar",
    observation: "live",
    observedAt: twoMinsAgo,
    compactedAt: null,
    reason: null,
  };

  const neonSteps: StoredTask[] = [
    {
      id: "s1",
      content: "Extract shared logic",
      status: "completed",
    },
    {
      id: "s2",
      content: "Build right sidebar tabs",
      status: "in_progress",
    },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv]),
      "conversations.conv-eta": {
        sections: {
          timeline: { messages, hasMore: false },
          members,
          info: {
            id: "conv-eta",
            kind: "group",
            name: "eta",
            projectId: "proj-1",
            archived: false,
          },
        },
        revisions: {},
        version: 0,
      },
      "sessions.sess-neon": {
        sections: {
          context: neonContext,
          tasks: neonSteps,
          rate: { tokensPerSec: 64 },
        },
        revisions: {},
        version: 0,
      },
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        { id: "neon", name: "Neon" } as AgentView,
        { id: "gold", name: "Gold" } as AgentView,
        { id: "fable", name: "Fable", runtime: "eta" } as AgentView,
      ]),
      projects: list([project]),
      machines: list([machine]),
      tasks: list([task1, task2]),
      "tasks.task-817": {
        sections: {
          detail: task1Detail,
          activity: task1Activity,
        },
        revisions: {},
        version: 0,
      },
      artifacts: list(artifacts),
      inbox: list([]),
      captain: { ...captainIdentity, revisions: {}, version: 0 },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });

  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (target === "projects" && action === "directory") {
      const dir = (args as { path?: string } | undefined)?.path ?? "";
      if (!dir) {
        return {
          path: "",
          entries: [
            { name: "apps", kind: "directory" },
            { name: "package.json", kind: "file" },
          ],
        } as T;
      }
      if (dir === "apps") {
        return {
          path: "apps",
          entries: [{ name: "chat-page.tsx", kind: "file" }],
        } as T;
      }
    }
    if (target === "projects" && action === "readFile") {
      const path = (args as { path: string }).path;
      return {
        kind: "text",
        path,
        text: "export function NextChatPage() {\n  return null;\n}",
        size: 52,
        truncated: false,
      } as T;
    }
    if (target === "artifacts" && action === "preview") {
      return {
        url: "/preview/art-1/v73",
      } as T;
    }
    return {} as T;
  };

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
