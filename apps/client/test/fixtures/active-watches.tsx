import type {
  AgentView,
  ConversationWatchView,
  MemberView,
} from "@eta/client-contracts";
import { mount, signal, Text, View, windowSize } from "nsh";
import { Composer } from "../../src/pages/chat/composer";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette } from "../../src/shared/theme";

const baseNow = Date.now();

function makeWatch(
  index: number,
  mode: ConversationWatchView["mode"] = "timer",
): ConversationWatchView {
  const delta =
    index === 1 ? 6_480_000 : index === 2 ? 240_000 : index * 900_000;
  return {
    id: `w-${index}`,
    agentId: index % 2 === 0 ? "fable" : "neon",
    turnMessageId: null,
    mode,
    summary:
      index === 1
        ? "Waiting for PR #1642 checks"
        : index === 2
          ? "Check staging health"
          : `Watch #${index} status`,
    phaseLabel: mode === "timer" ? "wake at soon" : "pending",
    createdAt: baseNow - 60_000,
    deadlineAt: baseNow + (mode === "timer" ? delta : 7_200_000),
    lastCheckedAt: mode === "timer" ? null : baseNow - 5_000,
    nextCheckAt: baseNow + delta,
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
    { agentId: "neon", sessionId: "s-1", lastSeq: 0, status: "idle" },
    { agentId: "fable", sessionId: "s-2", lastSeq: 0, status: "idle" },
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
      "conversations.conv-1": {
        sections: {
          watches: [] as ConversationWatchView[],
        },
        revisions: {},
        version: 0,
      },
      agents: list([
        { id: "neon", name: "Neon" } as AgentView,
        { id: "fable", name: "Fable" } as AgentView,
      ]),
    },
  }));

  host.call = (async (
    target: string,
    action: string,
    args: Record<string, unknown>,
  ) => {
    if (target === "conversations" && action === "cancelWatch") {
      const watchId = String(args.watchId);
      lastCancel.set(`${String(args.conversationId)}:${watchId}`);
      const current = host.list<ConversationWatchView>(
        "conversations.conv-1",
        "watches",
      );
      setWatches(current.filter((w) => w.id !== watchId));
      return {
        conversationId: String(args.conversationId),
        watchId,
        cancelled: true,
      };
    }
    return {};
  }) as typeof host.call;

  return (
    <Palette.Provider value={() => palette(theme())}>
      <Host.Provider value={host}>
        <View style={{ ...grow, justifyContent: "space-between" }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            <View
              testID="set-watches-0"
              role="button"
              accessibilityLabel="Set 0 watches"
              onPress={() => setWatches([])}
            >
              <Text>W0</Text>
            </View>
            <View
              testID="set-watches-1"
              role="button"
              accessibilityLabel="Set 1 watch"
              onPress={() => setWatches([makeWatch(1, "declarative")])}
            >
              <Text>W1</Text>
            </View>
            <View
              testID="set-watches-3"
              role="button"
              accessibilityLabel="Set 3 watches"
              onPress={() =>
                setWatches([
                  makeWatch(1, "declarative"),
                  makeWatch(2, "timer"),
                  makeWatch(3, "event"),
                ])
              }
            >
              <Text>W3</Text>
            </View>
            <View
              testID="toggle-theme"
              role="button"
              accessibilityLabel="Toggle theme"
              onPress={() =>
                theme.update((prev) => (prev === "light" ? "dark" : "light"))
              }
            >
              <Text>Theme</Text>
            </View>
            <Text testID="last-cancel">{lastCancel()}</Text>
          </View>
          <Composer
            id="conv-1"
            name="Alpha"
            members={members}
            group
            tablet={windowSize().width >= 600 && windowSize().width < 1200}
            phone={windowSize().width < 600}
            writing={false}
            held={[]}
          />
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(() => <Fixture />);
