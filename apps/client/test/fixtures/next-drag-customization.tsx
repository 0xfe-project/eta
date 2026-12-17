import type {
  AgentView,
  ArtifactView,
  BoardTaskView,
  CaptainIdentitySection,
  ConversationSummary,
  InteractionView,
  MachineView,
  MemberView,
  MessageView,
  ProjectView,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { mount, signal } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const twoMinsAgo = now - 2 * 60 * 1000;
const yesterday = now - 26 * 60 * 60 * 1000;

function Fixture() {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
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
      { agentId: "gold", sessionId: "sess-gold", lastSeq: 2, status: "idle" },
    ],
    lastSeq: 2,
    readSeq: 2,
    unread: 0,
    preview: "Drag customization ready",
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
      text: "Customize the sidebar nav and right-sidebar tabs.",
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
      text: "Ready for drag and drop reordering.",
      data: {},
      createdAt: twoMinsAgo,
    },
  ] as unknown as MessageView[];

  const members: MemberView[] = [
    {
      agentId: "neon",
      sessionId: "sess-neon",
      status: "working",
      lastSeq: 2,
    },
    {
      agentId: "gold",
      sessionId: "sess-gold",
      status: "idle",
      lastSeq: 2,
    },
  ];

  const task1: BoardTaskView = {
    id: "task-995",
    number: 995,
    title: "Drag-and-drop customization",
    status: "in_progress",
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "neon",
    conversationId: "conv-eta",
    runStatus: "running",
    runStartedAt: twoMinsAgo,
    comments: 0,
    createdAt: yesterday,
    updatedAt: twoMinsAgo,
  };

  const artifacts: ArtifactView[] = [
    {
      id: "art-1",
      title: "Layout Order Spec",
      conversationId: "conv-eta",
      taskId: "task-995",
      publisherAgentId: "neon",
      versions: [
        {
          number: 1,
          createdAt: twoMinsAgo,
          size: 4200,
          viewer: "markdown",
        },
      ],
      createdAt: yesterday,
      updatedAt: twoMinsAgo,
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
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        { id: "neon", name: "Neon" } as AgentView,
        { id: "gold", name: "Gold" } as AgentView,
      ]),
      projects: list([project]),
      machines: list([machine]),
      tasks: list([task1]),
      artifacts: list(artifacts),
      inbox: list([
        { id: "i1", status: "pending" } as InteractionView,
        { id: "i2", status: "pending" } as InteractionView,
      ]),
      routines: list([]),
      plugins: list([]),
      captain: { ...captainIdentity, revisions: {}, version: 0 },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>(target: string, action: string) => {
    if (target === "projects" && action === "directory") {
      return {
        path: "",
        entries: [{ name: "apps", kind: "directory" }],
      } as T;
    }
    return {} as T;
  };

  const c = () => palette(theme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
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
    </Host.Provider>
  );
}

mount(() => <Fixture />);
