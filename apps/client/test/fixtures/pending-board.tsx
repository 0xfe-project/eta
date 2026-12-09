import type {
  BoardTaskView,
  CaptainOperationView,
  InteractionView,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { mount, Storage, View, windowSize } from "nsh";
import { Pending } from "../../src/pages/chat/pending";
import { createHost, Host } from "../../src/services/host";

// The Pending page as a page (not a conversation's panel): two questions, a proposal from Captain
// and a task in review. Answering a question or deciding the proposal takes it off the host's
// lists, as the host does; a task accepted as done leaves the review list. Storage `focus` is the
// item the page opens at, as a link from a conversation gives it.

const minute = 60_000;
const now = Date.now();

function question(
  id: string,
  prompt: string,
  options: string[],
  at: number,
): InteractionView {
  return {
    id,
    sessionId: `s-${id}`,
    questionId: `c-${id}`,
    agentId: "ada",
    conversationId: "group",
    replyId: null,
    prompt,
    options,
    multi: false,
    status: "pending",
    answer: null,
    revision: 1,
    createdAt: at,
    updatedAt: at,
  };
}

const proposal = {
  id: "op1",
  kind: "create_routine",
  status: "pending",
  requiresApproval: true,
  payload: {
    name: "Daily CI check",
    scheduleText: "Every day at 09:00",
    brief: "Look at main's CI",
    originConversationId: "group",
  },
  createdAt: now - 20 * minute,
  updatedAt: now - 20 * minute,
} as unknown as CaptainOperationView;

const review = {
  id: "t1",
  number: 769,
  title: "Quick fix: background tasks",
  status: "in_review",
  createdBy: { kind: "agent", agentId: "ada" },
  assigneeAgentId: null,
  conversationId: "group",
  runStatus: "succeeded",
  comments: 0,
  createdAt: now - 90 * minute,
  updatedAt: now - 10 * minute,
} as unknown as BoardTaskView;

function layoutOf(width: number): Layout {
  return width >= 1200 ? "desktop" : width >= 700 ? "tablet" : "phone";
}

function Fixture(props: { focus?: string }) {
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    version: 1,
    revisions: {},
    sections: { list: items },
  });
  const inbox = [
    question(
      "q1",
      "Which colour for the button?",
      ["Red", "Blue"],
      now - 30 * minute,
    ),
    question(
      "q2",
      "Ship rc.9 to production?",
      ["Now", "Tonight"],
      now - 5 * minute,
    ),
  ];
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: list([{ id: "ada", name: "Ada" }]),
      conversations: list([
        {
          id: "group",
          projectId: "project",
          kind: "group",
          name: "Design",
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
        },
      ]),
      inbox: list(inbox),
      tasks: list([review]),
      captain: {
        version: 1,
        revisions: {},
        sections: { operations: [proposal] },
      },
    },
  }));
  const drop = (target: string, section: string, id: string) =>
    host.state.update((state) => {
      const current = state.targets[target]!;
      const items = current.sections[section] as { id: string }[];
      return {
        ...state,
        targets: {
          ...state.targets,
          [target]: {
            ...current,
            sections: {
              ...current.sections,
              [section]: items.filter((item) => item.id !== id),
            },
          },
        },
      };
    });
  host.call = ((target: string, action: string, args?: unknown) => {
    const payload = args as Record<string, string>;
    if (target === "inbox" && action === "answer")
      drop("inbox", "list", payload.id!);
    if (target === "captain" && action === "decideOperation")
      drop("captain", "operations", payload.operationId!);
    if (target === "tasks" && action === "update")
      drop("tasks", "list", payload.taskId!);
    return Promise.resolve({ ok: true } as never);
  }) as typeof host.call;
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Pending layout={layoutOf(windowSize().width)} focus={props.focus} />
      </View>
    </Host.Provider>
  );
}

void Storage.getItem("focus").then((focus) =>
  mount(() => <Fixture focus={focus ?? undefined} />),
);
