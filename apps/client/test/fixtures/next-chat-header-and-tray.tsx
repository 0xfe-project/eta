import type {
  AgentView,
  ArtifactView,
  BoardTaskView,
  CaptainIdentitySection,
  ConversationSummary,
  MachineView,
  MemberView,
  MessageView,
  ProjectView,
} from "@eta/client-contracts";
import { colorScheme, host as nshHost, mount, signal, View } from "nsh";
import { NextChatHeader } from "../../src/next/pages/chat/chat-header";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const twoMinsAgo = now - 2 * 60_000;
const yesterday = now - 26 * 60 * 60_000;

function Fixture() {
  const host = createHost();
  const mode = signal<
    "header-cases" | "group-chat" | "captain-chat" | "mixed-tray"
  >("group-chat");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const groupConv: ConversationSummary = {
    id: "conv-eta",
    projectId: "proj-linux",
    kind: "group",
    name: "eta",
    archived: false,
    stewardId: "neon",
    participants: [
      {
        agentId: "neon",
        sessionId: "sess-neon",
        lastSeq: 2,
        status: "idle",
      },
    ],
    lastSeq: 2,
    readSeq: 2,
    unread: 0,
    preview: "Artifacts ready",
    lastMessageAt: twoMinsAgo,
    createdAt: yesterday,
    updatedAt: twoMinsAgo,
  };

  const captainConv: ConversationSummary = {
    id: "captain-chat",
    projectId: "proj-captain",
    kind: "captain",
    name: "Captain",
    archived: false,
    stewardId: "captain",
    participants: [
      {
        agentId: "captain",
        sessionId: "sess-captain",
        lastSeq: 1,
        status: "idle",
      },
    ],
    lastSeq: 1,
    readSeq: 1,
    unread: 0,
    preview: "Ready",
    lastMessageAt: twoMinsAgo,
    createdAt: yesterday,
    updatedAt: twoMinsAgo,
  };

  const artifacts: ArtifactView[] = [
    {
      id: "art-1",
      title: "Artifact One",
      conversationId: "conv-eta",
      taskId: null,
      publisherAgentId: "neon",
      versions: [
        { number: 1, createdAt: twoMinsAgo, size: 1200, viewer: "html" },
      ],
      createdAt: yesterday,
      updatedAt: twoMinsAgo,
    } as unknown as ArtifactView,
    {
      id: "art-2",
      title: "Artifact Two",
      conversationId: "conv-eta",
      taskId: null,
      publisherAgentId: "neon",
      versions: [
        { number: 2, createdAt: twoMinsAgo, size: 1400, viewer: "html" },
      ],
      createdAt: yesterday,
      updatedAt: twoMinsAgo,
    } as unknown as ArtifactView,
    {
      id: "art-3",
      title: "Artifact Three",
      conversationId: "conv-eta",
      taskId: null,
      publisherAgentId: "neon",
      versions: [
        { number: 3, createdAt: twoMinsAgo, size: 1600, viewer: "html" },
      ],
      createdAt: yesterday,
      updatedAt: twoMinsAgo,
    } as unknown as ArtifactView,
    {
      id: "art-4",
      title: "Artifact Four",
      conversationId: "conv-eta",
      taskId: null,
      publisherAgentId: "neon",
      versions: [
        { number: 4, createdAt: twoMinsAgo, size: 1800, viewer: "html" },
      ],
      createdAt: yesterday,
      updatedAt: twoMinsAgo,
    } as unknown as ArtifactView,
  ];

  const groupMessages: MessageView[] = [
    {
      id: "m-user-1",
      conversationId: "conv-eta",
      seq: 1,
      author: "user",
      agentId: null,
      kind: "message",
      text: "Publish four artifacts under one message.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["neon"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: twoMinsAgo - 10_000,
      updatedAt: twoMinsAgo - 10_000,
    },
    {
      id: "m-agent-2",
      conversationId: "conv-eta",
      seq: 2,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "Published 4 artifacts in a horizontal tray.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user-1",
      replyToId: "m-user-1",
      data: {
        artifacts: artifacts.map((art, index) => ({
          id: `ref-${index + 1}`,
          artifactId: art.id,
          title: art.title,
          version: index + 1,
        })),
      },
      createdAt: twoMinsAgo,
      updatedAt: twoMinsAgo,
    },
  ];

  const mixedConv: ConversationSummary = {
    id: "conv-mixed",
    projectId: "proj-linux",
    kind: "group",
    name: "eta-mixed",
    archived: false,
    stewardId: "neon",
    participants: [
      {
        agentId: "neon",
        sessionId: "sess-neon",
        lastSeq: 3,
        status: "idle",
      },
    ],
    lastSeq: 3,
    readSeq: 3,
    unread: 0,
    preview: "Artifact and task attached",
    lastMessageAt: twoMinsAgo,
    createdAt: yesterday,
    updatedAt: twoMinsAgo,
  };

  const mixedTask: BoardTaskView = {
    id: "task-1063",
    number: 1063,
    title: "Calm tile hover feedback",
    status: "in_progress",
    createdBy: { kind: "agent", agentId: "neon" },
    assigneeAgentId: "neon",
    conversationId: "conv-mixed",
    runStatus: null,
    comments: 0,
    createdAt: yesterday,
    updatedAt: twoMinsAgo,
  };

  const mixedMessages: MessageView[] = [
    {
      id: "m-mix-1",
      conversationId: "conv-mixed",
      seq: 1,
      author: "user",
      agentId: null,
      kind: "message",
      text: "Attach an artifact and a confirmed task.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["neon"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: twoMinsAgo - 10_000,
      updatedAt: twoMinsAgo - 10_000,
    },
    {
      id: "m-mix-2",
      conversationId: "conv-mixed",
      seq: 2,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "Attached artifact and confirmed task.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-mix-1",
      replyToId: "m-mix-1",
      data: {
        artifacts: [
          {
            id: "ref-mix-1",
            artifactId: "art-1",
            title: "Artifact One",
            version: 1,
          },
        ],
      },
      createdAt: twoMinsAgo - 5_000,
      updatedAt: twoMinsAgo - 5_000,
    },
    {
      id: "m-mix-3",
      conversationId: "conv-mixed",
      seq: 3,
      author: "agent",
      agentId: "neon",
      kind: "task_card",
      text: "Confirmed task",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-mix-1",
      replyToId: "m-mix-1",
      data: { taskId: "task-1063" },
      createdAt: twoMinsAgo,
      updatedAt: twoMinsAgo,
    },
  ];

  const captainMessages: MessageView[] = [
    {
      id: "m-cap-1",
      conversationId: "captain-chat",
      seq: 1,
      author: "captain",
      agentId: "captain",
      kind: "message",
      text: "Standing by.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: twoMinsAgo,
      updatedAt: twoMinsAgo,
    },
  ];

  const projects: ProjectView[] = [
    {
      id: "proj-linux",
      machineId: "m-1",
      path: "/home/akrc/Developer/eta",
      display: "/home/akrc/Developer/eta",
      name: "eta",
      kind: "project",
      ownerAgentId: null,
      archived: false,
      createdAt: yesterday,
      updatedAt: yesterday,
    },
    {
      id: "proj-captain",
      machineId: "m-1",
      path: "/home/akrc/.eta/captain",
      display: "~/.eta/captain",
      name: "Captain",
      kind: "agent_home",
      ownerAgentId: "captain",
      archived: false,
      createdAt: yesterday,
      updatedAt: yesterday,
    },
  ];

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
        home: "/home/akrc/.eta/captain",
        model: "fake:model",
        conversationId: "captain-chat",
        createdAt: yesterday,
        conversation: captainConv,
      },
    },
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([groupConv, mixedConv]),
      "conversations.conv-eta": {
        sections: {
          timeline: { messages: groupMessages, hasMore: false },
          members: list<MemberView>(groupConv.participants),
          info: {
            id: "conv-eta",
            kind: "group",
            name: "eta",
            projectId: "proj-linux",
            archived: false,
          },
        },
        revisions: {},
        version: 0,
      },
      "conversations.conv-mixed": {
        sections: {
          timeline: { messages: mixedMessages, hasMore: false },
          members: list<MemberView>(mixedConv.participants),
          info: {
            id: "conv-mixed",
            kind: "group",
            name: "eta-mixed",
            projectId: "proj-linux",
            archived: false,
          },
        },
        revisions: {},
        version: 0,
      },
      "conversations.captain-chat": {
        sections: {
          timeline: { messages: captainMessages, hasMore: false },
          members: list<MemberView>(captainConv.participants),
          info: {
            id: "captain-chat",
            kind: "captain",
            name: "Captain",
            projectId: "proj-captain",
            archived: false,
          },
        },
        revisions: {},
        version: 0,
      },
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        { id: "neon", name: "Neon" } as AgentView,
      ]),
      projects: list(projects),
      machines: list([machine]),
      tasks: list([mixedTask]),
      artifacts: list(artifacts),
      inbox: list([]),
      captain: { ...captainIdentity, revisions: {}, version: 0 },
    },
  }));

  nshHost.on("mode-header-cases", () => mode.set("header-cases"));
  nshHost.on("mode-group", () => mode.set("group-chat"));
  nshHost.on("mode-captain", () => mode.set("captain-chat"));
  nshHost.on("mode-mixed-tray", () => mode.set("mixed-tray"));

  const c = () => palette(colorScheme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <If when={mode() === "header-cases"}>
          <View style={{ flex: 1, padding: 16, gap: 12 }}>
            <View testID="hdr-linux">
              <NextChatHeader
                title="Linux Chat"
                projectPath="/home/akrc/Developer/eta"
              />
            </View>
            <View testID="hdr-macos">
              <NextChatHeader
                title="macOS Chat"
                projectPath="/Users/alice/repo"
              />
            </View>
            <View testID="hdr-win">
              <NextChatHeader
                title="Windows Chat"
                projectPath={"C:\\Users\\alice\\repo"}
              />
            </View>
            <View testID="hdr-captain">
              <NextChatHeader
                title="Captain"
                projectPath="/home/akrc/.eta/captain"
                isCaptain
              />
            </View>
          </View>
        </If>

        <If when={mode() === "group-chat"}>
          <NextChatPage
            conversationId="conv-eta"
            chatWidth="standard"
            onNavigateCaptain={() => mode.set("captain-chat")}
          />
        </If>

        <If when={mode() === "captain-chat"}>
          <NextChatPage
            conversationId="captain-chat"
            chatWidth="standard"
            onNavigateCaptain={() => mode.set("captain-chat")}
          />
        </If>

        <If when={mode() === "mixed-tray"}>
          <NextChatPage
            conversationId="conv-mixed"
            chatWidth="standard"
            onNavigateCaptain={() => mode.set("captain-chat")}
          />
        </If>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
