import type {
  AgentView,
  BoardTaskView,
  CaptainIdentitySection,
  ConversationSummary,
} from "@eta/client-contracts";
import type { HostAddress } from "../../src/services/host";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { mount, signal, Text, View } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const at = new Date(2026, 0, 2, 9, 0).getTime();

const conv = (
  id: string,
  name: string,
  preview: string,
  participants: string[],
): ConversationSummary => ({
  id,
  projectId: "proj-1",
  kind: "group",
  name,
  archived: false,
  stewardId: participants[0] ?? "neon",
  participants: participants.map((agentId) => ({
    agentId,
    sessionId: null,
    lastSeq: 1,
    status: "idle",
  })),
  lastSeq: 5,
  readSeq: 5,
  unread: 0,
  preview,
  lastMessageAt: at,
  createdAt: at,
  updatedAt: at,
});

function Fixture() {
  const host = createHost();
  const savedHosts = createSavedHosts({
    syncLegacy: false,
    initial: [
      {
        origin: "http://127.0.0.1:8787",
        name: "Local Dev",
        local: true,
        lastConnectedAt: at,
      },
      {
        origin: "https://remote.example.com",
        name: "Remote Box",
        lastConnectedAt: at - 1000,
      },
    ],
  });
  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("colorful");
  const switchedTo = signal("");
  const connectClicks = signal(0);

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const captainIdentity: { sections: { identity: CaptainIdentitySection } } = {
    sections: {
      identity: {
        agentId: "captain",
        name: "Captain",
        home: "/home/captain",
        model: "fake:model",
        conversationId: "captain-chat",
        createdAt: at,
        conversation: {
          ...conv("captain-chat", "Captain", "", ["captain"]),
          kind: "captain",
        },
      },
    },
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([
        // Includes "captain" in participants to verify duplicate Captain card is filtered out!
        conv("nshvm", "nshvm", "Working on shell parity", [
          "neon",
          "gold",
          "captain",
        ]),
        conv("design", "Swiss Redesign", "Tokens synced", ["neon"]),
      ]),
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        { id: "neon", name: "Neon" } as AgentView,
        { id: "gold", name: "Gold" } as AgentView,
      ]),
      inbox: list([]),
      tasks: list([
        {
          id: "task-42",
          number: 42,
          title: "Verify global shell parity",
          description: "",
          status: "in_progress",
          assigneeAgentId: "neon",
          createdBy: { kind: "user" },
          conversationId: "nshvm",
          archivedAt: null,
          runStatus: null,
          createdAt: at,
          updatedAt: at,
        } as unknown as BoardTaskView,
      ]),
      captain: { ...captainIdentity, revisions: {}, version: 0 },
    },
  }));
  host.address.set({ origin: "http://127.0.0.1:8787", local: true });
  host.call = async <T,>() => undefined as T;

  const c = () => palette(theme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={c}>
          <View style={{ flex: 1 }}>
            <NextWorkspace
              layout="desktop"
              theme={theme()}
              onTheme={theme.set}
              paletteId="default"
              onPalette={() => {}}
              flavor="mocha"
              onFlavor={() => {}}
              chatWidth="standard"
              onChatWidth={() => {}}
              chatRail={false}
              onChatRail={() => {}}
              onFonts={() => {}}
              uiVersion={uiVersion()}
              onUiVersion={uiVersion.set}
              onConnect={() => connectClicks.update((n) => n + 1)}
              onSwitchHost={(addr: HostAddress) => switchedTo.set(addr.origin)}
            />
            <View
              testID="test-toggle-disconnected"
              role="button"
              onPress={() => host.disconnected.set(!host.disconnected())}
            >
              <Text>toggle-disconnected</Text>
            </View>
            <Text testID="test-switched">{`switched:${switchedTo()}`}</Text>
            <Text testID="test-connect-clicks">{`connect:${connectClicks()}`}</Text>
          </View>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
