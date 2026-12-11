import type {
  AgentFields,
  AgentView,
  MarketCatalog,
  PluginView,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { mount, signal, Text, View, windowSize } from "nsh";
import { Workspace } from "../../src/app/workspace";
import { createHost, Host } from "../../src/services/host";

const providers = {
  providers: [
    {
      id: "proxy",
      name: "Proxy",
      kind: "openai-compatible",
      baseUrl: "http://127.0.0.1:3425/v1",
      hasApiKey: true,
      models: [{ id: "flash", name: "Flash" }],
    },
  ],
};

const emptyCatalog: MarketCatalog = {
  sources: [],
  proxy: "",
};

const existingAgent = {
  id: "a1",
  name: "Ada",
  instructions: "",
  persona: "",
  runtime: "eta",
  model: "proxy:flash",
  thinkingLevel: null,
  machineId: null,
  plugins: [],
  skippedPlugins: [],
  systemRole: null,
  avatarSeed: null,
  avatarSeeds: [],
} as unknown as AgentView;

function Fixture() {
  const host = createHost();
  const created = signal<string>("");
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 1,
  });
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: list<AgentView>([existingAgent]),
      projects: list([]),
      conversations: list([]),
      machines: list([]),
      plugins: list<PluginView>([]),
      personas: { sections: { cards: [] }, revisions: {}, version: 1 },
      providers: { sections: { config: providers }, revisions: {}, version: 1 },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  host.call = (async (target: string, action: string, args: unknown) => {
    if (target === "plugins" && action === "market") return emptyCatalog;
    if (target === "agents" && action === "create") {
      const fields = args as AgentFields;
      created.set(
        JSON.stringify({
          name: fields.name,
          instructions: fields.instructions,
          model: fields.model,
        }),
      );
      return {
        agent: {
          id: "a-new",
          name: fields.name,
          instructions: fields.instructions,
          persona: fields.persona,
          runtime: fields.runtime,
          model: fields.model,
          thinkingLevel: fields.thinkingLevel ?? null,
          machineId: fields.machineId,
          plugins: fields.plugins,
          skippedPlugins: [],
          systemRole: null,
          avatarSeed: null,
          avatarSeeds: [],
        } as unknown as AgentView,
      };
    }
    return undefined;
  }) as typeof host.call;

  const layout = (): Layout =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  const noop = () => {};

  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <If when={created()}>
          {(payload) => (
            <Text testID="created-agent">{`Created:${payload()}`}</Text>
          )}
        </If>
        <Workspace
          layout={layout()}
          theme="light"
          onTheme={noop}
          paletteId="default"
          onPalette={noop}
          flavor="mocha"
          onFlavor={noop}
          chatWidth="wide"
          onChatWidth={noop}
          chatRail={false}
          onChatRail={noop}
          onFonts={noop}
          onConnect={noop}
        />
      </View>
    </Host.Provider>
  );
}

mount(Fixture);
