import type {
  AgentView,
  BoardTaskView,
  ConversationSummary,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import { mount, signal } from "nsh";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

function Fixture() {
  const host = createHost();
  const theme = signal<"light" | "dark">("light");

  const conv: ConversationSummary = {
    id: "conv-1",
    projectId: "proj-1",
    kind: "group",
    name: "Design",
    archived: false,
    stewardId: "neon",
    participants: [
      {
        agentId: "neon",
        sessionId: "sess-neon",
        lastSeq: 6,
        status: "idle",
      },
    ],
    lastSeq: 6,
    readSeq: 6,
    unread: 0,
    preview: "Ready",
    lastMessageAt: now,
    createdAt: now - 60_000,
    updatedAt: now,
  };

  const heldMessage: MessageView = {
    id: "m-held",
    conversationId: "conv-1",
    seq: 5,
    author: "user",
    agentId: null,
    kind: "message",
    text: "HELD_USER_MESSAGE_SHOULD_NOT_SHOW",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: ["neon"],
    rootMessageId: null,
    replyToId: null,
    data: { held: true },
    createdAt: now - 5_000,
    updatedAt: now - 5_000,
  };

  const messages: MessageView[] = [
    {
      id: "m-created",
      conversationId: "conv-1",
      seq: 1,
      author: "system",
      agentId: null,
      kind: "system",
      text: "Created by Captain.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: { event: "captain_created" },
      createdAt: now - 50_000,
      updatedAt: now - 50_000,
    },
    {
      id: "m-steward",
      conversationId: "conv-1",
      seq: 2,
      author: "system",
      agentId: null,
      kind: "system",
      text: "Neon is now the steward.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: { event: "steward", to: "neon" },
      createdAt: now - 40_000,
      updatedAt: now - 40_000,
    },
    {
      id: "m-outcome",
      conversationId: "conv-1",
      seq: 3,
      author: "system",
      agentId: null,
      kind: "message",
      text: "HIDDEN_CAPTAIN_OUTCOME_CONTEXT",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {
        captainOutcome: {
          operationId: "op-1",
          kind: "create_group",
          status: "confirmed",
        },
      },
      createdAt: now - 30_000,
      updatedAt: now - 30_000,
    },
    {
      id: "m-user",
      conversationId: "conv-1",
      seq: 4,
      author: "user",
      agentId: null,
      kind: "message",
      text: "Hello Neon",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 20_000,
      updatedAt: now - 20_000,
    },
    heldMessage,
    {
      id: "m-held-reply",
      conversationId: "conv-1",
      seq: 6,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "HELD_AGENT_REPLY_SHOULD_NOT_SHOW",
      thinking: "",
      status: "queued",
      revision: 1,
      mentions: [],
      rootMessageId: "m-held",
      replyToId: "m-held",
      data: {},
      createdAt: now - 4_000,
      updatedAt: now - 4_000,
    },
    {
      id: "m-draft-decided",
      conversationId: "conv-1",
      seq: 6.5,
      author: "system",
      agentId: null,
      kind: "system",
      text: "HIDDEN_TASK_DRAFT_DECIDED_SHOULD_NOT_SHOW",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: { event: "task_draft_decided", decision: "confirm" },
      createdAt: now - 2_000,
      updatedAt: now - 2_000,
    },
    {
      id: "m-agent",
      conversationId: "conv-1",
      seq: 7,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "Hi! Ready to help.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user",
      replyToId: "m-user",
      data: {
        activity: [
          {
            id: "call-create-task",
            name: "mcp__eta__create_task",
            input: { title: "Implement non-approval task cards" },
            output:
              'Created task #901 "Implement non-approval task cards", executed by Neon.',
            details: { id: "task-901", number: 901 },
            status: "completed",
          },
        ],
      },
      createdAt: now - 1_000,
      updatedAt: now - 1_000,
    },
    {
      id: "m-agent-task-card",
      conversationId: "conv-1",
      seq: 7.5,
      author: "agent",
      agentId: "neon",
      kind: "task_card",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user",
      replyToId: "m-user",
      data: { taskId: "task-901" },
      createdAt: now - 700,
      updatedAt: now - 700,
    },
    {
      id: "m-user-2",
      conversationId: "conv-1",
      seq: 8,
      author: "user",
      agentId: null,
      kind: "message",
      text: "Start turn 2",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["neon"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 500,
      updatedAt: now - 500,
    },
    {
      id: "m-agent-2-working",
      conversationId: "conv-1",
      seq: 9,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "",
      thinking: "",
      status: "working",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user-2",
      replyToId: "m-user-2",
      data: {},
      createdAt: now - 400,
      updatedAt: now - 400,
    },
    {
      id: "m-draft-turn-1",
      conversationId: "conv-1",
      seq: 10,
      author: "agent",
      agentId: "neon",
      kind: "task_draft",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {
        title: "Turn 1 Bound Draft",
        description: "Must stay on m-agent, not m-agent-2-working",
        assignee: "neon",
        status: "todo",
        turnMessageId: "m-agent",
      },
      createdAt: now - 300,
      updatedAt: now - 300,
    },
  ];

  const tasks: BoardTaskView[] = [
    {
      id: "task-901",
      number: 901,
      projectId: "proj-1",
      conversationId: "conv-1",
      title: "Implement non-approval task cards",
      description: "Render clean task cards under create_task messages.",
      status: "in_progress",
      runStatus: "idle",
      assigneeAgentId: "neon",
      createdBy: { kind: "agent", agentId: "neon" },
      comments: 0,
      dependsOn: [],
      createdAt: now - 1_000,
      updatedAt: now - 1_000,
    } as unknown as BoardTaskView,
  ];

  const members: MemberView[] = [
    {
      agentId: "neon",
      sessionId: "sess-neon",
      status: "idle",
      lastSeq: 7,
    },
  ];

  const agents: AgentView[] = [
    {
      id: "neon",
      name: "Neon",
    } as AgentView,
  ];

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
      "tasks.task-901": {
        sections: {
          task: {
            ...tasks[0],
            runs: [],
            subtasks: [],
            dependsOnDetails: [],
          },
          activity: [],
        },
        revisions: {},
        version: 1,
      },
      artifacts: list([]),
      machines: list([]),
      "conversations.conv-1": {
        sections: {
          info: {
            id: "conv-1",
            kind: "group",
            name: "Design",
            archived: false,
            stewardId: "neon",
          },
          timeline: {
            messages,
            held: [heldMessage],
            hasMore: false,
          },
          members: list(members),
        },
        revisions: {},
        version: 1,
      },
    },
  }));

  const c = () => palette(theme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <NextChatPage conversationId="conv-1" onNavigateCaptain={() => {}} />
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
