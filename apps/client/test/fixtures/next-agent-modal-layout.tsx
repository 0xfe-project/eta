import type {
  AgentRuntimeInfo,
  AgentView,
  MachineView,
  ProvidersView,
} from "@eta/client-contracts";
import { mount, UrlScheme, View } from "nsh";
import { AgentsSection } from "../../src/next/pages/settings/crud-agents";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

/** How long a slow `agents.runtimes` probe takes before it answers. */
const PROBE_DELAY_MS = 2000;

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

function providersFor(withModels: boolean): ProvidersView {
  return {
    revision: "rev-1",
    providers: withModels
      ? ([
          {
            id: "openai",
            name: "OpenAI",
            models: [
              { id: "gpt-5", name: "GPT-5" },
              { id: "gpt-5-mini", name: "GPT-5 mini" },
            ],
          },
        ] as unknown as ProvidersView["providers"])
      : [],
    privateNetwork: { loopback: true, allow: [], invalid: [] },
  };
}

function runtimesFor(scenario: string): AgentRuntimeInfo[] {
  return [
    {
      id: "claude",
      label: "Claude Code",
      status: scenario === "unauth" ? "unauthenticated" : "available",
      models: [
        {
          id: "sonnet",
          name: "Sonnet",
          default: true,
          efforts: ["low", "medium", "high"],
        },
        {
          id: "opus",
          name: "Opus",
          default: false,
          efforts: ["low", "medium", "high", "xhigh"],
        },
      ],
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
          efforts: ["minimal", "low", "medium", "high"],
        },
      ],
    },
  ];
}

const agents: AgentView[] = [
  {
    id: "ag-eta",
    name: "Neon",
    instructions: "",
    model: "",
    runtime: "eta",
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    persona: "",
    machineId: null,
    thinkingLevel: null,
    createdAt: now,
    updatedAt: now,
  } as unknown as AgentView,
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
];

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Next UI agent modal fixture for layout-stability tests.
 *
 * `eta://fixture/<scenario>?theme=dark&models=0` (or `?scenario=<scenario>`, on the web):
 * - `models`: the runtimes probe answers at once.
 * - `slow`: every probe answers after `PROBE_DELAY_MS`.
 * - `slow-error`: the first probe fails after `PROBE_DELAY_MS`, later ones answer after it.
 * - `unauth`: the probe answers at once with Claude Code signed out.
 * `models=0` leaves the Eta runtime without configured models (manual model input).
 */
function Fixture() {
  const parsed = new URL(UrlScheme.url() ?? "eta://fixture/models");
  const scenario =
    parsed.searchParams.get("scenario") ??
    parsed.pathname.split("/").filter(Boolean)[0] ??
    "models";
  const theme = parsed.searchParams.get("theme") === "dark" ? "dark" : "light";
  const withModels = parsed.searchParams.get("models") !== "0";
  let runtimeCalls = 0;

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
        sections: { config: providersFor(withModels) },
      },
      llm: { version: 1, revisions: {}, sections: { models: [] } },
    },
  }));
  host.call = async <T,>(target: string, action: string) => {
    if (target === "agents" && action === "runtimes") {
      runtimeCalls++;
      const call = runtimeCalls;
      if (scenario === "slow" || scenario === "slow-error") {
        await delay(PROBE_DELAY_MS);
      }
      if (scenario === "slow-error" && call === 1) {
        throw new Error("probe failed: connection refused by studio");
      }
      return { runtimes: runtimesFor(scenario) } as T;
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
          <AgentsSection />
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
