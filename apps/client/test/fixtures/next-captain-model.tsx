import type { AgentView, LlmModel } from "@eta/client-contracts";
import { mount, signal, Text, UrlScheme, View } from "nsh";
import {
  NextRightSidebar,
  type NextRightTab,
} from "../../src/next/pages/chat/right-sidebar";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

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
  const captainChat = !UrlScheme.url()?.includes("group");
  const tab = signal<NextRightTab>("members");
  const saved = signal("");
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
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
      saved.set(
        `captain setModel model=${body.model ?? ""} thinkingLevel=${body.thinkingLevel ?? "null"}`,
      );
    }
    return undefined as T;
  };

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ width: 1280, height: 800, flexDirection: "row" }}>
          <Text testID="captain-set-model">{saved()}</Text>
          <View style={{ flex: 1 }} />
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
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
