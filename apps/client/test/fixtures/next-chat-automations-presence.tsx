import type {
  AgentView,
  CaptainIdentitySection,
  ConversationSummary,
  MemberView,
  MessageView,
  RoutineResults,
  RoutineSummary,
} from "@eta/client-contracts";
import type { RoutineDeepLink } from "../../src/shared/inbox-items";
import { colorScheme, host as nshHost, mount, signal, Text, View } from "nsh";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { NextInboxPage } from "../../src/next/pages/inbox/inbox-page";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

function Fixture() {
  const host = createHost();
  const mode = signal<"group-empty" | "group-active" | "captain" | "inbox">(
    "group-empty",
  );
  const lastLog = signal("");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const groupEmpty: ConversationSummary = {
    id: "g-empty",
    projectId: "proj-1",
    kind: "group",
    name: "Quiet Room",
    archived: false,
    stewardId: "ada",
    participants: [
      { agentId: "ada", sessionId: "s-ada", lastSeq: 1, status: "idle" },
    ],
    lastSeq: 1,
    readSeq: 1,
    unread: 0,
    preview: "Hi",
    lastMessageAt: now,
    createdAt: now - 10_000,
    updatedAt: now,
  };

  const groupActive: ConversationSummary = {
    ...groupEmpty,
    id: "g-active",
    name: "Release Ops",
    lastSeq: 4,
    readSeq: 4,
  };

  const captainConv: ConversationSummary = {
    ...groupEmpty,
    id: "c-captain",
    kind: "captain",
    name: "Captain",
    stewardId: "captain",
    participants: [
      { agentId: "captain", sessionId: "s-cap", lastSeq: 1, status: "idle" },
    ],
  };

  const initialRoutines: RoutineSummary[] = [
    {
      id: "r-run-1",
      name: "Nightly Deploy Watch",
      enabled: true,
      conversationId: "g-active",
      schedule: { kind: "daily", time: "09:00" },
      trigger: null,
      execution: { mode: "prompt" },
      timezone: "UTC",
      nextRunAt: now + 60_000,
      revising: false,
      unseenReports: 0,
      unseenFailures: 0,
      runs: [
        {
          id: "run-live-1",
          routineId: "r-run-1",
          startedBy: "schedule",
          status: "running",
          title: null,
          sessionId: null,
          startedAt: now - 5_000,
          finishedAt: null,
        },
      ],
      createdAt: now - 10_000,
      updatedAt: now - 5_000,
    },
  ];

  const draftMessage: MessageView = {
    id: "msg-rd-1",
    conversationId: "g-active",
    seq: 2,
    kind: "routine_draft",
    author: "agent",
    status: "done",
    revision: 1,
    agentId: "ada",
    text: "Proposed automation",
    thinking: "",
    rootMessageId: null,
    replyToId: null,
    mentions: [],
    createdAt: now - 4_000,
    updatedAt: now - 4_000,
    data: {
      name: "Daily PR Audit",
      brief: "Audit stale PRs and summarize blockers.",
      schedule: { kind: "daily", time: "10:00" },
      scheduleText: "every day at 10:00",
      triggerSummary: null,
      modeBadge: "guard_agent",
      conversationId: "g-active",
      timezone: "UTC",
      dryRunSteps: [
        {
          id: "ds-1",
          idx: 0,
          title: "Scan open PRs",
          kind: "code",
          status: "done",
          commands: [],
          startedAt: now - 4_000,
          finishedAt: now - 3_800,
        },
      ],
      proposedWrites: ["tasks.comment"],
    },
  };

  const reportNotice: MessageView = {
    id: "msg-rep-1",
    conversationId: "g-active",
    seq: 3,
    kind: "system",
    author: "system",
    status: "done",
    revision: 1,
    agentId: null,
    text: 'Routine "Nightly Deploy Watch" reported: All green',
    thinking: "",
    rootMessageId: null,
    replyToId: null,
    mentions: [],
    createdAt: now - 2_000,
    updatedAt: now - 2_000,
    data: {
      event: "routine_report",
      routineId: "r-run-1",
      routineName: "Nightly Deploy Watch",
      runId: "run-done-9",
      title: "All green",
      durationMs: 2400,
    },
  };

  const cardMessage: MessageView = {
    id: "msg-rc-1",
    conversationId: "g-active",
    seq: 4,
    kind: "routine_card",
    author: "agent",
    status: "done",
    revision: 1,
    agentId: "ada",
    text: "Automation ready",
    thinking: "",
    rootMessageId: null,
    replyToId: null,
    mentions: [],
    createdAt: now - 1_000,
    updatedAt: now - 1_000,
    data: {
      routineId: "r-run-1",
      name: "Nightly Deploy Watch",
      scheduleText: "every day at 09:00",
      triggerSummary: null,
      modeBadge: "prompt",
      conversationId: "g-active",
      enabled: true,
    },
  };

  let routines = [...initialRoutines];
  let drafts = [draftMessage];
  let activeMessages = [draftMessage, reportNotice, cardMessage];

  function pushTargets() {
    host.state.set({
      ...host.state(),
      targets: {
        ...host.state().targets,
        routines: {
          sections: {
            list: [...routines],
            drafts: [...drafts],
            status: { captainOn: true, reason: null },
          },
          revisions: {},
          version: Date.now(),
        },
        "conversations.g-active": {
          sections: {
            timeline: { messages: [...activeMessages], hasMore: false },
            members: list<MemberView>(groupActive.participants),
            info: {
              id: "g-active",
              kind: "group",
              name: "Release Ops",
              projectId: null,
              archived: false,
            },
          },
          revisions: {},
          version: Date.now(),
        },
      },
    });
  }

  host.call = (async (target: string, action: string, args: unknown) => {
    const a = (args ?? {}) as Record<string, unknown>;
    lastLog.set(
      `call:${target}.${action}:${String(a.routineId ?? a.messageId ?? "")}`,
    );
    if (target === "routines" && action === "update") {
      routines = routines.map((item) =>
        item.id === a.routineId
          ? { ...item, enabled: Boolean(a.enabled) }
          : item,
      );
      pushTargets();
      return { routine: routines.find((item) => item.id === a.routineId)! };
    }
    if (target === "routines" && action === "run") {
      return { routine: routines[0]!, run: routines[0]!.runs[0]! };
    }
    if (target === "routines" && action === "confirmDraft") {
      const edits = (a.edits ?? {}) as Record<string, unknown>;
      const confirmedRoutine: RoutineSummary = {
        ...initialRoutines[0]!,
        id: "r-new-1",
        name: String(edits.name ?? "Daily PR Audit"),
        enabled: true,
        runs: [],
      };
      const retyped: MessageView = {
        ...draftMessage,
        id: String(a.messageId),
        kind: "routine_card",
        revision: 2,
        data: {
          routineId: confirmedRoutine.id,
          name: confirmedRoutine.name,
          scheduleText: "every day at 10:00",
          triggerSummary: null,
          modeBadge: "guard_agent",
          conversationId: "g-active",
          enabled: true,
        },
      };
      routines = [...routines, confirmedRoutine];
      drafts = drafts.filter((d) => d.id !== a.messageId);
      activeMessages = activeMessages.map((m) =>
        m.id === a.messageId ? retyped : m,
      );
      pushTargets();
      return {
        routine: confirmedRoutine,
        message: retyped,
      } satisfies RoutineResults["confirmDraft"];
    }
    if (target === "routines" && action === "discardDraft") {
      const discarded: MessageView = {
        ...draftMessage,
        id: String(a.messageId),
        revision: 2,
        data: { ...draftMessage.data, discarded: true },
      };
      drafts = drafts.filter((d) => d.id !== a.messageId);
      activeMessages = activeMessages.map((m) =>
        m.id === a.messageId ? discarded : m,
      );
      pushTargets();
      return { message: discarded } satisfies RoutineResults["discardDraft"];
    }
    return {};
  }) as typeof host.call;

  const captainIdentity: CaptainIdentitySection = {
    agentId: "captain",
    name: "Captain",
    home: "/home/test/.eta/captain",
    model: "fake:model",
    conversationId: "c-captain",
    createdAt: now - 10_000,
    conversation: captainConv,
  };

  host.state.set({
    status: "open",
    mounted: [],
    error: undefined,
    ops: ["routines.create", "routines.update", "routines.run"],
    missing: {},
    targets: {
      conversations: list([groupEmpty, groupActive, captainConv]),
      "conversations.g-empty": {
        sections: {
          timeline: {
            messages: [
              {
                id: "m-empty-1",
                conversationId: "g-empty",
                seq: 1,
                kind: "message",
                author: "agent",
                status: "done",
                revision: 1,
                agentId: "ada",
                text: "Nothing scheduled here.",
                thinking: "",
                rootMessageId: null,
                replyToId: null,
                mentions: [],
                createdAt: now - 1000,
                updatedAt: now - 1000,
                data: {},
              } satisfies MessageView,
            ],
            hasMore: false,
          },
          members: list<MemberView>(groupEmpty.participants),
          info: {
            id: "g-empty",
            kind: "group",
            name: "Quiet Room",
            projectId: null,
            archived: false,
          },
        },
        revisions: {},
        version: 0,
      },
      "conversations.g-active": {
        sections: {
          timeline: { messages: activeMessages, hasMore: false },
          members: list<MemberView>(groupActive.participants),
          info: {
            id: "g-active",
            kind: "group",
            name: "Release Ops",
            projectId: null,
            archived: false,
          },
        },
        revisions: {},
        version: 0,
      },
      "conversations.c-captain": {
        sections: {
          timeline: { messages: [], hasMore: false },
          members: list<MemberView>(captainConv.participants),
          info: {
            id: "c-captain",
            kind: "captain",
            name: "Captain",
            projectId: null,
            archived: false,
          },
        },
        revisions: {},
        version: 0,
      },
      routines: {
        sections: {
          list: routines,
          drafts,
          status: { captainOn: true, reason: null },
        },
        revisions: {},
        version: 0,
      },
      agents: list([
        { id: "ada", name: "Ada" } as AgentView,
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
      ]),
      projects: list([]),
      machines: list([]),
      tasks: list([]),
      artifacts: list([]),
      inbox: list([]),
      captain: {
        sections: { identity: captainIdentity },
        revisions: {},
        version: 0,
      },
    },
  });

  nshHost.on("mode-empty", () => mode.set("group-empty"));
  nshHost.on("mode-active", () => mode.set("group-active"));
  nshHost.on("mode-captain", () => mode.set("captain"));
  nshHost.on("mode-inbox", () => mode.set("inbox"));

  const onOpenRoutines = (target?: RoutineDeepLink) => {
    lastLog.set(
      `openRoutine:${target?.routineId ?? ""}:${target?.runId ?? ""}`,
    );
  };

  const c = () => palette(colorScheme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1 }}>
          <If when={lastLog()}>
            <Text testID="event-log">{lastLog()}</Text>
          </If>
          <If when={mode() === "group-empty"}>
            <NextChatPage
              conversationId="g-empty"
              onNavigateCaptain={() => {}}
              onOpenRoutines={onOpenRoutines}
            />
          </If>
          <If when={mode() === "group-active"}>
            <NextChatPage
              conversationId="g-active"
              onNavigateCaptain={() => {}}
              onOpenRoutines={onOpenRoutines}
            />
          </If>
          <If when={mode() === "captain"}>
            <NextChatPage
              conversationId="c-captain"
              captainMode
              onNavigateCaptain={() => {}}
              onOpenRoutines={onOpenRoutines}
            />
          </If>
          <If when={mode() === "inbox"}>
            <NextInboxPage
              onOpenConversation={() => {}}
              onOpenTaskInChat={() => {}}
              onOpenTaskPage={() => {}}
              onOpenRoutines={onOpenRoutines}
            />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
