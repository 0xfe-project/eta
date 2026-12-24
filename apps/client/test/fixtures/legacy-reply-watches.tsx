import type {
  AgentView,
  ConversationSummary,
  ConversationWatchView,
  MemberView,
  MessageView,
  ProjectView,
  TimelineSection,
} from "@eta/client-contracts";
import { mount, signal, Text, View, windowSize } from "nsh";
import { palette, Palette } from "../../src/components/theme";
import { Conversation } from "../../src/pages/chat/conversation";
import { createHost, Host } from "../../src/services/host";
import { grow } from "../../src/shared/theme";

const baseNow = Date.now();

function makeBoundWatch(
  index: number,
  turnMessageId: string | null,
  mode: ConversationWatchView["mode"] = "timer",
  overrides?: Partial<ConversationWatchView>,
): ConversationWatchView {
  const delta =
    mode === "declarative" ? 45_000 : mode === "timer" ? 240_000 : 7_200_000;
  return {
    id: `w-${index}`,
    agentId: "neon",
    turnMessageId,
    mode,
    summary: `Background trigger ${index}`,
    currentState:
      mode === "declarative" ? "ci" : mode === "event" ? "waiting" : "waiting",
    phaseLabel:
      mode === "timer"
        ? "wake at soon"
        : mode === "event"
          ? "Waiting for reply"
          : "CI running",
    intervalMs: mode === "declarative" ? 60_000 : null,
    consecutiveFailures: 0,
    lastError: null,
    createdAt: baseNow - (10 - index) * 1000,
    deadlineAt: baseNow + (mode === "timer" ? delta : 7_200_000),
    lastCheckedAt: mode === "timer" ? null : baseNow - 5_000,
    nextCheckAt: baseNow + delta,
    ...overrides,
  };
}

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  const theme = signal<"light" | "dark">("light");
  const lastCancel = signal("");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const members: MemberView[] = [
    { agentId: "neon", sessionId: "s-1", lastSeq: 3, status: "idle" },
  ];

  const conv1: ConversationSummary = {
    id: "conv-1",
    projectId: "proj-1",
    kind: "group",
    name: "Alpha",
    archived: false,
    stewardId: "neon",
    participants: members,
    lastSeq: 3,
    readSeq: 3,
    unread: 0,
    preview: "Second reply",
    lastMessageAt: baseNow,
    createdAt: baseNow - 60_000,
    updatedAt: baseNow,
  };

  const messages: MessageView[] = [
    {
      id: "user-1",
      conversationId: "conv-1",
      seq: 1,
      kind: "message",
      author: "user",
      status: "done",
      revision: 1,
      agentId: null,
      text: "Arm 3 background triggers",
      thinking: "",
      rootMessageId: "user-1",
      replyToId: null,
      mentions: ["neon"],
      createdAt: baseNow - 30_000,
      updatedAt: baseNow - 30_000,
      data: {},
    },
    {
      id: "reply-1",
      conversationId: "conv-1",
      seq: 2,
      kind: "message",
      author: "agent",
      status: "done",
      revision: 1,
      agentId: "neon",
      text: "Armed three lightweight background triggers for this conversation.",
      thinking: "",
      rootMessageId: "user-1",
      replyToId: "user-1",
      mentions: [],
      createdAt: baseNow - 20_000,
      updatedAt: baseNow - 20_000,
      data: {},
    },
    {
      id: "reply-2",
      conversationId: "conv-1",
      seq: 3,
      kind: "message",
      author: "agent",
      status: "done",
      revision: 1,
      agentId: "neon",
      text: "A regular follow-up reply with no triggers attached.",
      thinking: "",
      rootMessageId: "user-1",
      replyToId: "user-1",
      mentions: [],
      createdAt: baseNow - 10_000,
      updatedAt: baseNow - 10_000,
      data: {},
    },
  ];

  function setWatches(items: ConversationWatchView[]) {
    host.state.update((s) => {
      const prev = s.targets["conversations.conv-1"];
      if (!prev) return s;
      return {
        ...s,
        targets: {
          ...s.targets,
          "conversations.conv-1": {
            ...prev,
            sections: {
              ...prev.sections,
              watches: items,
            },
          },
        },
      };
    });
  }

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv1]),
      "conversations.conv-1": {
        sections: {
          info: {
            id: "conv-1",
            projectId: "proj-1",
            kind: "group",
            name: "Alpha",
            archived: false,
            stewardId: "neon",
            readSeq: 3,
            lastSeq: 3,
            createdAt: baseNow - 60_000,
            updatedAt: baseNow,
          },
          members,
          timeline: {
            messages,
            held: [],
            hasMore: false,
          } satisfies TimelineSection,
          watches: [] as ConversationWatchView[],
        },
        revisions: {},
        version: 0,
      },
      agents: list([{ id: "neon", name: "Neon" } as AgentView]),
      projects: list([
        {
          id: "proj-1",
          name: "Eta",
          path: "/tmp/eta",
          machineId: "m-1",
        } as ProjectView,
      ]),
      tasks: list([]),
      artifacts: list([]),
      inbox: list([]),
      pending: list([]),
      channels: list([]),
      routines: list([]),
      captain: { sections: { operations: [] }, revisions: {}, version: 0 },
    },
  }));

  const originalCall = host.call.bind(host);
  host.call = (async (plugin: string, method: string, args?: unknown) => {
    if (plugin === "conversations" && method === "cancelWatch") {
      const { conversationId, watchId } = args as {
        conversationId: string;
        watchId: string;
      };
      lastCancel.set(`${conversationId}:${watchId}`);
      const current = host.list<ConversationWatchView>(
        "conversations.conv-1",
        "watches",
      );
      setWatches(current.filter((w) => w.id !== watchId));
      return { conversationId, watchId, cancelled: true };
    }
    if (plugin === "conversations" && method === "read") {
      return { ok: true };
    }
    if (plugin === "conversations" && method === "skills") {
      return { skills: [] };
    }
    return originalCall(plugin as never, method as never, args as never);
  }) as typeof host.call;

  const c = () => palette(theme());
  const layout = () =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1080
        ? "tablet"
        : "desktop";

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            <View
              testID="set-watches-0"
              role="button"
              onPress={() => setWatches([])}
            >
              <Text>0</Text>
            </View>
            <View
              testID="set-watches-3"
              role="button"
              onPress={() =>
                setWatches([
                  makeBoundWatch(1, "reply-1", "declarative"),
                  makeBoundWatch(2, "reply-1", "timer"),
                  makeBoundWatch(3, "reply-1", "event"),
                ])
              }
            >
              <Text>3</Text>
            </View>
            <View
              testID="set-watches-error"
              role="button"
              onPress={() =>
                setWatches([
                  makeBoundWatch(1, "reply-1", "declarative", {
                    phaseLabel: "Health probe",
                    intervalMs: 30_000,
                    consecutiveFailures: 2,
                    lastError: "HTTP 502 Bad Gateway",
                    nextCheckAt: baseNow + 240_000,
                    deadlineAt: baseNow + 3_600_000,
                  }),
                ])
              }
            >
              <Text>err</Text>
            </View>
            <View
              testID="toggle-theme"
              role="button"
              onPress={() => theme.set(theme() === "light" ? "dark" : "light")}
            >
              <Text>{theme()}</Text>
            </View>
            <Text testID="last-cancel">{lastCancel()}</Text>
          </View>
          <View style={grow}>
            <Conversation
              id="conv-1"
              layout={layout()}
              onTask={() => {}}
              onRelatedTask={() => {}}
              onAccessLost={() => {}}
              onRoutines={() => {}}
              onCloseTask={() => {}}
            />
          </View>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
