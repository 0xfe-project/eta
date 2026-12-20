import type {
  AgentView,
  CaptainIdentitySection,
  ConversationSummary,
  InteractionView,
  MessageView,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { colorScheme, mount, signal } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";
import { SafeArea } from "../../src/components";

const at = new Date(2026, 0, 2, 9, 0).getTime();

const conv = (
  id: string,
  name: string,
  preview: string,
  unread: number,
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
  readSeq: 5 - unread,
  unread,
  preview,
  lastMessageAt: at,
  createdAt: at,
  updatedAt: at,
});

function IosSimulatorShowcase() {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const theme = signal<Theme>("system");
  const uiVersion = signal<UiVersion>("colorful");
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
          ...conv("captain-chat", "Captain", "All checks green", 0, [
            "captain",
          ]),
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
        conv("eta", "eta", "Native NavStack & Liquid Glass TabBar ready", 2, [
          "neon",
          "gold",
          "hydrogen",
        ]),
        conv("design", "Swiss Redesign", "Tokens & contrast verified", 0, [
          "neon",
        ]),
        conv("mobile", "iOS & Android Nav", "Predictive back coordinated", 1, [
          "gold",
          "hydrogen",
        ]),
      ]),
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        { id: "neon", name: "Neon" } as AgentView,
        { id: "gold", name: "Gold" } as AgentView,
        { id: "hydrogen", name: "Hydrogen" } as AgentView,
      ]),
      inbox: list([
        { id: "i1", status: "pending" } as InteractionView,
        { id: "i2", status: "pending" } as InteractionView,
        { id: "i3", status: "pending" } as InteractionView,
      ]),
      tasks: list([
        {
          id: "t1",
          number: 1182,
          title: "Adopt native NavStack & iOS Liquid Glass TabBar",
          status: "in_review",
          assignee: "neon",
          createdAt: at,
          updatedAt: at,
        },
        {
          id: "t2",
          number: 1176,
          title: "Android Predictive Back interactive preview",
          status: "in_progress",
          assignee: "gold",
          createdAt: at,
          updatedAt: at,
        },
      ]),
      "conversations.eta": {
        sections: {
          timeline: {
            messages: [
              {
                id: "m1",
                conversationId: "eta",
                seq: 1,
                author: "user",
                agentId: null,
                kind: "message",
                text: "Can we adopt native UINavigationController swipe-back and iOS 26 Liquid Glass UITabBar on iOS while keeping custom NextPhoneTabBar on Android?",
                data: {},
                createdAt: at - 120_000,
              },
              {
                id: "m2",
                conversationId: "eta",
                seq: 2,
                author: "agent",
                agentId: "neon",
                kind: "message",
                text: "Yes — `PushStack` now uses NSH's native `NavStack` + `NavPage` on iOS & Android with `hidesBottomBarWhenPushed` coordinated with the iOS-only native `TabBar`.",
                data: {},
                createdAt: at - 60_000,
              },
              {
                id: "m3",
                conversationId: "eta",
                seq: 3,
                author: "agent",
                agentId: "gold",
                kind: "message",
                text: "Verified on real iOS Simulator: Liquid Glass `UITabBar` stays persistent on root tabs and hides cleanly when pushing into a conversation.",
                data: {},
                createdAt: at,
              },
            ] as unknown as MessageView[],
            hasMore: false,
          },
          info: {
            id: "eta",
            kind: "group",
            name: "eta",
            projectId: "proj-1",
            archived: false,
          },
        },
        revisions: {},
        version: 0,
      },
      captain: { ...captainIdentity, revisions: {}, version: 0 },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>() => undefined as T;

  const effectiveScheme = () =>
    theme() === "system" ? colorScheme() : theme();
  const c = () => palette(effectiveScheme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={c}>
          <SafeArea
            testID="ios-showcase-safe-area"
            style={{ backgroundColor: c().canvas }}
          >
            <NextWorkspace
              layout="phone"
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
              onConnect={() => {}}
            />
          </SafeArea>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

mount(() => <IosSimulatorShowcase />);
