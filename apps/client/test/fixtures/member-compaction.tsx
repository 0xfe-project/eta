import type {
  AgentView,
  CompactResult,
  ConversationSummary,
  SessionCompaction,
} from "@eta/client-contracts";
import { memberSnapshot } from "../../../../test/fixtures/member-context";
import { mount, signal, Text, View } from "nsh";
import { NotificationHost } from "../../src/components/notifications";
import { Conversation } from "../../src/pages/chat/conversation";
import { createHost, Host } from "../../src/services/host";

const summary: ConversationSummary = {
  id: "group",
  projectId: "project",
  kind: "group",
  name: "Website redesign",
  archived: false,
  stewardId: "ada",
  participants: [
    { agentId: "ada", sessionId: "s-ada", lastSeq: 0, status: "idle" },
    { agentId: "qi", sessionId: "s-qi", lastSeq: 0, status: "idle" },
  ],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: 0,
  updatedAt: 0,
};

const agent = (id: string, name: string) => ({ id, name }) as AgentView;

const idle = (
  manual: SessionCompaction["manual"] = { supported: true },
): SessionCompaction => ({ active: null, last: null, manual });

/** A session's view: the reading (`used` of 128,000) and what it says of its compaction. */
const session = (
  id: string,
  compaction: SessionCompaction,
  used: number | null = 64000,
) => {
  const { context, spend } = memberSnapshot(id, "acp");
  return {
    sections: {
      context:
        used === null
          ? { ...context, used: null, reason: "compacted" }
          : { ...context, used },
      spend,
      compaction,
      tools: [],
      model: { id: "fake:m", thinkingLevel: "off" },
    },
    revisions: {},
    version: 0,
  };
};

function Fixture() {
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });
  const set = (id: string, view: ReturnType<typeof session>) =>
    host.state.update((s) => ({
      ...s,
      targets: { ...s.targets, [`sessions.${id}`]: view },
    }));
  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([summary]),
      agents: list([agent("ada", "Ada"), agent("qi", "Qi")]),
      "sessions.s-ada": session("s-ada", idle()),
      "sessions.s-qi": session(
        "s-qi",
        idle({ supported: false, reason: "no completion signal" }),
      ),
      "conversations.group": {
        sections: { timeline: { messages: [], hasMore: false, held: [] } },
        revisions: {},
        version: 0,
      },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  const calls = signal<string[]>([]);
  let answer: ((result: CompactResult) => void) | undefined;
  let refuse: ((problem: Error) => void) | undefined;
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    const { session: id } = (args ?? {}) as { session?: string };
    if (target !== "sessions" || action !== "compact") return undefined as T;
    calls.update((all) => [...all, `${target}.${action}:${id ?? ""}`]);
    // The host says it is compacting before it answers, as its view is pushed on the event.
    set(
      "s-ada",
      session(
        "s-ada",
        {
          ...idle(),
          active: { reason: "manual", startedAt: 1 },
        },
        null,
      ),
    );
    return await new Promise<T>((resolve, reject) => {
      answer = (result) => resolve(result as T);
      refuse = reject;
    });
  };
  const ends = () => {
    set(
      "s-ada",
      session(
        "s-ada",
        {
          ...idle(),
          last: {
            reason: "manual",
            status: "completed",
            endedAt: 2,
            tokensBefore: 64000,
          },
        },
        16000,
      ),
    );
    answer?.({ session: "s-ada", compacted: true });
  };
  const fails = () => {
    set("s-ada", session("s-ada", idle()));
    refuse?.(new Error("the model is down"));
  };
  const autoStarts = () =>
    set(
      "s-ada",
      session("s-ada", {
        ...idle(),
        active: { reason: "threshold", startedAt: 3 },
      }),
    );
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <View role="button" accessibilityLabel="Compaction ends" onPress={ends}>
          <Text>Compaction ends</Text>
        </View>
        <View
          role="button"
          accessibilityLabel="Compaction fails"
          onPress={fails}
        >
          <Text>Compaction fails</Text>
        </View>
        <View
          role="button"
          accessibilityLabel="Host compacts on its own"
          onPress={autoStarts}
        >
          <Text>Host compacts on its own</Text>
        </View>
        <Text>{`calls:${calls().join(",")}`}</Text>
        <Conversation
          id="group"
          layout="desktop"
          onTask={noop}
          onRelatedTask={noop}
          onAccessLost={noop}
          onRoutines={noop}
          onCloseTask={noop}
        />
        <NotificationHost />
      </View>
    </Host.Provider>
  );
}
mount(Fixture);
