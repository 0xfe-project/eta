import type {
  AgentRuntimeInfo,
  AgentView,
  MachineView,
  ProvidersView,
} from "@eta/client-contracts";
import type { ImportedBotDraft } from "../../src/shared/templates/local-import";
import { mount, signal, Storage, Text, View } from "nsh";
import { NextTemplateGallery } from "../../src/next/pages/templates/template-gallery";
import { createHost, Host } from "../../src/services/host";

function machine(
  id: string,
  name: string,
  kind: MachineView["kind"],
): MachineView {
  return {
    id,
    name,
    kind,
    status: "online",
    fingerprint: null,
    home: null,
    os: "linux",
    maxActiveRuns: 2,
    createdAt: 1,
    lastSeenAt: 1,
    version: null,
    platform: "linux-x64",
    install: null,
    protocol: null,
    updateError: null,
    tailnetNode: null,
    build: null,
  };
}

const primaryMachine = machine("studio", "Studio", "primary");
const secondMachine = machine("gpu-box", "GPU Box", "daemon");

const externalRuntimes: AgentRuntimeInfo[] = [
  {
    id: "claude",
    label: "Claude Code",
    status: "available",
    models: [
      { id: "sonnet", name: "Sonnet", default: true, efforts: ["low", "high"] },
    ],
  },
  { id: "codex", label: "Codex", status: "available", models: [] },
  { id: "antigravity", label: "Antigravity", status: "available", models: [] },
];

const unpinnedClaudeDraft: ImportedBotDraft = {
  sourceKind: "yaml",
  filename: "claude-bot.yaml",
  template: {
    id: "local-claude-bot",
    name: "Claude Bot",
    category: "Local",
    summary: "Runs on Claude Code.",
    owns: [],
    doesNotOwn: [],
    needsApproval: [],
    instructions: "Review pull requests.",
  },
  runtime: "claude",
  machineId: null,
};

// NextTemplateGallery over a host with one model, one or more machines, and Claude Code/Codex/
// Antigravity available. Storage `machines` is "0"/"1"/"2"; `draft` "claude-unpinned" opens the
// gallery on an external template whose draft has no machineId.
function Fixture(props: { machines: number; draft: boolean }) {
  const host = createHost();
  const sent = signal<string[]>([]);
  const created = signal("");

  const machineList =
    props.machines === 0
      ? []
      : props.machines === 2
        ? [primaryMachine, secondMachine]
        : [primaryMachine];

  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["agents.runtimes"],
    targets: {
      ...state.targets,
      machines: {
        version: 1,
        revisions: {},
        sections: { list: machineList },
      },
      agents: { version: 1, revisions: {}, sections: { list: [] } },
      plugins: { version: 1, revisions: {}, sections: { list: [] } },
      providers: {
        version: 1,
        revisions: {},
        sections: {
          config: {
            revision: "r1",
            providers: [
              {
                id: "source",
                kind: "deepseek",
                name: "Source",
                baseUrl: "https://api.deepseek.com",
                hasApiKey: true,
                models: [{ id: "model" }],
              },
            ],
          } as unknown as ProvidersView,
        },
      },
    },
  }));

  host.call = (async (target: string, action: string, args: unknown) => {
    if (target === "agents" && action === "runtimes")
      return { runtimes: externalRuntimes };
    sent.set([...sent(), `${target}.${action} ${JSON.stringify(args)}`]);
    if (target === "agents" && action === "create") {
      const createArgs = args as {
        name?: string;
        runtime?: string;
        machineId?: string | null;
        avatarSeed?: string;
      };
      const runtime = createArgs.runtime ?? "eta";
      // The same boundary rule as apps/eta/src/agents/bounds.ts.
      if (runtime !== "eta" && !createArgs.machineId)
        throw new Error(`agents on ${runtime} must be pinned to a machine`);
      const agent: AgentView = {
        id: "new-agent",
        name: createArgs.name ?? "Agent",
        instructions: "",
        persona: "",
        runtime: runtime as AgentView["runtime"],
        model: null,
        thinkingLevel: null,
        machineId: createArgs.machineId ?? null,
        plugins: [],
        skippedPlugins: [],
        systemRole: null,
        avatarSeed: null,
        avatarSeeds: [],
        home: "/agents/new-agent",
        homeProjectId: "home-new-agent",
        status: "idle",
        createdAt: 1,
        updatedAt: 1,
      };
      return { agent };
    }
    return {};
  }) as typeof host.call;

  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Text>{`Sent: ${sent().join(" | ")}`}</Text>
        <Text>{`Created: ${created()}`}</Text>
        <NextTemplateGallery
          initialDraft={props.draft ? unpinnedClaudeDraft : undefined}
          onClose={noop}
          onCreated={(agent) => created.set(agent.id)}
          onModelServices={noop}
          onOpenMarket={noop}
          onOpenPlugins={noop}
        />
      </View>
    </Host.Provider>
  );
}

void Promise.all([Storage.getItem("machines"), Storage.getItem("draft")]).then(
  ([machines, draft]) =>
    mount(() => (
      <Fixture
        machines={machines === "0" ? 0 : machines === "2" ? 2 : 1}
        draft={draft === "claude-unpinned"}
      />
    )),
);
