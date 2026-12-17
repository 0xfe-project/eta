import type {
  AgentView,
  CaptainOperationView,
  ConversationSummary,
  HistoryResult,
  InteractionView,
  MessageView,
  ProjectView,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { colorScheme, mount, signal, UrlScheme } from "nsh";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const min = 60_000;

type Scenario =
  | "default"
  | "all-on-screen"
  | "scroll-end"
  | "mixed"
  | "older-only";

function asScenario(value: string): Scenario {
  switch (value) {
    case "all-on-screen":
    case "scroll-end":
    case "mixed":
    case "older-only":
      return value;
    default:
      return "default";
  }
}

function parseScenario(): Scenario {
  const raw = UrlScheme.url();
  if (!raw) return "default";
  try {
    const url = new URL(raw);
    const fromQuery = url.searchParams.get("scenario");
    if (fromQuery) return asScenario(fromQuery);
    if (url.protocol === "eta:" && url.hostname === "fixture") {
      return asScenario(url.pathname.replace(/^\/+/, ""));
    }
  } catch {
    // Fallback to default scenario
  }
  return "default";
}

function makeFillerMessages(
  conversationId: string,
  startSeq: number,
  endSeq: number,
): MessageView[] {
  const rows: MessageView[] = [];
  for (let seq = startSeq; seq <= endSeq; seq += 1) {
    const isUser = seq % 2 === 1;
    rows.push({
      id: `${conversationId}-m-${seq}`,
      conversationId,
      seq,
      kind: "message",
      author: isUser ? "user" : "agent",
      agentId: isUser ? null : seq % 4 === 0 ? "gold" : "neon",
      text: isUser
        ? `User prompt #${seq}: please check step ${seq} details and verify layout spacing across the timeline.`
        : `Agent reply #${seq}: completed verification for step ${seq}.\n\nChecked viewability thresholds, scroll bounds, and responsive card sizing.`,
      thinking: "",
      status: "done",
      revision: 1,
      mentions: isUser ? ["neon"] : [],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - (60 - seq) * min,
      updatedAt: now - (60 - seq) * min,
    });
  }
  return rows;
}

function Fixture() {
  const scenario = parseScenario();
  const host = createHost();
  const theme = signal<Theme>("system");
  const uiVersion = signal<UiVersion>("colorful");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const groupConv: ConversationSummary = {
    id: "conv-group",
    projectId: "proj-1",
    kind: "group",
    name: "Core Design",
    archived: false,
    stewardId: "neon",
    participants: [
      {
        agentId: "neon",
        sessionId: "sess-neon",
        lastSeq: 14,
        status: "waiting_for_input",
      },
      {
        agentId: "gold",
        sessionId: "sess-gold",
        lastSeq: 14,
        status: "idle",
      },
    ],
    lastSeq: 14,
    readSeq: 14,
    unread: 0,
    preview: "Waiting on decisions",
    lastMessageAt: now - min,
    createdAt: now - 30 * min,
    updatedAt: now - min,
  };

  const captainConv: ConversationSummary = {
    id: "conv-captain",
    projectId: "proj-1",
    kind: "captain",
    name: "Captain",
    archived: false,
    stewardId: null,
    participants: [
      {
        agentId: "captain",
        sessionId: "sess-captain",
        lastSeq: 3,
        status: "idle",
      },
    ],
    lastSeq: 3,
    readSeq: 3,
    unread: 0,
    preview: "Proposed new group",
    lastMessageAt: now - 2 * min,
    createdAt: now - 30 * min,
    updatedAt: now - 2 * min,
  };

  const agents = [
    {
      id: "neon",
      name: "Neon",
      model: "claude-sonnet-4",
      runtime: "eta",
      status: "waiting_for_input",
      avatar: null,
    },
    {
      id: "gold",
      name: "Gold",
      model: "claude-sonnet-4",
      runtime: "eta",
      status: "idle",
      avatar: null,
    },
    {
      id: "captain",
      name: "Captain",
      systemRole: "captain",
      model: "claude-sonnet-4",
      runtime: "eta",
      status: "idle",
      avatar: null,
    },
  ] as unknown as AgentView[];

  const projects: ProjectView[] = [
    {
      id: "proj-1",
      name: "eta",
      path: "~/Developer/eta",
      machineId: "m-1",
      createdAt: now - 60 * min,
      updatedAt: now - min,
    } as ProjectView,
  ];

  // Older history row in conv-group (outside initial timeline window)
  const oldDraft: MessageView = {
    id: "draft-old",
    conversationId: "conv-group",
    seq: 1,
    kind: "task_draft",
    author: "agent",
    agentId: "neon",
    text: "",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      title: "Refactor older draft",
      description: "## Goal\n\nRefactor **older** draft logic.",
      workspace: "worktree",
      base: "main",
      status: "todo",
      assignee: "neon",
    },
    createdAt: now - 25 * min,
    updatedAt: now - 25 * min,
  };

  const olderHistory: MessageView[] = [
    oldDraft,
    {
      id: "msg-2",
      conversationId: "conv-group",
      seq: 2,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Historical context message",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 24 * min,
      updatedAt: now - 24 * min,
    },
  ];

  // Recent folded draft in conv-group
  const recentDraft: MessageView = {
    id: "draft-recent",
    conversationId: "conv-group",
    seq: 14,
    kind: "task_draft",
    author: "agent",
    agentId: "gold",
    text: "",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: "msg-11",
    replyToId: "msg-11",
    data: {
      title: "Folded recent draft",
      description: "## Goal\n\nVerify folded draft confirm/discard.",
      workspace: "local",
      status: "todo",
      assignee: "gold",
      turnMessageId: "msg-13",
    },
    createdAt: now - 3 * min,
    updatedAt: now - 3 * min,
  };

  const groupMessages: MessageView[] = [
    {
      id: "msg-11",
      conversationId: "conv-group",
      seq: 11,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Check the pending items",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["neon"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 10 * min,
      updatedAt: now - 10 * min,
    },
    {
      id: "msg-12",
      conversationId: "conv-group",
      seq: 12,
      kind: "message",
      author: "agent",
      agentId: "neon",
      text: "Waiting on your answer before continuing.",
      thinking: "",
      status: "waiting_for_input",
      revision: 1,
      mentions: [],
      rootMessageId: "msg-11",
      replyToId: "msg-11",
      data: {},
      createdAt: now - 8 * min,
      updatedAt: now - 8 * min,
    },
    {
      id: "msg-13",
      conversationId: "conv-group",
      seq: 13,
      kind: "message",
      author: "agent",
      agentId: "gold",
      text: "Here is the drafted follow-up:",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "msg-11",
      replyToId: "msg-11",
      data: {},
      createdAt: now - 4 * min,
      updatedAt: now - 4 * min,
    },
    recentDraft,
  ];

  // Captain conversation rows: system Captain proposal card + user message
  const captainMessages: MessageView[] = [
    {
      id: "msg-c1",
      conversationId: "conv-captain",
      seq: 1,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Create a design review group",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 15 * min,
      updatedAt: now - 15 * min,
    },
    {
      id: "msg-c2",
      conversationId: "conv-captain",
      seq: 2,
      kind: "system",
      author: "system",
      agentId: null,
      text: "Captain proposal: design-review",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {
        event: "captain_proposal",
        kind: "create_group",
        operationId: "op-1",
        proposal: {
          name: "design-review",
          path: "~/Developer/design-review",
          memberIds: ["neon", "gold"],
          stewardId: "neon",
          originConversationId: "conv-captain",
          messageId: "msg-c2",
        },
      },
      createdAt: now - 12 * min,
      updatedAt: now - 12 * min,
    },
  ];

  const initialInbox: InteractionView[] = [
    {
      id: "q-attached",
      sessionId: "sess-neon",
      questionId: "tool-q1",
      agentId: "neon",
      conversationId: "conv-group",
      replyId: "msg-12",
      prompt: "How should we render inline questions?",
      context: "Choose one or more **layout** preferences.",
      options: ["Keep inline", "Use modal"],
      multi: true,
      status: "pending",
      answer: null,
      revision: 1,
      createdAt: now - 8 * min,
      updatedAt: now - 8 * min,
    },
    {
      id: "q-tail",
      sessionId: "sess-gold",
      questionId: "tool-q2",
      agentId: "gold",
      conversationId: "conv-group",
      replyId: null,
      prompt: "Unattached tail question from background run?",
      options: ["Proceed", "Hold"],
      multi: false,
      status: "pending",
      answer: null,
      revision: 1,
      createdAt: now - 2 * min,
      updatedAt: now - 2 * min,
    },
  ];

  const initialOps: CaptainOperationView[] = [
    {
      id: "op-1",
      kind: "create_group",
      actorAgentId: "captain",
      requiresApproval: true,
      status: "pending",
      payload: {
        name: "design-review",
        description: "Dedicated group for reviewing Next UI cards.",
        path: "~/Developer/design-review",
        memberIds: ["neon", "gold"],
        stewardId: "neon",
        originConversationId: "conv-captain",
        messageId: "msg-c2",
      },
      result: null,
      error: null,
      createdAt: now - 12 * min,
      updatedAt: now - 12 * min,
    },
    {
      id: "op-2",
      kind: "create_routine",
      actorAgentId: "captain",
      requiresApproval: true,
      status: "pending",
      payload: {
        name: "Daily Inbox Sweep",
        scheduleText: "every day at 09:00",
        timezone: "UTC",
        brief: "Check unresolved questions and drafts.",
        originConversationId: "conv-captain",
      },
      result: null,
      error: null,
      createdAt: now - 6 * min,
      updatedAt: now - 6 * min,
    },
  ];

  const scenarioConfig = (() => {
    if (scenario === "all-on-screen") {
      const visDraft: MessageView = {
        id: "draft-vis",
        conversationId: "conv-group",
        seq: 3,
        kind: "task_draft",
        author: "agent",
        agentId: "gold",
        text: "",
        thinking: "",
        status: "done",
        revision: 1,
        mentions: [],
        rootMessageId: "m-vis-1",
        replyToId: "m-vis-1",
        data: {
          title: "Polish empty state spacing",
          description: "Align empty state vertical padding with chat tokens.",
          workspace: "local",
          status: "todo",
          assignee: "gold",
          turnMessageId: "m-vis-2",
        },
        createdAt: now - 3 * min,
        updatedAt: now - 3 * min,
      };
      const msgs: MessageView[] = [
        {
          id: "m-vis-1",
          conversationId: "conv-group",
          seq: 1,
          kind: "message",
          author: "user",
          agentId: null,
          text: "Review the inline cards right here.",
          thinking: "",
          status: "done",
          revision: 1,
          mentions: ["neon"],
          rootMessageId: null,
          replyToId: null,
          data: {},
          createdAt: now - 6 * min,
          updatedAt: now - 6 * min,
        },
        {
          id: "m-vis-2",
          conversationId: "conv-group",
          seq: 2,
          kind: "message",
          author: "agent",
          agentId: "gold",
          text: "Here is the drafted task and open question:",
          thinking: "",
          status: "waiting_for_input",
          revision: 1,
          mentions: [],
          rootMessageId: "m-vis-1",
          replyToId: "m-vis-1",
          data: {},
          createdAt: now - 4 * min,
          updatedAt: now - 4 * min,
        },
        visDraft,
      ];
      const capMsgs: MessageView[] = [
        {
          id: "mc-vis-1",
          conversationId: "conv-captain",
          seq: 1,
          kind: "message",
          author: "user",
          agentId: null,
          text: "Propose a new review group.",
          thinking: "",
          status: "done",
          revision: 1,
          mentions: [],
          rootMessageId: null,
          replyToId: null,
          data: {},
          createdAt: now - 5 * min,
          updatedAt: now - 5 * min,
        },
        {
          id: "mc-vis-2",
          conversationId: "conv-captain",
          seq: 2,
          kind: "system",
          author: "system",
          agentId: null,
          text: "Captain proposal: design-review",
          thinking: "",
          status: "done",
          revision: 1,
          mentions: [],
          rootMessageId: null,
          replyToId: null,
          data: {
            event: "captain_proposal",
            kind: "create_group",
            operationId: "op-vis",
            proposal: {
              name: "design-review",
              path: "~/Developer/design-review",
              memberIds: ["neon", "gold"],
              stewardId: "neon",
              originConversationId: "conv-captain",
              messageId: "mc-vis-2",
            },
          },
          createdAt: now - 4 * min,
          updatedAt: now - 4 * min,
        },
      ];
      return {
        groupMsgs: msgs,
        groupHasMore: false,
        captainMsgs: capMsgs,
        inbox: [
          {
            id: "q-vis",
            sessionId: "sess-gold",
            questionId: "tool-q-vis",
            agentId: "gold",
            conversationId: "conv-group",
            replyId: "m-vis-2",
            prompt: "Ship the redesigned jump bar?",
            options: ["Ship now", "Hold"],
            multi: false,
            status: "pending" as const,
            answer: null,
            revision: 1,
            createdAt: now - 4 * min,
            updatedAt: now - 4 * min,
          },
        ],
        drafts: [visDraft],
        ops: [
          {
            id: "op-vis",
            kind: "create_group" as const,
            actorAgentId: "captain",
            requiresApproval: true,
            status: "pending" as const,
            payload: {
              name: "design-review",
              description: "Review inline Next UI decision cards.",
              path: "~/Developer/design-review",
              memberIds: ["neon", "gold"],
              stewardId: "neon",
              originConversationId: "conv-captain",
              messageId: "mc-vis-2",
            },
            result: null,
            error: null,
            createdAt: now - 4 * min,
            updatedAt: now - 4 * min,
          },
        ],
      };
    }

    if (scenario === "scroll-end") {
      const filler = makeFillerMessages("conv-group", 1, 29);
      const endReply: MessageView = {
        id: "m-end-30",
        conversationId: "conv-group",
        seq: 30,
        kind: "message",
        author: "agent",
        agentId: "neon",
        text: "Final check before release: review the question and draft below.",
        thinking: "",
        status: "waiting_for_input",
        revision: 1,
        mentions: [],
        rootMessageId: "conv-group-m-29",
        replyToId: "conv-group-m-29",
        data: {},
        createdAt: now - 2 * min,
        updatedAt: now - 2 * min,
      };
      const endDraft: MessageView = {
        id: "draft-end",
        conversationId: "conv-group",
        seq: 31,
        kind: "task_draft",
        author: "agent",
        agentId: "neon",
        text: "",
        thinking: "",
        status: "done",
        revision: 1,
        mentions: [],
        rootMessageId: "conv-group-m-29",
        replyToId: "conv-group-m-29",
        data: {
          title: "Prepare release notes",
          description: "Summarize viewability changes for release.",
          workspace: "local",
          status: "todo",
          assignee: "neon",
          turnMessageId: "m-end-30",
        },
        createdAt: now - min,
        updatedAt: now - min,
      };
      const capFiller = makeFillerMessages("conv-captain", 1, 26);
      const capEndProposal: MessageView = {
        id: "mc-end-27",
        conversationId: "conv-captain",
        seq: 27,
        kind: "system",
        author: "system",
        agentId: null,
        text: "Captain proposal: Launch nightly audit",
        thinking: "",
        status: "done",
        revision: 1,
        mentions: [],
        rootMessageId: null,
        replyToId: null,
        data: {
          event: "captain_proposal",
          kind: "create_routine",
          operationId: "op-end",
          proposal: {
            name: "Launch nightly audit",
            scheduleText: "every day at 09:00",
            timezone: "UTC",
            originConversationId: "conv-captain",
            messageId: "mc-end-27",
          },
        },
        createdAt: now - min,
        updatedAt: now - min,
      };
      return {
        groupMsgs: [...filler, endReply, endDraft],
        groupHasMore: false,
        captainMsgs: [...capFiller, capEndProposal],
        inbox: [
          {
            id: "q-end",
            sessionId: "sess-neon",
            questionId: "tool-q-end",
            agentId: "neon",
            conversationId: "conv-group",
            replyId: "m-end-30",
            prompt: "Confirm release checklist?",
            options: ["Confirm", "Wait"],
            multi: false,
            status: "pending" as const,
            answer: null,
            revision: 1,
            createdAt: now - 2 * min,
            updatedAt: now - 2 * min,
          },
        ],
        drafts: [endDraft],
        ops: [
          {
            id: "op-end",
            kind: "create_routine" as const,
            actorAgentId: "captain",
            requiresApproval: true,
            status: "pending" as const,
            payload: {
              name: "Launch nightly audit",
              scheduleText: "every day at 09:00",
              timezone: "UTC",
              brief: "Audit unresolved cards across active groups.",
              originConversationId: "conv-captain",
              messageId: "mc-end-27",
            },
            result: null,
            error: null,
            createdAt: now - min,
            updatedAt: now - min,
          },
        ],
      };
    }

    if (scenario === "mixed") {
      const m1: MessageView = {
        id: "m-mix-1",
        conversationId: "conv-group",
        seq: 1,
        kind: "message",
        author: "user",
        agentId: null,
        text: "Start check",
        thinking: "",
        status: "done",
        revision: 1,
        mentions: ["neon"],
        rootMessageId: null,
        replyToId: null,
        data: {},
        createdAt: now - 50 * min,
        updatedAt: now - 50 * min,
      };
      const m2: MessageView = {
        id: "m-mix-2",
        conversationId: "conv-group",
        seq: 2,
        kind: "message",
        author: "agent",
        agentId: "neon",
        text: "Early branch policy check:",
        thinking: "",
        status: "waiting_for_input",
        revision: 1,
        mentions: [],
        rootMessageId: "m-mix-1",
        replyToId: "m-mix-1",
        data: {},
        createdAt: now - 49 * min,
        updatedAt: now - 49 * min,
      };
      const m3: MessageView = {
        id: "m-mix-3",
        conversationId: "conv-group",
        seq: 3,
        kind: "message",
        author: "user",
        agentId: null,
        text: "Draft cleanup task too",
        thinking: "",
        status: "done",
        revision: 1,
        mentions: ["gold"],
        rootMessageId: null,
        replyToId: null,
        data: {},
        createdAt: now - 48 * min,
        updatedAt: now - 48 * min,
      };
      const m4: MessageView = {
        id: "m-mix-4",
        conversationId: "conv-group",
        seq: 4,
        kind: "message",
        author: "agent",
        agentId: "gold",
        text: "Drafted API cleanup:",
        thinking: "",
        status: "done",
        revision: 1,
        mentions: [],
        rootMessageId: "m-mix-3",
        replyToId: "m-mix-3",
        data: {},
        createdAt: now - 47 * min,
        updatedAt: now - 47 * min,
      };
      const earlyDraft: MessageView = {
        id: "draft-early",
        conversationId: "conv-group",
        seq: 5,
        kind: "task_draft",
        author: "agent",
        agentId: "gold",
        text: "",
        thinking: "",
        status: "done",
        revision: 1,
        mentions: [],
        rootMessageId: "m-mix-3",
        replyToId: "m-mix-3",
        data: {
          title: "Early draft for API cleanup",
          description: "Remove deprecated viewability shim.",
          workspace: "local",
          status: "todo",
          assignee: "gold",
          turnMessageId: "m-mix-4",
        },
        createdAt: now - 46 * min,
        updatedAt: now - 46 * min,
      };
      const middleFiller = makeFillerMessages("conv-group", 6, 29);
      const m30: MessageView = {
        id: "m-mix-30",
        conversationId: "conv-group",
        seq: 30,
        kind: "message",
        author: "agent",
        agentId: "neon",
        text: "Bottom question ready right now:",
        thinking: "",
        status: "waiting_for_input",
        revision: 1,
        mentions: [],
        rootMessageId: "conv-group-m-29",
        replyToId: "conv-group-m-29",
        data: {},
        createdAt: now - min,
        updatedAt: now - min,
      };
      return {
        groupMsgs: [m1, m2, m3, m4, earlyDraft, ...middleFiller, m30],
        groupHasMore: false,
        captainMsgs: captainMessages,
        inbox: [
          {
            id: "q-early",
            sessionId: "sess-neon",
            questionId: "tool-q-early",
            agentId: "neon",
            conversationId: "conv-group",
            replyId: "m-mix-2",
            prompt: "Early question on branch policy?",
            options: ["Keep strict", "Allow fast-forward"],
            multi: false,
            status: "pending" as const,
            answer: null,
            revision: 1,
            createdAt: now - 49 * min,
            updatedAt: now - 49 * min,
          },
          {
            id: "q-end",
            sessionId: "sess-neon",
            questionId: "tool-q-end",
            agentId: "neon",
            conversationId: "conv-group",
            replyId: "m-mix-30",
            prompt: "Bottom question on release notes?",
            options: ["Publish", "Edit first"],
            multi: false,
            status: "pending" as const,
            answer: null,
            revision: 1,
            createdAt: now - min,
            updatedAt: now - min,
          },
        ],
        drafts: [earlyDraft],
        ops: [],
      };
    }

    if (scenario === "older-only") {
      return {
        groupMsgs: [
          {
            id: "msg-11",
            conversationId: "conv-group",
            seq: 11,
            kind: "message",
            author: "user",
            agentId: null,
            text: "Latest window has no pending cards",
            thinking: "",
            status: "done",
            revision: 1,
            mentions: ["neon"],
            rootMessageId: null,
            replyToId: null,
            data: {},
            createdAt: now - 5 * min,
            updatedAt: now - 5 * min,
          },
          {
            id: "msg-12",
            conversationId: "conv-group",
            seq: 12,
            kind: "message",
            author: "agent",
            agentId: "neon",
            text: "Everything in the latest window is resolved.",
            thinking: "",
            status: "done",
            revision: 1,
            mentions: [],
            rootMessageId: "msg-11",
            replyToId: "msg-11",
            data: {},
            createdAt: now - 4 * min,
            updatedAt: now - 4 * min,
          },
        ],
        groupHasMore: true,
        captainMsgs: captainMessages,
        inbox: [],
        drafts: [oldDraft],
        ops: [],
      };
    }

    return {
      groupMsgs: groupMessages,
      groupHasMore: true,
      captainMsgs: captainMessages,
      inbox: initialInbox,
      drafts: [oldDraft, recentDraft],
      ops: initialOps,
    };
  })();

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([groupConv]),
      agents: list(agents),
      projects: list(projects),
      inbox: list(scenarioConfig.inbox),
      tasks: {
        sections: {
          list: [],
          drafts: scenarioConfig.drafts,
        },
        revisions: {},
        version: 0,
      },
      routines: list([]),
      machines: list([]),
      artifacts: list([]),
      captain: {
        sections: {
          identity: {
            agentId: "captain",
            name: "Captain",
            home: "~/.eta/captain",
            model: "claude-sonnet-4",
            conversationId: "conv-captain",
            createdAt: now - 60 * min,
            conversation: captainConv,
          },
          operations: scenarioConfig.ops,
        },
        revisions: {},
        version: 0,
      },
      "conversations.conv-group": {
        sections: {
          info: groupConv,
          timeline: {
            messages: scenarioConfig.groupMsgs,
            held: [],
            hasMore: scenarioConfig.groupHasMore,
          },
          members: list(groupConv.participants),
        },
        revisions: {},
        version: 0,
      },
      "conversations.conv-captain": {
        sections: {
          info: captainConv,
          timeline: {
            messages: scenarioConfig.captainMsgs,
            held: [],
            hasMore: false,
          },
          members: list(captainConv.participants),
        },
        revisions: {},
        version: 0,
      },
    },
  }));

  host.call = (async (target: string, action: string, args?: unknown) => {
    const record = (args ?? {}) as Record<string, unknown>;

    if (target === "conversations" && action === "history") {
      if (record.conversationId === "conv-group") {
        const page: HistoryResult = {
          conversationId: "conv-group",
          messages: olderHistory,
          hasMore: false,
          hasNewer: true,
        };
        return page as never;
      }
      return {
        conversationId: String(record.conversationId ?? ""),
        messages: [],
        hasMore: false,
        hasNewer: false,
      } as never;
    }

    if (target === "tasks" && action === "confirmDraft") {
      const msgId = String(record.messageId ?? "");
      const edits = (record.edits ?? {}) as Record<string, unknown>;
      const confirmedTitle =
        typeof edits.title === "string" && edits.title.trim()
          ? edits.title.trim()
          : msgId;
      const confirmedStatus =
        typeof edits.status === "string" ? edits.status : "todo";

      const updateMsg = (m: MessageView): MessageView =>
        m.id === msgId
          ? {
              ...m,
              kind: "task_card",
              revision: m.revision + 1,
              data: {
                taskId: `task-${msgId}`,
                number: msgId === "draft-old" ? 901 : 902,
                title: confirmedTitle,
                status: confirmedStatus,
                runStatus: null,
                conversationId: "conv-group",
                comments: 0,
                summary: "",
                artifacts: [],
                turnMessageId: m.data.turnMessageId,
              },
            }
          : m;

      let updatedRow: MessageView | undefined;
      host.state.update((s) => {
        const tasksTarget = s.targets["tasks"];
        const curDrafts =
          (tasksTarget?.sections.drafts as MessageView[] | undefined) ?? [];
        const nextDrafts = curDrafts.filter((d) => d.id !== msgId);
        const curList =
          (tasksTarget?.sections.list as unknown[] | undefined) ?? [];
        const newTask = {
          id: `task-${msgId}`,
          number: msgId === "draft-old" ? 901 : 902,
          title: confirmedTitle,
          status: confirmedStatus,
          createdBy: { kind: "agent", agentId: "neon" },
          assigneeAgentId: "neon",
          conversationId: "conv-group",
          runStatus: null,
          runStartedAt: null,
          comments: 0,
          createdAt: now,
          updatedAt: now,
        };
        const convTarget = s.targets["conversations.conv-group"];
        const tl = convTarget?.sections.timeline as
          | { messages: MessageView[]; held: MessageView[]; hasMore: boolean }
          | undefined;
        const nextMessages = (tl?.messages ?? []).map((m) => {
          const updated = updateMsg(m);
          if (m.id === msgId) updatedRow = updated;
          return updated;
        });
        if (!updatedRow) {
          const oldFound = olderHistory.find((m) => m.id === msgId);
          if (oldFound) updatedRow = updateMsg(oldFound);
        }
        return {
          ...s,
          targets: {
            ...s.targets,
            tasks: {
              ...tasksTarget!,
              sections: {
                ...tasksTarget!.sections,
                list: [...curList, newTask],
                drafts: nextDrafts,
              },
            },
            "conversations.conv-group": {
              ...convTarget!,
              sections: {
                ...convTarget!.sections,
                timeline: {
                  ...tl!,
                  messages: nextMessages,
                },
              },
            },
          },
        };
      });
      return {
        task: {
          id: `task-${msgId}`,
          title: confirmedTitle,
          status: confirmedStatus,
        },
        message: updatedRow ?? updateMsg(oldDraft),
      } as never;
    }

    if (target === "tasks" && action === "discardDraft") {
      const msgId = String(record.messageId ?? "");
      let updatedRow: MessageView | undefined;
      host.state.update((s) => {
        const tasksTarget = s.targets["tasks"];
        const curDrafts =
          (tasksTarget?.sections.drafts as MessageView[] | undefined) ?? [];
        const nextDrafts = curDrafts.filter((d) => d.id !== msgId);
        const convTarget = s.targets["conversations.conv-group"];
        const tl = convTarget?.sections.timeline as
          | { messages: MessageView[]; held: MessageView[]; hasMore: boolean }
          | undefined;
        const nextMessages = (tl?.messages ?? []).map((m) => {
          if (m.id !== msgId) return m;
          updatedRow = {
            ...m,
            revision: m.revision + 1,
            data: { ...m.data, discarded: true },
          };
          return updatedRow;
        });
        return {
          ...s,
          targets: {
            ...s.targets,
            tasks: {
              ...tasksTarget!,
              sections: {
                ...tasksTarget!.sections,
                drafts: nextDrafts,
              },
            },
            "conversations.conv-group": {
              ...convTarget!,
              sections: {
                ...convTarget!.sections,
                timeline: {
                  ...tl!,
                  messages: nextMessages,
                },
              },
            },
          },
        };
      });
      return { message: updatedRow ?? recentDraft } as never;
    }

    if (target === "inbox" && action === "answer") {
      const id = String(record.id ?? "");
      const response = record.response as InteractionView["answer"];
      const nextStatus = response?.kind === "none" ? "canceled" : "answered";
      host.state.update((s) => {
        const curInbox =
          (s.targets.inbox?.sections.list as InteractionView[] | undefined) ??
          [];
        return {
          ...s,
          targets: {
            ...s.targets,
            inbox: list(
              curInbox.map((q) =>
                q.id === id
                  ? {
                      ...q,
                      status: nextStatus,
                      answer: response,
                      revision: q.revision + 1,
                    }
                  : q,
              ),
            ),
          },
        };
      });
      return { answered: true } as never;
    }

    if (target === "captain" && action === "decideOperation") {
      const opId = String(record.operationId ?? "");
      const decision = record.decision === "approve" ? "approved" : "rejected";
      host.state.update((s) => {
        const cap = s.targets.captain!;
        const curOps =
          (cap.sections.operations as CaptainOperationView[] | undefined) ?? [];
        return {
          ...s,
          targets: {
            ...s.targets,
            captain: {
              ...cap,
              sections: {
                ...cap.sections,
                operations: curOps.map((op) =>
                  op.id === opId ? { ...op, status: decision } : op,
                ),
              },
            },
          },
        };
      });
      return { ok: true } as never;
    }

    return {} as never;
  }) as typeof host.call;

  host.address.set({ origin: "http://example.invalid" });

  const isDark = () =>
    theme() === "dark" || (theme() === "system" && colorScheme() === "dark");
  const c = () => palette(isDark() ? "dark" : "light");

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
