import type {
  AgentView,
  ConversationSummary,
  MachineView,
  MemberView,
  MessageView,
  ProjectView,
  TimelineSection,
} from "@eta/client-contracts";
import { mount, Text, View } from "nsh";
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

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv]),
      "conversations.conv-eta": {
        sections: {
          timeline: {
            messages: [],
            held: [],
            hasMore: false,
          } satisfies TimelineSection,
          members,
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
      agents: list([{ id: "neon", name: "Neon" } as AgentView]),
      projects: list([project]),
      machines: list([machine]),
      tasks: list([]),
      artifacts: list([]),
    },
  }));

  let seq = 0;

  function setTimeline(next: MessageView[]) {
    host.state.update((s) => {
      const target = s.targets["conversations.conv-eta"];
      if (!target) return s;
      return {
        ...s,
        targets: {
          ...s.targets,
          "conversations.conv-eta": {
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

  function currentMessages(): MessageView[] {
    const timeline = host.section<TimelineSection>(
      "conversations.conv-eta",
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
      setTimeline([...currentMessages(), userMsg]);
      return { message: userMsg } as T;
    }
    return {} as T;
  };

  function startPartialStream() {
    seq += 1;
    // Simulate a newly-arrived streaming frame where data/text/thinking may be partial
    const partial = {
      id: `m-agent-${seq}`,
      conversationId: "conv-eta",
      seq,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "",
      thinking: undefined,
      data: undefined,
      createdAt: now + seq * 1000,
    } as unknown as MessageView;
    setTimeline([...currentMessages(), partial]);
  }

  function appendStreamChunk() {
    const msgs = currentMessages();
    const last = msgs[msgs.length - 1];
    if (!last) return;
    const updated: MessageView = {
      ...last,
      text: `${last.text ?? ""}Streaming reply chunk. `,
      thinking: "",
      data: {
        activity: [
          {
            type: "tool",
            id: "step-1",
            name: "read_file",
            input: {},
            status: "completed",
          },
        ],
      },
    };
    setTimeline([...msgs.slice(0, -1), updated]);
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
              onPress={startPartialStream}
            >
              <Text>Start stream</Text>
            </View>
            <View
              testID="sim-stream-chunk"
              role="button"
              onPress={appendStreamChunk}
            >
              <Text>Stream chunk</Text>
            </View>
          </View>
          <NextChatPage
            conversationId="conv-eta"
            onNavigateTasks={() => {}}
            onNavigateCaptain={() => {}}
          />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
