import type { AgentView } from "@eta/client-contracts";
import { mount, signal, View } from "nsh";
import { AgentsSection } from "../../src/next/pages/settings/crud-agents";
import { NextText } from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

// Colorful's agent settings over one agent, Ada, who wears a blue bear. What the page asks the host
// to save is listed under "Sent:"; the host keeps the face as its store does.
const worn = "etavatar:v3:bear:sky";
const ada = {
  id: "a1",
  name: "Ada",
  runtime: "eta",
  machineId: null,
  model: "openai:gpt-5",
  persona: "",
  instructions: "",
  plugins: [],
  avatarSeed: worn,
  avatarSeeds: [worn],
  createdAt: 0,
  updatedAt: 0,
} as unknown as AgentView;

function Fixture() {
  const sent = signal<string[]>([]);
  const host = createHost();
  const section = (sections: Record<string, unknown>) => ({
    version: 1,
    revisions: {},
    sections,
  });
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    ops: ["agents.create", "agents.update", "agents.delete", "agents.runtimes"],
    targets: {
      machines: section({ list: [] }),
      agents: section({ list: [ada] }),
      plugins: section({ list: [] }),
      personas: section({ list: [] }),
      providers: section({ config: { revision: "r1", providers: [] } }),
      llm: section({ models: [] }),
    },
  }));
  host.call = (async (target: string, action: string, args?: unknown) => {
    if (target === "agents" && action === "runtimes") return { runtimes: [] };
    const seed = (args as { avatarSeed?: string } | undefined)?.avatarSeed;
    if (!seed) return { ok: true };
    sent.update((all) => [...all, `${target}.${action} ${seed}`]);
    host.state.update((prev) => ({
      ...prev,
      targets: {
        ...prev.targets,
        agents: section({
          list: [{ ...ada, avatarSeed: seed, avatarSeeds: [seed, worn] }],
        }),
      },
    }));
    return { ok: true };
  }) as typeof host.call;

  return (
    <Palette.Provider value={() => palette("light")}>
      <Host.Provider value={host}>
        <View
          style={{
            flex: 1,
            padding: 16,
            backgroundColor: palette("light").canvas,
          }}
        >
          <NextText>{`Sent: ${sent().join(", ")}`}</NextText>
          <AgentsSection />
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
