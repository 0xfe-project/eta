import type {
  AgentView,
  ConversationSummary,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import type { ChatWidth } from "../../src/shared/appearance-types";
import { mount, signal, Text, View } from "nsh";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

function Fixture() {
  const host = createHost();
  const chatWidth = signal<ChatWidth>("standard");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const conv: ConversationSummary = {
    id: "conv-width",
    projectId: "proj-1",
    kind: "group",
    name: "width-test",
    archived: false,
    stewardId: "neon",
    participants: [
      {
        agentId: "neon",
        sessionId: "sess-neon",
        lastSeq: 2,
        status: "idle",
      },
    ],
    lastSeq: 2,
    readSeq: 2,
    unread: 0,
    preview: "Testing chatWidth",
    lastMessageAt: now,
    createdAt: now - 60_000,
    updatedAt: now,
  };

  const messages: MessageView[] = [
    {
      id: "m1",
      conversationId: "conv-width",
      seq: 1,
      author: "user",
      agentId: null,
      kind: "message",
      text: "Check the chat column width across all Appearance presets.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 30_000,
      updatedAt: now - 30_000,
    },
    {
      id: "m2",
      conversationId: "conv-width",
      seq: 2,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "Both the message stream and the composer should align to the shared chatMaxWidth.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 10_000,
      updatedAt: now - 10_000,
    },
  ];

  const members: MemberView[] = [
    {
      agentId: "neon",
      sessionId: "sess-neon",
      status: "idle",
      lastSeq: 2,
    },
  ];

  const agents: AgentView[] = [
    {
      id: "neon",
      name: "Neon",
    } as AgentView,
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv]),
      agents: list(agents),
      projects: list([]),
      inbox: list([]),
      tasks: list([]),
      routines: list([]),
      artifacts: list([]),
      machines: list([]),
      plugins: list([]),
      "conversations.conv-width": {
        sections: {
          info: {
            id: "conv-width",
            kind: "group",
            name: "width-test",
            archived: false,
            stewardId: "neon",
          },
          members: list(members),
          timeline: {
            messages,
            held: [],
            hasMore: false,
          },
        },
        revisions: {},
        version: 1,
      },
    },
  }));

  const widths: ChatWidth[] = ["extra-narrow", "compact", "standard", "wide"];
  const c = () => palette("light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            {widths.map((w) => (
              <View
                testID={`set-width-${w}`}
                role="button"
                accessibilityLabel={`width-${w}`}
                onPress={() => chatWidth.set(w)}
                style={{ paddingHorizontal: 8, paddingVertical: 4 }}
              >
                <Text>{w}</Text>
              </View>
            ))}
          </View>
          <NextChatPage
            conversationId="conv-width"
            chatWidth={chatWidth()}
            onNavigateCaptain={() => {}}
          />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
