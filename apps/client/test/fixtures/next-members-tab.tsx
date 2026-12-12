import type {
  AgentView,
  BoardTaskView,
  CaptainIdentitySection,
  ContextReading,
  ConversationSummary,
  MemberView,
  StoredTask,
} from "@eta/client-contracts";
import type { Wire } from "@eta/client-contracts/wire";
import type { NextRightTab } from "../../src/next/pages/chat/right-sidebar";
import { mount, signal, View } from "nsh";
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
  const subCount = signal(0);
  const unsubCount = signal(0);

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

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

  const tasks: BoardTaskView[] = [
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
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv]),
      "conversations.conv-eta": {
        sections: {
          members: { list: membersSignal() },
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
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        { id: "opus", name: "Opus" } as AgentView,
        { id: "reviewer", name: "Reviewer" } as AgentView,
        { id: "executor", name: "Executor" } as AgentView,
      ]),
      tasks: list(tasks),
      artifacts: list([]),
      inbox: list([]),
      captain: {
        sections: { identity: captainIdentity },
        revisions: {},
        version: 0,
      },
    },
  }));

  host.call = async () => ({}) as never;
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
            </View>
            <View testID="test-sub-counts">
              <NextText>{`subs:${subCount()} unsubs:${unsubCount()}`}</NextText>
            </View>
          </View>

          <NextRightSidebar
            tab={tab()}
            onTabChange={tab.set}
            conversationId="conv-eta"
            conversationName="eta"
            isGroup={true}
            archived={false}
            stewardId="opus"
            members={membersSignal()}
            tasks={tasks}
            artifacts={[]}
            dockedTaskId=""
            onSelectTask={() => {}}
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
