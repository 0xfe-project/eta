import type {
  AgentView,
  CaptainIdentitySection,
  ConversationSummary,
} from "@eta/client-contracts";
import type { WireSocketEvents } from "@eta/client-contracts/wire";
import { mount, signal, Storage, Text, View } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { Button } from "../../src/components";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, followSession, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const at = new Date(2026, 0, 2, 9, 0).getTime();

const summary: ConversationSummary = {
  id: "eta",
  projectId: "proj-1",
  kind: "group",
  name: "eta",
  archived: false,
  stewardId: "neon",
  participants: [
    { agentId: "neon", sessionId: "s-1", lastSeq: 1, status: "idle" },
  ],
  lastSeq: 1,
  readSeq: 1,
  unread: 0,
  preview: "Ready",
  lastMessageAt: at,
  createdAt: at,
  updatedAt: at,
};

const captainIdentity: CaptainIdentitySection = {
  agentId: "captain",
  name: "Captain",
  home: "/home/captain",
  model: "fake:model",
  conversationId: "captain-chat",
  createdAt: at,
  conversation: {
    ...summary,
    id: "captain-chat",
    name: "Captain",
    kind: "captain",
  },
};

function helloFrame() {
  return JSON.stringify({
    type: "hello",
    ops: ["upgrade.check"],
    mounted: [],
    state: {
      conversations: {
        sections: { list: [summary] },
        revisions: { list: "1" },
      },
      agents: {
        sections: {
          list: [
            {
              id: "captain",
              name: "Captain",
              systemRole: "captain",
            } as AgentView,
            { id: "neon", name: "Neon" } as AgentView,
          ],
        },
        revisions: { list: "1" },
      },
      captain: {
        sections: { identity: captainIdentity },
        revisions: { identity: "1" },
      },
    },
  });
}

function BannerFixture() {
  const sockets: WireSocketEvents[] = [];
  const socketCount = signal(0);
  const reconnectCalls = signal(0);
  const retryCalls = signal(0);
  const host = createHost({
    openSocket: (_address, events) => {
      sockets.push(events);
      socketCount.set(sockets.length);
      return { send: () => {}, close: () => {} };
    },
  });
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const rawReconnect = host.reconnect;
  const rawRetry = host.retry;
  host.reconnect = () => {
    reconnectCalls.update((n) => n + 1);
    rawReconnect();
  };
  host.retry = () => {
    retryCalls.update((n) => n + 1);
    rawRetry();
  };

  const greet = () => {
    rawReconnect();
    sockets.at(-1)?.message(helloFrame());
  };

  host.start({ origin: "http://host-a.invalid" });
  greet();

  const c = () => palette("light", "default");
  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={c}>
          <View style={{ flex: 1 }}>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 6,
                padding: 8,
              }}
            >
              <Button
                label="Drop and block"
                onPress={() => {
                  sockets.at(-1)?.close();
                  host.noteBlocked();
                }}
              />
              <Button
                label="Fail to pause"
                onPress={() => {
                  sockets.at(-1)?.close();
                  for (let i = 0; i < 5; i += 1) {
                    rawReconnect();
                    sockets.at(-1)?.close();
                  }
                }}
              />
              <Text>{`sockets=${socketCount()}`}</Text>
              <Text>{`reconnect=${reconnectCalls()}`}</Text>
              <Text>{`retry=${retryCalls()}`}</Text>
              <Text>{`paused=${host.paused() ? "yes" : "no"}`}</Text>
              <Text>{`disconnected=${host.disconnected() ? "yes" : "no"}`}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <NextWorkspace
                layout="desktop"
                theme="light"
                onTheme={() => {}}
                paletteId="default"
                onPalette={() => {}}
                flavor="mocha"
                onFlavor={() => {}}
                chatWidth="standard"
                onChatWidth={() => {}}
                chatRail={false}
                onChatRail={() => {}}
                onFonts={() => {}}
                uiVersion="colorful"
                onUiVersion={() => {}}
                onConnect={() => {}}
              />
            </View>
          </View>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

function SessionProbe(props: { session: () => string | undefined }) {
  followSession(props.session);
  return null;
}

function ResyncFixture() {
  const sockets: WireSocketEvents[] = [];
  const resyncs = signal<string[]>([]);
  const session = signal<string | undefined>("s-1");
  const showProbe = signal(true);
  const host = createHost({
    openSocket: (_address, events) => {
      sockets.push(events);
      return {
        send(text) {
          const frame = JSON.parse(text) as {
            op?: string;
            target?: string;
            action?: string;
            requestId?: string;
            args?: { session?: string };
          };
          if (
            frame.op === "call" &&
            frame.target === "sessions" &&
            frame.action === "resync"
          ) {
            resyncs.update((list) => [...list, frame.args?.session ?? ""]);
            events.message(
              JSON.stringify({
                type: "reply",
                requestId: frame.requestId,
                ok: true,
                result: undefined,
              }),
            );
          }
        },
        close: () => {},
      };
    },
  });

  const greet = () => {
    host.reconnect();
    sockets.at(-1)?.message(helloFrame());
  };

  host.start({ origin: "http://host-a.invalid" });
  greet();

  return (
    <Host.Provider value={host}>
      <If when={showProbe()}>
        <SessionProbe session={session} />
      </If>
      <View style={{ padding: 12, gap: 8 }}>
        <Button
          label="Remount probe"
          onPress={() => {
            showProbe.set(false);
            showProbe.set(true);
          }}
        />
        <Button
          label="Restart same host"
          onPress={() => {
            host.start(
              { origin: "http://host-a.invalid" },
              { keepWorkspace: true },
            );
            greet();
          }}
        />
        <Button
          label="Switch host"
          onPress={() => {
            host.start({ origin: "http://host-b.invalid" });
            greet();
          }}
        />
        <Button
          label="Disconnect"
          onPress={() => {
            host.start(null);
          }}
        />
        <Text>{`resyncs=${resyncs().join(",")}`}</Text>
      </View>
    </Host.Provider>
  );
}

void Storage.getItem("reconnectFixtureMode").then((mode) =>
  mount(() => (mode === "resync" ? <ResyncFixture /> : <BannerFixture />)),
);
