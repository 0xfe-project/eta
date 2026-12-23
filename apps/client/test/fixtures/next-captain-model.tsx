import type { AgentView, LlmModel } from "@eta/client-contracts";
import { colorScheme, mount, signal, Text, UrlScheme, View } from "nsh";
import {
  NextRightSidebar,
  type NextRightTab,
} from "../../src/next/pages/chat/right-sidebar";
import {
  defaultFilters,
  type ArtifactFilters,
} from "../../src/pages/chat/artifacts/filter";
import {
  ConversationPanel,
  type PanelTab,
} from "../../src/pages/chat/conversation-panel";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";
import { sizes } from "../../src/shared/tokens";

const at = new Date(2026, 0, 2, 9, 0).getTime();

const captain: AgentView = {
  id: "captain",
  name: "Captain",
  instructions: "",
  persona: "",
  runtime: "eta",
  model: "llm:claude-sonnet",
  thinkingLevel: "high",
  machineId: null,
  plugins: [],
  skippedPlugins: [],
  systemRole: "captain",
  avatarSeed: null,
  avatarSeeds: [],
  home: "/tmp/captain",
  homeProjectId: "home",
  status: "idle",
  createdAt: at,
  updatedAt: at,
};

const models: LlmModel[] = [
  {
    id: "claude-sonnet",
    connector: "anthropic",
    name: "Claude Sonnet",
    reasoning: true,
    reasoningEfforts: ["low", "medium", "high"],
    thinkingMode: "both",
    status: "available",
    available: true,
  },
  {
    id: "tiny",
    connector: "openai",
    name: "Tiny",
    reasoning: false,
    status: "available",
    available: true,
  },
];

function Fixture() {
  const url = UrlScheme.url() ?? "";
  const legacy = url.includes("legacy");
  const captainChat = legacy || !url.includes("group");
  const tab = signal<NextRightTab>("members");
  const panelTab = signal<PanelTab>("Context");
  const artifactFilters = signal<ArtifactFilters>(defaultFilters);
  const saved = signal("");
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: url.includes("old-host") ? [] : ["captain.setAvatar"],
    targets: {
      ...state.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: { list: [captain] },
      },
      llm: {
        version: 1,
        revisions: {},
        sections: { models },
      },
    },
  }));
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (target === "captain" && action === "setModel") {
      const body = args as { model?: string; thinkingLevel?: string | null };
      host.state.update((state) => ({
        ...state,
        targets: {
          ...state.targets,
          agents: {
            version: 2,
            revisions: {},
            sections: {
              list: [
                {
                  ...captain,
                  model: body.model ?? captain.model,
                  thinkingLevel:
                    (body.thinkingLevel as AgentView["thinkingLevel"]) ?? null,
                },
              ],
            },
          },
        },
      }));
      saved.set(
        `captain setModel model=${body.model ?? ""} thinkingLevel=${body.thinkingLevel ?? "null"}`,
      );
    }
    if (target === "captain" && action === "setAvatar") {
      const { avatarSeed } = args as { avatarSeed: string };
      host.state.update((state) => ({
        ...state,
        targets: {
          ...state.targets,
          agents: {
            version: 2,
            revisions: {},
            sections: { list: [{ ...captain, avatarSeed }] },
          },
        },
      }));
      saved.set(`captain setAvatar ${avatarSeed}`);
    }
    return undefined as T;
  };

  return (
    <Host.Provider value={host}>
      <Palette.Provider
        value={() => palette(colorScheme() === "dark" ? "dark" : "light")}
      >
        <View style={{ width: 1280, height: 800, flexDirection: "row" }}>
          <Text testID="captain-set-model">{saved()}</Text>
          <View style={{ flex: 1 }} />
          {legacy ? (
            <View
              testID="legacy-captain-panel"
              style={{ width: sizes.panel, height: 800 }}
            >
              <ConversationPanel
                id="captain"
                layout="desktop"
                captain
                drawer={false}
                tab={panelTab}
                artifactFilters={artifactFilters}
                members={[]}
                group={false}
                memberSteps=""
                onToggleSteps={() => {}}
                onInspect={() => {}}
                onInvite={() => {}}
                onRemove={() => {}}
                onTask={() => {}}
                onRelatedTask={() => {}}
                onCloseTask={() => {}}
                onCloseDrawer={() => {}}
                onRoutines={() => {}}
                onArtifact={() => {}}
                reloadArtifacts={() => {}}
              />
            </View>
          ) : (
            <NextRightSidebar
              tab={tab()}
              onTabChange={tab.set}
              captain={captainChat}
              conversationId={captainChat ? "captain" : "group"}
              conversationName={captainChat ? "Captain" : "Website redesign"}
              isGroup={!captainChat}
              archived={false}
              members={[]}
              tasks={[]}
              artifacts={[]}
              dockedTaskId=""
              onSelectTask={() => {}}
              onCreateTask={() => {}}
              onOpenArtifact={() => {}}
              onOpenCaptain={() => {}}
            />
          )}
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
