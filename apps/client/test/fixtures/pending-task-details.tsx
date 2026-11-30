import type {
  BoardTaskView,
  ConversationSummary,
  InteractionView,
} from "@eta/client-contracts";
import { mount, View } from "nsh";
import { grow, Screen } from "../../src/components";
import { Pending } from "../../src/pages/chat/pending";
import { createHost, Host } from "../../src/services/host";

const now = Date.now();

const conversations: ConversationSummary[] = [
  {
    id: "c1",
    projectId: "p1",
    kind: "group",
    name: "Release coordination",
    archived: false,
    stewardId: null,
    participants: [],
    lastSeq: 0,
    readSeq: 0,
    unread: 0,
    preview: "",
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
  },
];

/** One task that waits for a decision, one that waits for a review. */
const tasks: BoardTaskView[] = [
  {
    id: "t1",
    number: 12,
    title: "Decide the blocked release",
    status: "blocked",
    createdBy: { kind: "agent", agentId: "ada" },
    assigneeAgentId: "ada",
    conversationId: "c1",
    waitingOn: [
      {
        taskId: "t0",
        number: 11,
        title: "The old plan",
        status: "cancelled",
        state: "cancelled",
        via: null,
      },
    ],
    runStatus: null,
    comments: 0,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "t2",
    number: 13,
    title: "Check the review",
    status: "in_review",
    createdBy: { kind: "agent", agentId: "ada" },
    assigneeAgentId: "ada",
    conversationId: null,
    runStatus: "completed",
    comments: 0,
    createdAt: now,
    updatedAt: now,
  },
];

/** A question whose agent and conversation the host no longer knows. */
const inbox: InteractionView[] = [
  {
    id: "q1",
    sessionId: "s1",
    questionId: "qi1",
    agentId: "gone",
    conversationId: "missing",
    replyId: null,
    prompt: "Approve the phone copy?",
    options: ["Approve", "Hold"],
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  },
];

function Fixture() {
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    version: 1,
    revisions: {},
    sections: { list: items },
  });
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: list([]),
      conversations: list(conversations),
      inbox: list(inbox),
      tasks: list(tasks),
      captain: { version: 1, revisions: {}, sections: { operations: [] } },
      routines: list([]),
    },
  }));
  const noop = () => {};
  return (
    <Screen.Provider value={() => "phone"}>
      <Host.Provider value={host}>
        <View style={{ flex: 1 }}>
          <View testID="pending-root" style={grow}>
            <Pending
              layout="phone"
              onTask={noop}
              onRoutines={noop}
              onConversation={noop}
            />
          </View>
        </View>
      </Host.Provider>
    </Screen.Provider>
  );
}

mount(() => <Fixture />);
