import type {
  AgentView,
  BoardTaskView,
  ConversationSummary,
  InteractionView,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { mount, Storage, View, windowSize } from "nsh";
import { Workspace } from "../../src/app/workspace";
import { createHost, Host } from "../../src/services/host";

// The whole workspace against a host whose inbox carries questions waiting for the user: the
// desktop navigation (and the tablet rail) should surface them the way the phone tabs do. The
// `mode` starts with two pending questions; tests can answer them through the host's state so the
// navigation badge is observed clearing on the same mounted workspace.

const agentTemplate: Omit<AgentView, "id" | "name" | "systemRole"> = {
  instructions: "",
  persona: "",
  model: "claude-sonnet",
  runtime: "eta",
  thinkingLevel: null,
  machineId: null,
  plugins: [],
  skippedPlugins: [],
  avatarSeed: null,
  avatarSeeds: [],
  home: "",
  homeProjectId: "p1",
  status: "idle",
  createdAt: 0,
  updatedAt: 0,
};

const agents: AgentView[] = [
  { ...agentTemplate, id: "ada", name: "Ada", systemRole: null },
  { ...agentTemplate, id: "captain", name: "Captain", systemRole: "captain" },
];

const group: ConversationSummary = {
  id: "group",
  projectId: "project",
  kind: "group",
  name: "Website redesign",
  archived: false,
  stewardId: null,
  participants: [],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: 0,
  updatedAt: 0,
};

const inbox: InteractionView[] = [
  {
    id: "q1",
    sessionId: "s1",
    questionId: "qi1",
    agentId: "ada",
    conversationId: "group",
    replyId: null,
    prompt: "Confirm deploying the updated mobile row layout?",
    options: ["Approve", "Hold"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: "q2",
    sessionId: "s2",
    questionId: "qi2",
    agentId: "ada",
    conversationId: "group",
    replyId: null,
    prompt: "Select the target locale bundle for the release checks",
    options: ["en-US", "zh-CN"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: 2,
    updatedAt: 2,
  },
];

const task: BoardTaskView = {
  id: "t1",
  number: 481,
  title: "Keep phone list timestamps on a single line",
  status: "in_review",
  createdBy: { kind: "agent", agentId: "ada" },
  assigneeAgentId: "ada",
  conversationId: "group",
  runStatus: "completed",
  comments: 0,
  createdAt: 3,
  updatedAt: 3,
};

function Fixture(props: { mode: string }) {
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });
  const answer = () =>
    host.state.update((state) => ({
      ...state,
      targets: {
        ...state.targets,
        inbox: list([]),
      },
    }));
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: list(agents),
      projects: list([]),
      conversations: list([group]),
      "conversations.group": {
        sections: { timeline: { messages: [], hasMore: false, held: [] } },
        revisions: {},
        version: 0,
      },
      inbox: list(inbox),
      tasks: list([task]),
      captain: { sections: { operations: [] }, revisions: {}, version: 0 },
      routines: list([]),
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  const layout = (): Layout =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <View
          role="button"
          accessibilityLabel="Answer pending questions"
          onPress={answer}
          style={{ width: 1, height: 1 }}
        />
        <Workspace
          layout={layout()}
          theme="light"
          onTheme={noop}
          paletteId="default"
          onPalette={noop}
          flavor="mocha"
          onFlavor={noop}
          chatWidth="wide"
          onChatWidth={noop}
          chatRail={false}
          onChatRail={noop}
          onFonts={noop}
          onConnect={noop}
        />
      </View>
    </Host.Provider>
  );
}
void Storage.getItem("mode").then((mode) =>
  mount(() => <Fixture mode={mode ?? "waiting"} />),
);
