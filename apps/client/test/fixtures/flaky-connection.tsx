import type { ConversationSummary, MessageView } from "@eta/client-contracts";
import type { WireSocketEvents } from "@eta/client-contracts/wire";
import { mount, signal, Text, View } from "nsh";
import { Button } from "../../src/components";
import { Conversation } from "../../src/pages/chat/conversation";
import { ReconnectingBanner } from "../../src/pages/connection/reconnecting-banner";
import { createHost, followSession, Host } from "../../src/services/host";

const summary: ConversationSummary = {
  id: "group",
  projectId: "project",
  kind: "group",
  name: "Website redesign",
  archived: false,
  stewardId: "Ada",
  participants: [
    { agentId: "Ada", sessionId: null, lastSeq: 0, status: "idle" },
  ],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: 0,
  updatedAt: 0,
};

const cachedMessage: MessageView = {
  id: "m-cached",
  conversationId: "group",
  seq: 1,
  kind: "message",
  author: "user",
  agentId: null,
  text: "Cached message",
  thinking: "",
  status: "done",
  revision: 1,
  mentions: [],
  rootMessageId: "m-cached",
  replyToId: null,
  data: {},
  createdAt: 0,
  updatedAt: 0,
};

function BackgroundSessionProbe(props: {
  sessionId: () => string | undefined;
}) {
  followSession(props.sessionId);
  return null;
}

/**
 * A phone's conversation page on a host it reaches through sockets the test
 * drives with the buttons above it: "Greet" (the host says hello without a cached
 * timeline), "Greet cached" (hello with a cached timeline), "Greet with heartbeat"
 * (a host that answers pings, which never answers here), "Drop" (the socket closes),
 * "Action" (a user-initiated action), and "Background" (silent background calls:
 * checkUpgrade + followSession resync).
 */
function Fixture() {
  const sockets: WireSocketEvents[] = [];
  const attempts = signal(0);
  const probeSession = signal<string | undefined>(undefined);
  const host = createHost({
    openSocket: (_address, events) => {
      sockets.push(events);
      attempts.set(sockets.length);
      return { send: () => {}, close: () => {} };
    },
  });
  const greet = (options: { heartbeat?: boolean; cached?: boolean } = {}) => {
    host.reconnect();
    sockets.at(-1)?.message(
      JSON.stringify({
        type: "hello",
        ops: ["upgrade.check"],
        mounted: [],
        state: {
          conversations: {
            sections: { list: [summary] },
            revisions: { list: "1" },
          },
          ...(options.cached
            ? {
                "conversations.group": {
                  sections: {
                    timeline: {
                      messages: [cachedMessage],
                      hasMore: false,
                      held: [],
                    },
                    members: [
                      {
                        agentId: "Ada",
                        sessionId: null,
                        lastSeq: 1,
                        status: "idle",
                      },
                    ],
                  },
                  revisions: { timeline: "1", members: "1" },
                },
              }
            : {}),
        },
        ...(options.heartbeat ? { heartbeat: true } : {}),
      }),
    );
  };
  host.start({ origin: "http://fixture.invalid" });
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <BackgroundSessionProbe sessionId={probeSession} />
      <View style={{ flex: 1 }}>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
            paddingTop: 48,
          }}
        >
          <Button label="Greet" onPress={() => greet()} />
          <Button
            label="Greet cached"
            onPress={() => greet({ cached: true })}
          />
          <Button
            label="Greet with heartbeat"
            onPress={() => greet({ heartbeat: true })}
          />
          <Button label="Drop" onPress={() => sockets.at(-1)?.close()} />
          <Button
            label="Action"
            onPress={() => {
              void host.action(() => host.call("tasks", "update", {}));
            }}
          />
          <Button
            label="Background"
            onPress={() => {
              void host.checkUpgrade().catch(() => {});
              probeSession.set(
                probeSession() === "s-bg-1" ? "s-bg-2" : "s-bg-1",
              );
            }}
          />
          <Text>{`Attempts ${attempts()}`}</Text>
          <Text>{`Disconnected ${host.disconnected() ? "yes" : "no"}`}</Text>
        </View>
        <View style={{ flex: 1, position: "relative" }}>
          <If when={host.disconnected()}>
            <ReconnectingBanner phone onConnect={noop} />
          </If>
          <Conversation
            id="group"
            layout="phone"
            onTask={noop}
            onRelatedTask={noop}
            onAccessLost={noop}
            onRoutines={noop}
            onCloseTask={noop}
          />
        </View>
      </View>
    </Host.Provider>
  );
}
mount(Fixture);
