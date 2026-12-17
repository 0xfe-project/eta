import type {
  AgentRuntimeInfo,
  AgentView,
  MachineView,
} from "@eta/client-contracts";
import { mount, signal, UrlScheme, View } from "nsh";
import { AgentsSection } from "../../src/next/pages/settings/crud-agents";
import { NextText } from "../../src/next/ui";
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

const agents: AgentView[] = [
  {
    id: "ag-default-machine",
    name: "Default Machine Agent",
    runtime: "eta",
    machineId: null,
    model: "openai:gpt-5",
    persona: "helper",
    instructions: "",
    plugins: [],
    avatarSeed: "ag-default-machine",
    avatarSeeds: ["ag-default-machine"],
    createdAt: now,
    updatedAt: now,
  } as unknown as AgentView,
];

const probedRuntimes: AgentRuntimeInfo[] = [
  {
    id: "claude",
    label: "Claude Code",
    status: "missing",
    models: [],
  },
  {
    id: "codex",
    label: "Codex",
    status: "available",
    models: [
      {
        id: "gpt-5-codex",
        name: "GPT-5 Codex",
        default: true,
        efforts: ["low", "medium", "high"],
      },
    ],
  },
];

function Fixture() {
  const parsed = new URL(UrlScheme.url() ?? "eta://fixture/fast");
  const mode = parsed.searchParams.get("mode") ?? "fast";
  const calls = signal<string[]>([]);

  const host = createHost();
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    ops: ["agents.create", "agents.update", "agents.delete", "agents.runtimes"],
    targets: {
      machines: { version: 1, revisions: {}, sections: { list: machines } },
      agents: { version: 1, revisions: {}, sections: { list: agents } },
      plugins: { version: 1, revisions: {}, sections: { list: [] } },
      personas: { version: 1, revisions: {}, sections: { list: [] } },
      providers: {
        version: 1,
        revisions: {},
        sections: { config: { revision: "r1", providers: [] } },
      },
      llm: { version: 1, revisions: {}, sections: { models: [] } },
    },
  }));

  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (target === "agents" && action === "runtimes") {
      calls.update((prev) => [...prev, JSON.stringify(args ?? {})]);
      if (mode === "deferred" && calls().length === 1) {
        return (await new Promise<{ runtimes: AgentRuntimeInfo[] }>(
          (resolve) => {
            setTimeout(() => resolve({ runtimes: probedRuntimes }), 2000);
          },
        )) as T;
      }
      return { runtimes: probedRuntimes } as T;
    }
    return { ok: true } as T;
  };

  return (
    <Palette.Provider value={() => palette("light")}>
      <Host.Provider value={host}>
        <View
          style={{
            flex: 1,
            padding: 16,
            backgroundColor: palette("light").canvas,
            gap: 8,
          }}
        >
          <NextText>{`calls:${calls().length}`}</NextText>
          <NextText>{`log:${calls().join("|")}`}</NextText>
          <AgentsSection />
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
