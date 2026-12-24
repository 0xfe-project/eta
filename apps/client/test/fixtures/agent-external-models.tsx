import type {
  AgentRuntimeInfo,
  AgentView,
  MachineView,
  ProvidersView,
} from "@eta/client-contracts";
import { keymap, mount, signal, Text, UrlScheme, View } from "nsh";
import { AgentsSection } from "../../src/next/pages/settings/crud-agents";
import { AgentEditor } from "../../src/pages/settings/agents/editor";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

const machines: MachineView[] = [
  {
    id: "m-primary",
    name: "studio",
    kind: "primary",
    status: "online",
    fingerprint: null,
    home: null,
    os: "linux",
    maxActiveRuns: 2,
    createdAt: now,
    lastSeenAt: now,
    version: null,
    platform: "linux-x64",
    install: null,
    protocol: null,
    updateError: null,
    tailnetNode: null,
    build: null,
  },
];

const providers: ProvidersView = {
  revision: "rev-1",
  providers: [],
  privateNetwork: { loopback: true, allow: [], invalid: [] },
};

const claudeModels: AgentRuntimeInfo[] = [
  {
    id: "claude",
    label: "Claude Code",
    status: "available",
    models: [
      { id: "sonnet", name: "Sonnet", default: true, efforts: ["low", "high"] },
      { id: "opus", name: "Opus", default: false, efforts: ["medium", "high"] },
    ],
  },
  {
    id: "opencode",
    label: "OpenCode",
    status: "available",
    models: [],
  },
  {
    id: "acp.traecli",
    label: "TRAE CLI",
    status: "available",
    models: [
      {
        id: "plain-default",
        name: "Plain Default",
        default: true,
        efforts: [],
      },
      {
        id: "gpt-4.1-mini",
        name: "GPT-4.1 Mini",
        default: false,
        efforts: [],
      },
      {
        id: "deepseek-flash",
        name: "DeepSeek Flash",
        default: false,
        efforts: [],
        effortsUnknown: true,
      },
      {
        id: "kimi-pro",
        name: "Kimi Pro",
        default: false,
        efforts: [],
        effortsUnknown: true,
      },
      {
        id: "no-think-unknown",
        name: "No Think Unknown",
        default: false,
        efforts: [],
        effortsUnknown: true,
      },
    ],
  },
];

const PROBED_EFFORTS: Record<string, string[]> = {
  "deepseek-flash": ["low", "medium", "high", "max"],
  "kimi-pro": ["low", "high"],
  "no-think-unknown": [],
};

const agents: AgentView[] = [
  {
    id: "ag-ext",
    name: "Claude Helper",
    instructions: "",
    model: "claude:sonnet",
    runtime: "claude",
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    persona: "",
    machineId: "m-primary",
    thinkingLevel: null,
    createdAt: now,
    updatedAt: now,
  } as unknown as AgentView,
  {
    id: "ag-oc",
    name: "OpenCode Helper",
    instructions: "",
    model: "",
    runtime: "opencode",
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    persona: "",
    machineId: "m-primary",
    thinkingLevel: null,
    createdAt: now,
    updatedAt: now,
  } as unknown as AgentView,
];

function Fixture() {
  const url = UrlScheme.url();
  const parsed = new URL(url ?? "eta://fixture/legacy/create/models");
  const parts = parsed.pathname.split("/").filter(Boolean);
  const ui = parsed.searchParams.get("ui") ?? parts[0] ?? "legacy";
  const mode = parsed.searchParams.get("mode") ?? parts[1] ?? "create";
  const scenario = parsed.searchParams.get("scenario") ?? parts[2] ?? "models";
  const theme = parsed.searchParams.get("theme") === "dark" ? "dark" : "light";

  const savedCalls = signal<string[]>([]);
  const probeCalls = signal<string[]>([]);
  const inflightProbes = signal<string[]>([]);
  const pendingProbes: Array<() => void> = [];
  let runtimeCalls = 0;

  keymap.bind(
    "f8",
    () => {
      pendingProbes.shift()?.();
    },
    { when: "always" },
  );

  const host = createHost();
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    ops: [
      "agents.create",
      "agents.update",
      "agents.delete",
      "agents.runtimes",
      "agents.probeModel",
    ],
    targets: {
      machines: { version: 1, revisions: {}, sections: { list: machines } },
      agents: { version: 1, revisions: {}, sections: { list: agents } },
      plugins: { version: 1, revisions: {}, sections: { list: [] } },
      personas: { version: 1, revisions: {}, sections: { list: [] } },
      providers: {
        version: 1,
        revisions: {},
        sections: { config: providers },
      },
      llm: { version: 1, revisions: {}, sections: { models: [] } },
    },
  }));
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (target === "agents" && action === "runtimes") {
      runtimeCalls++;
      if (scenario === "pending") {
        return await new Promise<never>(() => {});
      }
      if (scenario === "error" && runtimeCalls === 1) {
        throw new Error("probe failed");
      }
      return { runtimes: claudeModels } as T;
    }
    if (target === "agents" && action === "probeModel") {
      const { modelId } = args as { runtime: string; modelId: string };
      inflightProbes.update((list) => [...list, modelId]);
      await new Promise<void>((resolve) => {
        pendingProbes.push(resolve);
      });
      inflightProbes.update((list) => list.filter((id) => id !== modelId));
      const efforts = PROBED_EFFORTS[modelId] ?? [];
      const probed = {
        id: modelId,
        name:
          claudeModels
            .find((rt) => rt.id === "acp.traecli")
            ?.models.find((m) => m.id === modelId)?.name ?? modelId,
        default: false,
        efforts,
      };
      probeCalls.update((list) => [...list, modelId]);
      return { model: probed, models: [] } as T;
    }
    if (target === "agents" && (action === "create" || action === "update")) {
      savedCalls.update((list) => [
        ...list,
        `${action}:${JSON.stringify(args ?? {})}`,
      ]);
      return { ok: true } as T;
    }
    return { ok: true } as T;
  };

  return (
    <Palette.Provider value={() => palette(theme)}>
      <Host.Provider value={host}>
        <View
          style={{
            flex: 1,
            padding: 16,
            backgroundColor: palette(theme).canvas,
          }}
        >
          <Text testID="saved-calls">{savedCalls().join("\n")}</Text>
          <Text testID="probe-calls">{`PROBES:${probeCalls().join(",")}`}</Text>
          <Text testID="inflight-probes">{`INFLIGHT:${inflightProbes().join(",")}`}</Text>
          <If when={savedCalls().length}>
            <Text>SAVED</Text>
          </If>
          <If
            when={ui === "next"}
            else={
              <AgentEditor
                id={
                  mode === "edit"
                    ? scenario === "empty"
                      ? "ag-oc"
                      : "ag-ext"
                    : undefined
                }
                phone={false}
                onClose={() => {}}
                onModelServices={() => {}}
              />
            }
          >
            <AgentsSection />
          </If>
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
