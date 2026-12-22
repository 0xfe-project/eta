import type { AgentView, MemberView, MessageView } from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import { Message } from "../../src/pages/chat/message";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const base = (overrides: Partial<MessageView>): MessageView =>
  ({
    id: "m",
    conversationId: "conv-a",
    seq: 1,
    kind: "message",
    author: "agent",
    agentId: "neon",
    text: "body",
    thinking: "",
    status: "done",
    revision: 0,
    mentions: [],
    rootMessageId: "m",
    replyToId: null,
    data: {},
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  }) as MessageView;

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  const mode = signal<"next" | "legacy">("next");
  const view = signal<"group" | "inbound">("group");

  const agents: AgentView[] = [
    {
      id: "neon",
      name: "Neon",
      systemRole: null,
      avatarSeed: "seed-neon",
    } as AgentView,
    {
      id: "gold",
      name: "Gold",
      systemRole: null,
      avatarSeed: "seed-gold",
    } as AgentView,
    {
      id: "captain",
      name: "Captain",
      systemRole: "captain",
      avatarSeed: "seed-captain",
    } as AgentView,
  ];
  const groupMembers: MemberView[] = [
    { agentId: "neon", sessionId: "s-neon", status: "idle", lastSeq: 1 },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: { sections: { list: agents }, revisions: {}, version: 0 },
      channels: { sections: { list: [] }, revisions: {}, version: 0 },
    },
  }));

  const outboundSteward = base({
    id: "msg-out-steward",
    seq: 1,
    author: "agent",
    agentId: "neon",
    text: "Checking Beta deploy flags.",
    data: {
      groupCoordinationOutbound: {
        requestId: "req-s1",
        mode: "steward",
        toConversationId: "conv-b",
        toConversationName: "Beta",
        toAgentId: "gold",
        toAgentName: "Gold",
        hopDepth: 1,
      },
    },
  });
  const resolutionSteward = base({
    id: "msg-res-steward",
    seq: 2,
    author: "system",
    agentId: null,
    text: "Beta flags are green.",
    data: {
      groupCoordinationResolution: {
        requestId: "req-s1",
        mode: "steward",
        status: "resolved",
        fromConversationId: "conv-b",
        fromConversationName: "Beta",
        fromAgentId: "gold",
        fromAgentName: "Gold",
        toAgentId: "neon",
        toAgentName: "Neon",
      },
    },
  });
  const declinedSteward = base({
    id: "msg-dec-steward",
    seq: 3,
    author: "system",
    agentId: null,
    text: "Beta freeze active.",
    data: {
      groupCoordinationResolution: {
        requestId: "req-s2",
        mode: "steward",
        status: "declined",
        fromConversationId: "conv-b",
        fromConversationName: "Beta",
        fromAgentId: "gold",
        fromAgentName: "Gold",
        toAgentId: "neon",
        toAgentName: "Neon",
      },
    },
  });
  const outboundCaptain = base({
    id: "msg-out-cap",
    seq: 4,
    author: "agent",
    agentId: "neon",
    text: "Please coordinate with Group B.",
    data: {
      groupCoordinationOutbound: {
        requestId: "req-c1",
        mode: "captain",
        targetHint: "Group B",
        hopDepth: 1,
      },
    },
  });
  const resolutionCaptain = base({
    id: "msg-res-cap",
    seq: 5,
    author: "captain",
    agentId: "captain",
    text: "Group B confirmed flags are green.",
    data: {
      captainRequestResolution: {
        requestId: "req-c1",
        status: "resolved",
        toAgentId: "neon",
        toAgentName: "Neon",
      },
    },
  });
  const declinedCaptain = base({
    id: "msg-dec-cap",
    seq: 6,
    author: "captain",
    agentId: "captain",
    text: "Cannot approve prod change yet.",
    data: {
      captainRequestResolution: {
        requestId: "req-c2",
        status: "declined",
        toAgentId: "neon",
        toAgentName: "Neon",
      },
    },
  });
  const inbound = base({
    id: "msg-in",
    conversationId: "conv-captain",
    seq: 7,
    author: "system",
    agentId: null,
    text: "RAW INTERNAL PROMPT requestId: req-c1",
    data: {
      groupCoordinationInbound: {
        requestId: "req-c1",
        mode: "captain",
        fromConversationId: "conv-a",
        fromConversationName: "Alpha",
        fromAgentId: "neon",
        fromAgentName: "Neon",
        hopDepth: 1,
        requestText: "Need Group B to verify deploy flags.",
        targetHint: "Group B",
      },
    },
  });

  const shownMessages = () =>
    view() === "group"
      ? [
          outboundSteward,
          resolutionSteward,
          declinedSteward,
          outboundCaptain,
          resolutionCaptain,
          declinedCaptain,
        ]
      : [inbound];
  const c = () => palette("light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1 }}>
          <View
            testID="switch-ui"
            role="button"
            accessibilityLabel="Switch UI"
            onPress={() => mode.set(mode() === "next" ? "legacy" : "next")}
          >
            <Text>Switch UI</Text>
          </View>
          <View
            testID="switch-view"
            role="button"
            accessibilityLabel="Switch View"
            onPress={() => view.set(view() === "group" ? "inbound" : "group")}
          >
            <Text>Switch View</Text>
          </View>
          <If
            when={mode() === "next"}
            else={
              <View style={{ flex: 1 }}>
                <Each of={shownMessages()} key={(m) => m.id}>
                  {(m) => (
                    <Message
                      item={m()}
                      additions={[]}
                      canInsert={false}
                      onInsert={() => {}}
                      members={view() === "group" ? groupMembers : []}
                      captain={view() === "inbound"}
                      phone={false}
                      onArtifact={() => {}}
                      onWidgetDraft={() => {}}
                      onTask={() => {}}
                      onReadDraft={() => {}}
                      onMember={() => {}}
                      registerAction={() => () => {}}
                    />
                  )}
                </Each>
              </View>
            }
          >
            <NextMessageStream
              conversationId={view() === "group" ? "conv-a" : "conv-captain"}
              isCaptainConversation={view() === "inbound"}
              messages={shownMessages()}
              members={view() === "group" ? groupMembers : []}
              onOpenArtifact={() => {}}
              onOpenTask={() => {}}
            />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
