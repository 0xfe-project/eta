import type {
  AgentView,
  BoardTaskView,
  CaptainIdentitySection,
  ChannelView,
  ContextReading,
  ConversationSummary,
  MemberView,
  StoredTask,
} from "@eta/client-contracts";
import type { Wire } from "@eta/client-contracts/wire";
import type { NextRightTab } from "../../src/next/pages/chat/right-sidebar";
import { CHANNEL_PLATFORMS } from "@eta/client-contracts";
import { mount, signal, UrlScheme, View } from "nsh";
import { NextRightSidebar } from "../../src/next/pages/chat/right-sidebar";
import { NextText } from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette, row } from "../../src/shared/theme";

const now = Date.now();
const twoMinsAgo = now - 2 * 60 * 1000;
const yesterday = now - 26 * 60 * 60 * 1000;

function makeContext(
  session: string,
  used: number,
  window = 100_000,
): ContextReading {
  return {
    session,
    runId: `run-${session}`,
    model: "test-model",
    used,
    window,
    source: "oar",
    observation: "live",
    observedAt: twoMinsAgo,
    compactedAt: null,
    reason: null,
  };
}

function Fixture() {
  const host = createHost();
  const dark = signal(false);
  const tab = signal<NextRightTab>("members");
  const conversationIdSignal = signal("conv-eta");
  const subCount = signal(0);
  const unsubCount = signal(0);
  const openedTaskId = signal("");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const scenario = UrlScheme.url()?.split("/").at(-1);
  const captain = scenario === "captain";
  const channel = (
    id: string,
    platform: string,
    allowedSenders: string[],
    group = "conv-eta",
  ) =>
    ({
      id,
      platform,
      allowedSenders,
      senderNames: {},
      target: { kind: "group", id: group, name: group },
    }) as ChannelView;
  const accounts = [
    channel("primary", "slack", ["U1", "U2", "U2"]),
    { ...channel("second", "slack", ["U1"]), senderNames: { U1: "Pinned" } },
    channel("wechat", "weixin", ["ann@im.wechat"]),
    channel("elsewhere", "telegram", ["42"], "conv-other"),
    { ...channel("captain", "discord", ["99"]), target: { kind: "captain" } },
  ];
  const channels =
    scenario === "logos"
      ? CHANNEL_PLATFORMS.map((p) => channel(p, p, ["user"]))
      : scenario === "accounts" || captain
        ? accounts
        : [];
  const calls = signal<string[]>([]);
  let finishAvatar: () => void;
  const pending = new Promise<void>((resolve) => {
    finishAvatar = resolve;
  });
  const written = (senderId: string, senderName: string) => ({
    author: "system",
    data: {
      channel: {
        platform: "slack",
        channelId: "primary",
        senderId,
        senderName,
      },
    },
  });
  function rebind() {
    host.state.update((state) => ({
      ...state,
      targets: {
        ...state.targets,
        channels: list([channel("primary", "slack", ["U1"], "conv-other")]),
      },
    }));
  }

  const membersSignal = signal<MemberView[]>([
    { agentId: "opus", sessionId: "sess-opus", lastSeq: 2, status: "idle" },
    {
      agentId: "reviewer",
      sessionId: "sess-reviewer",
      lastSeq: 1,
      status: "idle",
    },
    {
      agentId: "executor",
      sessionId: "sess-executor",
      lastSeq: 3,
      status: "working",
    },
  ]);

  const conv: ConversationSummary = {
    id: "conv-eta",
    projectId: "proj-1",
    kind: "group",
    name: "eta",
    archived: false,
    stewardId: "opus",
    participants: membersSignal(),
    lastSeq: 3,
    readSeq: 3,
    unread: 0,
    preview: "Ready",
    lastMessageAt: twoMinsAgo,
    createdAt: yesterday,
    updatedAt: twoMinsAgo,
  };

  const captainIdentity: CaptainIdentitySection = {
    agentId: "captain",
    name: "Captain",
    home: "/tmp/captain",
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
  };

  const executorSteps: StoredTask[] = [
    { id: "s1", content: "Inspect layout", status: "completed" },
    { id: "s2", content: "Fix member cards", status: "in_progress" },
  ];

  const tasksSignal = signal<BoardTaskView[]>([
    {
      id: "task-896",
      number: 896,
      conversationId: "conv-eta",
      title: "Fix Next UI Members tab",
      status: "in_progress",
      assigneeAgentId: "executor",
      createdBy: { kind: "agent", agentId: "executor" },
      runStatus: "running",
      runStartedAt: twoMinsAgo,
      createdAt: yesterday,
      updatedAt: twoMinsAgo,
    } as BoardTaskView,
  ]);

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["conversations.releaseSession"],
    targets: {
      ...s.targets,
      conversations: list([conv]),
      channels: list(channels),
      "conversations.conv-eta": {
        sections: {
          members: { list: membersSignal() },
          timeline: {
            messages: [
              written("U1", "Ann"),
              written("U2", "Old"),
              written("U2", "Latest"),
              written("U2", "U2"),
            ],
          },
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
      "sessions.sess-opus": {
        sections: {
          context: makeContext("sess-opus", 42_000),
          tasks: [],
        },
        revisions: {},
        version: 0,
      },
      "sessions.sess-reviewer": {
        sections: {
          tasks: [],
        },
        revisions: {},
        version: 0,
      },
      "sessions.sess-executor": {
        sections: {
          context: makeContext("sess-executor", 68_000),
          tasks: executorSteps,
          rate: { tokensPerSec: 52 },
        },
        revisions: {},
        version: 0,
      },
      "sessions.sess-opus-other": {
        sections: {
          tasks: [],
        },
        revisions: {},
        version: 0,
      },
      "sessions.sess-executor-other": {
        sections: {
          tasks: [],
        },
        revisions: {},
        version: 0,
      },
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        {
          id: "opus",
          name: "Opus",
          runtime: "acp.fake",
        } satisfies Partial<AgentView>,
        { id: "reviewer", name: "Reviewer", runtime: "eta" } as AgentView,
        { id: "executor", name: "Executor", runtime: "claude" } as AgentView,
      ]),
      tasks: list(tasksSignal()),
      artifacts: list([]),
      inbox: list([]),
      captain: {
        sections: { identity: captainIdentity },
        revisions: {},
        version: 0,
      },
    },
  }));

  host.call = (async (_target: string, action: string, args: unknown) => {
    if (action === "releaseSession") {
      calls.update((all) => [...all, `releaseSession:${JSON.stringify(args)}`]);
      return { released: true };
    }
    if (action !== "senderAvatar") return {};
    const { channelId, senderId } = args as {
      channelId: string;
      senderId: string;
    };
    calls.update((all) => [...all, channelId + ":" + senderId]);
    if (channelId === "primary") {
      if (senderId === "U2") throw new Error("profile unavailable");
      await pending;
      return {
        name: "Platform",
        image:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
      };
    }
    return { name: channelId === "second" ? "Other" : null, image: null };
  }) as typeof host.call;
  host.subscriptionWire.set({
    subscribe(target: string) {
      if (target.startsWith("sessions.")) subCount.update((n) => n + 1);
      return () => {
        if (target.startsWith("sessions.")) unsubCount.update((n) => n + 1);
      };
    },
  } as unknown as Wire);

  function injectAsyncContext() {
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        "sessions.sess-reviewer": {
          sections: {
            context: makeContext("sess-reviewer", 55_000),
            tasks: [],
          },
          revisions: {},
          version: 1,
        },
        "sessions.sess-opus": {
          sections: {
            context: makeContext("sess-opus", 49_000),
            tasks: [],
          },
          revisions: {},
          version: 1,
        },
      },
    }));
  }

  function toggleOpusStatus() {
    membersSignal.update((prev) =>
      prev.map((m) =>
        m.agentId === "opus"
          ? { ...m, status: m.status === "idle" ? "working" : "idle" }
          : m,
      ),
    );
  }

  function setExecutorIdle() {
    membersSignal.update((prev) =>
      prev.map((m) =>
        m.agentId === "executor" ? { ...m, status: "idle" } : m,
      ),
    );
  }

  function clearExecutorWork() {
    setExecutorIdle();
    tasksSignal.set([]);
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        "sessions.sess-executor": {
          sections: {
            tasks: [],
          },
          revisions: {},
          version: 1,
        },
      },
    }));
  }

  function loadManySteps() {
    const manySteps: StoredTask[] = Array.from({ length: 222 }, (_, i) => ({
      id: `step-${i + 1}`,
      content: `Step ${i + 1}`,
      status: i < 207 ? "completed" : i === 207 ? "in_progress" : "pending",
    }));
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        "sessions.sess-reviewer": {
          sections: {
            ...s.targets["sessions.sess-reviewer"]?.sections,
            tasks: manySteps,
          },
          revisions: {},
          version: 2,
        },
      },
    }));
  }

  function switchConversation() {
    conversationIdSignal.set("conv-other");
    membersSignal.set([
      {
        agentId: "opus",
        sessionId: "sess-opus-other",
        lastSeq: 1,
        status: "idle",
      },
      {
        agentId: "executor",
        sessionId: "sess-executor-other",
        lastSeq: 1,
        status: "idle",
      },
    ]);
    tasksSignal.set([]);
  }

  function loadMemberTasks() {
    const makeTask = (
      number: number,
      status: BoardTaskView["status"],
      title: string,
    ): BoardTaskView =>
      ({
        id: `task-${number}`,
        number,
        conversationId: "conv-eta",
        title,
        status,
        assigneeAgentId: "executor",
        createdBy: { kind: "agent", agentId: "executor" },
        runStatus: status === "in_progress" ? "running" : null,
        runStartedAt: status === "in_progress" ? twoMinsAgo : null,
        createdAt: yesterday,
        updatedAt: twoMinsAgo,
      }) as BoardTaskView;

    tasksSignal.set([
      makeTask(901, "in_progress", "In-progress task 1"),
      makeTask(902, "in_progress", "In-progress task 2"),
      makeTask(903, "in_progress", "In-progress task 3"),
      makeTask(904, "in_progress", "In-progress task 4"),
      makeTask(905, "in_progress", "In-progress task 5"),
      makeTask(906, "in_review", "Review task excluded"),
      makeTask(907, "in_review", "Second review task excluded"),
      makeTask(908, "blocked", "Blocked task excluded"),
    ]);
  }

  const c = () => palette(dark() ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View
          style={{
            flexDirection: "row",
            width: "100%",
            height: "100%",
            backgroundColor: c().canvas,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, padding: 16, gap: 8 }}>
            <View style={{ ...row, gap: 8 }}>
              <View
                testID="test-inject-context"
                role="button"
                accessibilityLabel="Inject context"
                onPress={injectAsyncContext}
              >
                <NextText>Inject context</NextText>
              </View>
              <View
                testID="test-toggle-status"
                role="button"
                accessibilityLabel="Toggle status"
                onPress={toggleOpusStatus}
              >
                <NextText>Toggle status</NextText>
              </View>
              <View
                testID="test-toggle-theme"
                role="button"
                accessibilityLabel="Toggle theme"
                onPress={() => dark.set(!dark())}
              >
                <NextText>Toggle theme</NextText>
              </View>
              <View
                testID="test-clear-executor"
                role="button"
                accessibilityLabel="Clear executor"
                onPress={clearExecutorWork}
              >
                <NextText>Clear executor</NextText>
              </View>
              <View
                testID="test-load-many-steps"
                role="button"
                accessibilityLabel="Load 222 steps"
                onPress={loadManySteps}
              >
                <NextText>Load 222 steps</NextText>
              </View>
              <View
                testID="test-switch-conversation"
                role="button"
                accessibilityLabel="Switch conversation"
                onPress={switchConversation}
              >
                <NextText>Switch conversation</NextText>
              </View>
              <View
                testID="test-load-member-tasks"
                role="button"
                accessibilityLabel="Load member tasks"
                onPress={loadMemberTasks}
              >
                <NextText>Load member tasks</NextText>
              </View>
              <View
                testID="test-idle-executor"
                role="button"
                accessibilityLabel="Idle executor"
                onPress={setExecutorIdle}
              >
                <NextText>Idle executor</NextText>
              </View>
            </View>
            <View testID="test-avatar" onPress={() => finishAvatar()}>
              <NextText>Load avatar</NextText>
            </View>
            <View testID="test-rebind" onPress={rebind}>
              <NextText>Rebind</NextText>
            </View>
            <NextText>{"asked:" + calls().join(",")}</NextText>
            <NextText>{`opened:${openedTaskId()}`}</NextText>
            <View testID="test-sub-counts">
              <NextText>{`subs:${subCount()} unsubs:${unsubCount()}`}</NextText>
            </View>
          </View>

          <NextRightSidebar
            tab={tab()}
            onTabChange={tab.set}
            conversationId={conversationIdSignal()}
            conversationName={
              conversationIdSignal() === "conv-eta" ? "eta" : "other"
            }
            captain={captain}
            isGroup={!captain}
            archived={false}
            stewardId="opus"
            members={membersSignal()}
            tasks={tasksSignal()}
            artifacts={[]}
            dockedTaskId=""
            onSelectTask={openedTaskId.set}
            onCreateTask={() => {}}
            onOpenArtifact={() => {}}
            onOpenCaptain={() => {}}
          />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
