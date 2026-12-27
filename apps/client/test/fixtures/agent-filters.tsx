import type { AgentView } from "@eta/client-contracts";
import { mount, UrlScheme, View } from "nsh";
import { Screen } from "../../src/components";
import { AgentsSection } from "../../src/next/pages/settings/crud-agents";
import { AgentSettingsList } from "../../src/pages/settings/agents/list";
import { createHost, Host } from "../../src/services/host";
import { Palette, palette } from "../../src/shared/theme";

function agent(
  name: string,
  runtime: AgentView["runtime"],
  model: AgentView["model"],
): AgentView {
  return {
    id: name.toLowerCase().replace(" ", "-"),
    name,
    runtime,
    model,
    instructions: "",
    persona: "",
    thinkingLevel: null,
    machineId: null,
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    avatarSeed: null,
    avatarSeeds: [],
    home: "",
    homeProjectId: "",
    status: "idle",
    createdAt: 0,
    updatedAt: 0,
  };
}

function Fixture() {
  const mode = new URL(UrlScheme.url() ?? "eta://fixture/colorful").pathname;
  const host = createHost();
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    targets: {
      agents: {
        version: 1,
        revisions: {},
        sections: {
          list:
            mode === "/empty"
              ? []
              : [
                  agent("Atlas Editor", "eta", "north:shared"),
                  agent("Atlas Planner", "eta", "south:shared"),
                  agent("Atlas Runner", "codex", "codex:shared"),
                  agent("Birch Editor", "eta", "north:shared"),
                  agent("Cedar Runner", "codex", null),
                ],
        },
      },
    },
  }));
  return (
    <Palette.Provider value={() => palette("light")}>
      <Host.Provider value={host}>
        <View style={{ flex: 1 }}>
          {mode === "/minimalist" ? (
            <Screen.Provider value={() => "phone"}>
              <AgentSettingsList layout="phone" onEdit={() => {}} />
            </Screen.Provider>
          ) : (
            <AgentsSection />
          )}
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
