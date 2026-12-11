import type {
  AgentView,
  ArtifactView,
  BoardTaskView,
  ConversationSummary,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, View } from "nsh";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { createHost, Host } from "../../src/services/host";
import { NextText } from "../../src/next/ui";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

function Fixture() {
  const host = createHost();
  const lastAction = signal("none");

  const conv: ConversationSummary = {
    id: "conv-1",
    projectId: "proj-1",
    kind: "group",
    name: "nshvm",
    archived: false,
    stewardId: "neon",
    participants: [
      {
        agentId: "neon",
        sessionId: "sess-neon",
        lastSeq: 8,
        status: "idle",
      },
      {
        agentId: "gold",
        sessionId: "sess-gold",
        lastSeq: 8,
        status: "idle",
      },
    ],
    lastSeq: 8,
    readSeq: 8,
    unread: 0,
    preview: "Ready",
    lastMessageAt: now,
    createdAt: now - 60_000,
    updatedAt: now,
  };

  const messages: MessageView[] = [
    {
      id: "m-user",
      conversationId: "conv-1",
      seq: 1,
      author: "user",
      agentId: null,
      kind: "message",
      text: "Please draft the follow-up tasks and link the spec.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["neon"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 40_000,
      updatedAt: now - 40_000,
    },
    {
      id: "m-neon-text",
      conversationId: "conv-1",
      seq: 2,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "Here are the drafted tasks and the linked spec:",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user",
      replyToId: "m-user",
      data: {},
      createdAt: now - 30_000,
      updatedAt: now - 30_000,
    },
    {
      id: "m-neon-draft-1",
      conversationId: "conv-1",
      seq: 3,
      author: "agent",
      agentId: "neon",
      kind: "task_draft",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user",
      replyToId: "m-user",
      data: {
        title: "Fold consecutive drafts",
        description: "Group same-agent cards into tail tray",
        assignee: "neon",
        status: "todo",
      },
      createdAt: now - 29_000,
      updatedAt: now - 29_000,
    },
    {
      id: "m-neon-draft-2",
      conversationId: "conv-1",
      seq: 4,
      author: "agent",
      agentId: "neon",
      kind: "task_draft",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user",
      replyToId: "m-user",
      data: {
        title: "Add unit tests for grouping",
        description: "Cover mixed cards and author boundaries",
        assignee: "neon",
        status: "todo",
      },
      createdAt: now - 28_000,
      updatedAt: now - 28_000,
    },
    {
      id: "m-neon-card",
      conversationId: "conv-1",
      seq: 5,
      author: "agent",
      agentId: "neon",
      kind: "task_card",
      text: "Confirmed task card",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user",
      replyToId: "m-user",
      data: { taskId: "task-838" },
      createdAt: now - 27_000,
      updatedAt: now - 27_000,
    },
    {
      id: "m-neon-artifact",
      conversationId: "conv-1",
      seq: 6,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user",
      replyToId: "m-user",
      data: {
        artifacts: [
          {
            id: "ref-1",
            artifactId: "art-73",
            title: "Concept v73 Spec",
            version: 73,
          },
        ],
      },
      createdAt: now - 26_000,
      updatedAt: now - 26_000,
    },
    {
      id: "m-gold-draft-1",
      conversationId: "conv-1",
      seq: 7,
      author: "agent",
      agentId: "gold",
      kind: "task_draft",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user",
      replyToId: "m-user",
      data: {
        title: "Standalone Gold Draft A",
        description: "Verify standalone grouping",
        assignee: "gold",
        status: "todo",
      },
      createdAt: now - 20_000,
      updatedAt: now - 20_000,
    },
    {
      id: "m-gold-draft-2",
      conversationId: "conv-1",
      seq: 8,
      author: "agent",
      agentId: "gold",
      kind: "task_draft",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user",
      replyToId: "m-user",
      data: {
        title: "Standalone Gold Draft B",
        description: "Verify side-by-side tray",
        assignee: "gold",
        status: "todo",
      },
      createdAt: now - 19_000,
      updatedAt: now - 19_000,
    },
  ];

  const agents = [
    {
      id: "neon",
      name: "Neon",
      model: "claude-sonnet-4",
    },
    {
      id: "gold",
      name: "Gold",
      model: "claude-sonnet-4",
    },
  ] as unknown as AgentView[];

  const tasks: BoardTaskView[] = [
    {
      id: "task-838",
      number: 838,
      title: "Share chat timeline filtering",
      status: "in_review",
      createdBy: { kind: "agent", agentId: "neon" },
      assigneeAgentId: "neon",
      conversationId: "conv-1",
      runStatus: null,
      runStartedAt: null,
      comments: 0,
      createdAt: now - 50_000,
      updatedAt: now - 27_000,
    },
  ];

  const artifacts = [
    {
      id: "art-73",
      title: "Concept v73 Spec",
      kind: "markdown",
      conversationId: "conv-1",
      publisherAgentId: "neon",
      taskId: null,
      versions: [
        {
          number: 73,
          kind: "markdown",
          viewer: "markdown",
          files: [],
          bytes: 32,
          entry: "index.md",
          createdAt: now - 26_000,
        },
      ],
      createdAt: now - 26_000,
      updatedAt: now - 26_000,
    },
  ] as unknown as ArtifactView[];

  const members: MemberView[] = conv.participants;

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv]),
      agents: list(agents),
      tasks: list(tasks),
      artifacts: list(artifacts),
      machines: list([]),
      "conversations.conv-1": {
        sections: {
          info: {
            id: "conv-1",
            kind: "group",
            name: "nshvm",
            archived: false,
            stewardId: "neon",
          },
          timeline: {
            messages,
            held: [],
            hasMore: false,
          },
          members: list(members),
        },
        revisions: {},
        version: 1,
      },
    },
  }));

  host.call = (async (ns: string, method: string, args: unknown) => {
    const record = (args ?? {}) as Record<string, unknown>;
    if (ns === "tasks" && method === "confirmDraft") {
      lastAction.set(`confirm:${String(record.messageId)}`);
      return {};
    }
    if (ns === "tasks" && method === "discardDraft") {
      lastAction.set(`discard:${String(record.messageId)}`);
      return {};
    }
    if (ns === "artifacts" && method === "read") {
      return { content: "# Concept v73\n\nHorizontal tray spec." };
    }
    if (ns === "tasks" && method === "get") {
      return { task: tasks[0], events: [] };
    }
    return {};
  }) as typeof host.call;

  const c = () => palette(colorScheme());

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1, height: "100%" }}>
          <If when={lastAction() !== "none"}>
            <View testID="last-action">
              <NextText variant="caption" tone="muted">
                {lastAction()}
              </NextText>
            </View>
          </If>
          <NextChatPage conversationId="conv-1" onNavigateCaptain={() => {}} />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
