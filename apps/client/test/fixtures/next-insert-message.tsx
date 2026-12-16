import type { AgentView, MemberView, MessageView } from "@eta/client-contracts";
import { host as nshHost, mount, signal, Text, View } from "nsh";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette } from "../../src/shared/theme";

const now = Date.now();

function Fixture() {
  const host = createHost();
  const failNext = signal(false);
  nshHost.on("fail-next", () => failNext.set(true));
  const sentCalls = signal<
    {
      conversationId: string;
      text: string;
      into?: string;
      mentions?: string[];
      mode?: string;
      clientId?: string;
    }[]
  >([]);

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const agents: AgentView[] = [
    { id: "ada", name: "Ada" } as AgentView,
    { id: "bob", name: "Bob" } as AgentView,
  ];

  const members: MemberView[] = [
    { agentId: "ada", sessionId: "s-ada", status: "working", lastSeq: 2 },
    { agentId: "bob", sessionId: "s-bob", status: "idle", lastSeq: 4 },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: list(agents),
      tasks: list([]),
      artifacts: list([]),
    },
  }));

  const messages = signal<MessageView[]>([
    {
      id: "u-active",
      conversationId: "conv-1",
      seq: 1,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Investigate the flaky build",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["ada"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 40_000,
      updatedAt: now - 40_000,
    },
    {
      id: "r-active",
      conversationId: "conv-1",
      seq: 2,
      kind: "message",
      author: "agent",
      agentId: "ada",
      text: "",
      thinking: "",
      status: "working",
      revision: 1,
      mentions: [],
      rootMessageId: "u-active",
      replyToId: "u-active",
      data: {},
      createdAt: now - 35_000,
      updatedAt: now - 35_000,
    },
    {
      id: "u-folded",
      conversationId: "conv-1",
      seq: 3,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Check Windows logs too",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["ada"],
      rootMessageId: null,
      replyToId: null,
      data: { into: "u-active" },
      createdAt: now - 30_000,
      updatedAt: now - 30_000,
    },
    {
      id: "u-idle",
      conversationId: "conv-1",
      seq: 4,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Finished question",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["bob"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 25_000,
      updatedAt: now - 25_000,
    },
    {
      id: "r-idle",
      conversationId: "conv-1",
      seq: 5,
      kind: "message",
      author: "agent",
      agentId: "bob",
      text: "All done.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "u-idle",
      replyToId: "u-idle",
      data: {},
      createdAt: now - 20_000,
      updatedAt: now - 20_000,
    },
    {
      id: "rev-active",
      conversationId: "conv-1",
      seq: 6,
      kind: "message",
      author: "system",
      agentId: null,
      text: "<captain-review>\n1. [task_stalled] Build stalled\n</captain-review>",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {
        captainReview: {
          reviews: [
            {
              id: "r1",
              kind: "task_stalled",
              body: "Build stalled on CI.",
              data: {},
            },
          ],
        },
      },
      createdAt: now - 15_000,
      updatedAt: now - 15_000,
    },
    {
      id: "r-rev",
      conversationId: "conv-1",
      seq: 7,
      kind: "message",
      author: "agent",
      agentId: "bob",
      text: "",
      thinking: "",
      status: "waiting_for_input",
      revision: 1,
      mentions: [],
      rootMessageId: "rev-active",
      replyToId: "rev-active",
      data: {},
      createdAt: now - 10_000,
      updatedAt: now - 10_000,
    },
    {
      id: "decided-row",
      conversationId: "conv-1",
      seq: 8,
      kind: "system",
      author: "system",
      agentId: null,
      text: "HIDDEN_DECIDED_ROW",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: { event: "task_draft_decided" },
      createdAt: now - 5_000,
      updatedAt: now - 5_000,
    },
    {
      id: "rev-ins-1",
      conversationId: "conv-1",
      seq: 9,
      kind: "message",
      author: "user",
      agentId: null,
      text: "First review addition",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["bob"],
      rootMessageId: null,
      replyToId: null,
      data: { into: "rev-active" },
      createdAt: now - 4_500,
      updatedAt: now - 4_500,
    },
    {
      id: "rev-ins-2",
      conversationId: "conv-1",
      seq: 10,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Second review addition",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["bob"],
      rootMessageId: null,
      replyToId: null,
      data: { into: "rev-active" },
      createdAt: now - 4_000,
      updatedAt: now - 4_000,
    },
    {
      id: "u-short",
      conversationId: "conv-1",
      seq: 11,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Hi",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["ada"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 3_500,
      updatedAt: now - 3_500,
    },
    {
      id: "u-short-ins",
      conversationId: "conv-1",
      seq: 12,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Please also check the full Windows and macOS runner logs for intermittent timeout regressions across worktrees",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["ada"],
      rootMessageId: null,
      replyToId: null,
      data: { into: "u-short" },
      createdAt: now - 3_000,
      updatedAt: now - 3_000,
    },
    {
      id: "u-long",
      conversationId: "conv-1",
      seq: 13,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Please investigate why the client test suite occasionally times out when multiple worktrees run in parallel on CI",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["ada"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 2_500,
      updatedAt: now - 2_500,
    },
    {
      id: "u-long-ins",
      conversationId: "conv-1",
      seq: 14,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Check logs",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["ada"],
      rootMessageId: null,
      replyToId: null,
      data: { into: "u-long" },
      createdAt: now - 2_000,
      updatedAt: now - 2_000,
    },
    {
      id: "u-compact",
      conversationId: "conv-1",
      seq: 15,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Ping",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["ada"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 1_500,
      updatedAt: now - 1_500,
    },
    {
      id: "u-compact-ins",
      conversationId: "conv-1",
      seq: 16,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Quick note",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["ada"],
      rootMessageId: null,
      replyToId: null,
      data: { into: "u-compact" },
      createdAt: now - 1_000,
      updatedAt: now - 1_000,
    },
  ]);

  host.call = (async (ns: string, method: string, params?: unknown) => {
    if (ns === "conversations" && method === "send") {
      const p = params as {
        conversationId: string;
        text: string;
        blocks?: unknown;
        into?: string;
        mentions?: string[];
        mode?: string;
        clientId?: string;
      };
      sentCalls.update((prev) => [...prev, p]);
      if (failNext()) {
        failNext.set(false);
        throw new Error("Simulated steer failure");
      }
      const created: MessageView = {
        id: `steer-${sentCalls().length}`,
        conversationId: p.conversationId,
        seq: messages().length + 1,
        kind: "message",
        author: "user",
        agentId: null,
        text: p.text,
        thinking: "",
        status: "done",
        revision: 1,
        mentions: p.mentions ?? [],
        rootMessageId: null,
        replyToId: null,
        data: {
          into: p.into,
          ...(Array.isArray(p.blocks) ? { blocks: p.blocks } : {}),
        },
        createdAt: now,
        updatedAt: now,
      };
      messages.update((prev) => [...prev, created]);
      return { message: created };
    }
    return {};
  }) as typeof host.call;

  function finishActive() {
    messages.update((prev) =>
      prev.map((m) => (m.id === "r-active" ? { ...m, status: "done" } : m)),
    );
  }

  const theme = signal<"light" | "dark">("light");
  const c = () => palette(theme());
  const lastCall = () => sentCalls().at(-1);
  const firstClientId = () => sentCalls()[0]?.clientId ?? "";
  const secondClientId = () => sentCalls()[1]?.clientId ?? "";

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 4 }}>
            <View
              testID="sim-theme-dark"
              role="button"
              onPress={() => theme.set(theme() === "light" ? "dark" : "light")}
            >
              <Text>Toggle theme</Text>
            </View>
            <View
              testID="sim-fail-next"
              role="button"
              onPress={() => failNext.set(true)}
            >
              <Text>Fail next</Text>
            </View>
            <View
              testID="sim-finish-active"
              role="button"
              onPress={finishActive}
            >
              <Text>Finish active</Text>
            </View>
            <Text>{`CALLS:${sentCalls().length}`}</Text>
            <Text>{`LAST_MODE:${lastCall()?.mode ?? ""}`}</Text>
            <Text>{`LAST_INTO:${lastCall()?.into ?? ""}`}</Text>
            <Text>{`LAST_BLOCKS:${JSON.stringify((lastCall() as { blocks?: unknown } | undefined)?.blocks ?? null)}`}</Text>
            <Text>{`LAST_MENTIONS:${(lastCall()?.mentions ?? []).join(",")}`}</Text>
            <Text>{`SAME_CLIENT_ID:${
              sentCalls().length >= 2 && firstClientId() === secondClientId()
            }`}</Text>
          </View>
          <NextMessageStream
            messages={messages()}
            members={members}
            onOpenArtifact={() => {}}
            onOpenTask={() => {}}
          />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
