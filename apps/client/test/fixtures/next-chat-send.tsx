import type {
  AgentView,
  ConversationSummary,
  MachineView,
  MemberView,
  MessageView,
  ProjectView,
  TimelineSection,
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette } from "../../src/shared/theme";

const now = Date.now();

function Fixture() {
  const host = createHost();

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const conv: ConversationSummary = {
    id: "conv-eta",
    projectId: "proj-1",
    kind: "group",
    name: "eta",
    archived: false,
    stewardId: "neon",
    participants: [
      {
        agentId: "neon",
        sessionId: "sess-neon",
        lastSeq: 0,
        status: "idle",
      },
    ],
    lastSeq: 0,
    readSeq: 0,
    unread: 0,
    preview: "",
    lastMessageAt: now,
    createdAt: now - 60_000,
    updatedAt: now,
  };

  const members: MemberView[] = [
    {
      agentId: "neon",
      sessionId: "sess-neon",
      lastSeq: 0,
      status: "idle",
    },
  ];

  const project = {
    id: "proj-1",
    name: "eta",
    path: "~/Developer/eta",
    machineId: "m-local",
    createdAt: now - 60_000,
    updatedAt: now,
  } as ProjectView;

  const machine = {
    id: "m-local",
    name: "mac-studio",
    kind: "primary",
    status: "online",
  } as MachineView;

  const activeConvId = signal("conv-eta");
  const convShort: ConversationSummary = {
    ...conv,
    id: "conv-short",
    name: "short",
  };
  const convLong: ConversationSummary = {
    ...conv,
    id: "conv-long",
    name: "long",
  };
  const longMessages: MessageView[] = Array.from({ length: 50 }, (_, i) => ({
    id: `m-long-${i + 1}`,
    conversationId: "conv-long",
    seq: i + 1,
    author: i % 2 === 0 ? "user" : "agent",
    agentId: i % 2 === 0 ? null : "neon",
    kind: "message",
    text: `Long history message #${i + 1}`,
    thinking: "",
    data: {},
    createdAt: now - (50 - i) * 1000,
  })) as MessageView[];

  const makeConvTarget = (id: string, name: string, msgs: MessageView[]) => ({
    sections: {
      timeline: {
        messages: msgs,
        held: [],
        hasMore: false,
      } satisfies TimelineSection,
      members,
      info: {
        id,
        kind: "group" as const,
        name,
        projectId: "proj-1",
        archived: false,
      },
    },
    revisions: {},
    version: 0,
  });

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv, convShort, convLong]),
      "conversations.conv-eta": makeConvTarget("conv-eta", "eta", []),
      "conversations.conv-short": makeConvTarget("conv-short", "short", [
        {
          id: "m-short-1",
          conversationId: "conv-short",
          seq: 1,
          author: "agent",
          agentId: "neon",
          kind: "message",
          text: "Short conversation hello",
          thinking: "",
          data: {},
          createdAt: now - 1000,
        } as MessageView,
      ]),
      "conversations.conv-long": makeConvTarget(
        "conv-long",
        "long",
        longMessages,
      ),
      agents: list([{ id: "neon", name: "Neon" } as AgentView]),
      projects: list([project]),
      machines: list([machine]),
      tasks: list([]),
      artifacts: list([]),
    },
  }));

  let seq = 100;

  function setTimeline(convId: string, next: MessageView[]) {
    host.state.update((s) => {
      const key = `conversations.${convId}`;
      const target = s.targets[key];
      if (!target) return s;
      return {
        ...s,
        targets: {
          ...s.targets,
          [key]: {
            ...target,
            version: target.version + 1,
            sections: {
              ...target.sections,
              timeline: { messages: next, held: [], hasMore: false },
            },
          },
        },
      };
    });
  }

  function currentMessages(convId = activeConvId()): MessageView[] {
    const timeline = host.section<TimelineSection>(
      `conversations.${convId}`,
      "timeline",
    );
    return timeline?.messages ?? [];
  }

  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (target === "conversations" && action === "send") {
      const payload = args as { conversationId: string; text: string };
      seq += 1;
      const userMsg = {
        id: `m-user-${seq}`,
        conversationId: payload.conversationId,
        seq,
        author: "user",
        agentId: null,
        kind: "message",
        text: payload.text,
        thinking: "",
        data: {},
        createdAt: now + seq * 1000,
      } as MessageView;
      setTimeline(payload.conversationId, [
        ...currentMessages(payload.conversationId),
        userMsg,
      ]);
      return { message: userMsg } as T;
    }
    return {} as T;
  };

  function startPartialStream(working = false) {
    seq += 1;
    const convId = activeConvId();
    // Simulate a newly-arrived streaming frame where data/text/thinking may be partial
    const partial = {
      id: `m-agent-${seq}`,
      conversationId: convId,
      seq,
      author: "agent",
      agentId: "neon",
      kind: "message",
      status: working ? "working" : undefined,
      text: "",
      thinking: undefined,
      data: working ? {} : undefined,
      createdAt: now + seq * 1000,
    } as unknown as MessageView;
    setTimeline(convId, [...currentMessages(convId), partial]);
  }

  function appendStreamChunk() {
    const convId = activeConvId();
    const msgs = currentMessages(convId);
    const last = msgs[msgs.length - 1];
    if (!last) return;
    const updated: MessageView = {
      ...last,
      status: "done",
      text: `${last.text ?? ""}Streaming reply chunk.`,
      thinking: "",
      data: {
        activity: [
          {
            type: "tool",
            id: "step-1",
            name: "read_file",
            input: {},
            status: "done",
          },
        ],
      },
    };
    setTimeline(convId, [...msgs.slice(0, -1), updated]);
  }

  const c = () => palette("light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={grow}>
          <View style={{ flexDirection: "row", gap: 8, padding: 4 }}>
            <View
              testID="sim-stream-start"
              role="button"
              onPress={() => startPartialStream(false)}
            >
              <Text>Start stream</Text>
            </View>
            <View
              testID="sim-working-start"
              role="button"
              onPress={() => startPartialStream(true)}
            >
              <Text>Start working</Text>
            </View>
            <View
              testID="sim-stream-chunk"
              role="button"
              onPress={appendStreamChunk}
            >
              <Text>Stream chunk</Text>
            </View>
            <View
              testID="sim-switch-short"
              role="button"
              onPress={() => activeConvId.set("conv-short")}
            >
              <Text>Switch short</Text>
            </View>
            <View
              testID="sim-switch-long"
              role="button"
              onPress={() => activeConvId.set("conv-long")}
            >
              <Text>Switch long</Text>
            </View>
            <View
              testID="sim-switch-empty"
              role="button"
              onPress={() => activeConvId.set("conv-eta")}
            >
              <Text>Switch empty</Text>
            </View>
          </View>
          <NextChatPage
            conversationId={activeConvId()}
            onNavigateCaptain={() => {}}
          />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
