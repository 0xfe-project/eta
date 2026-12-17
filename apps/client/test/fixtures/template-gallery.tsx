import type {
  AgentRuntimeInfo,
  AgentView,
  MachineView,
  PluginBundledAgentView,
  PluginView,
} from "@eta/client-contracts";
import type { ImportedBotDraft } from "../../src/shared/templates/local-import";
import { host as nshHost, mount, signal, Storage, Text, View } from "nsh";
import { Button } from "../../src/components";
import { NotificationHost } from "../../src/components/notifications";
import { NextTemplateGallery } from "../../src/next/pages/templates/template-gallery";
import { TemplateGallery } from "../../src/pages/templates/gallery";
import { openAgentChat } from "../../src/shared/templates/agent-chat";
import { pluginBundledAgentDraft } from "../../src/shared/templates/gallery-helpers";
import { createHost, Host } from "../../src/services/host";

const slackBundledAgent: PluginBundledAgentView = {
  id: "standup-bot",
  name: "Standup Bot",
  description: "Collects daily team standup notes in Slack.",
  path: "agents/standup-bot.md",
  instructions:
    "Collect concise daily standup updates and summarize blockers in Slack.",
};

const githubBundledAgent: PluginBundledAgentView = {
  id: "pr-guard",
  name: "PR Guard",
  description: "Checks pull requests against repo policies.",
  path: "agents/pr-guard.md",
  instructions: "Review every pull request for security and test coverage.",
};

const readyPlugin: PluginView = {
  name: "slack-tools",
  version: "1.0.0",
  description: "Slack tools",
  source: { kind: "local", path: "/plugins/slack-tools" },
  enabled: true,
  state: "ready",
  problem: null,
  reports: [],
  skills: [],
  servers: [],
  requires: [],
  machines: [],
  fields: [],
  headers: [],
  agents: [],
  bundledAgents: [slackBundledAgent],
};

const unconfiguredPlugin: PluginView = {
  name: "github-tools",
  version: "1.0.0",
  description: "GitHub tools",
  source: { kind: "local", path: "/plugins/github-tools" },
  enabled: true,
  state: "needs_config",
  problem: null,
  reports: [],
  skills: [],
  servers: [
    {
      name: "gh",
      transport: "stdio",
      command: ["gh-mcp"],
      env: [],
      missingEnv: ["GITHUB_TOKEN"],
      headers: [],
      plainHttp: false,
      problem: null,
    },
  ],
  requires: [],
  machines: [],
  fields: [],
  headers: [],
  env: [],
  agents: [],
  bundledAgents: [githubBundledAgent],
};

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
  {
    id: "codex",
    label: "Codex",
    status: "available",
    models: [
      {
        id: "gpt-5.4",
        name: "GPT-5.4",
        default: true,
        efforts: ["low", "high"],
      },
    ],
  },
  {
    id: "antigravity",
    label: "Antigravity",
    status: "available",
    models: [
      {
        id: "ag-1",
        name: "Antigravity",
        default: true,
        efforts: ["low", "high"],
      },
    ],
  },
];

const presetDrafts: Record<string, ImportedBotDraft> = {
  "plugin-ready": pluginBundledAgentDraft("slack-tools", slackBundledAgent),
  "plugin-needs-config": pluginBundledAgentDraft(
    "github-tools",
    githubBundledAgent,
  ),
  "local-json": {
    sourceKind: "json",
    filename: "release-bot.json",
    template: {
      id: "local-release-bot",
      name: "Release Bot",
      category: "Local",
      summary: "Automates release checklists.",
      owns: [],
      doesNotOwn: [],
      needsApproval: [],
      instructions: "Draft release notes and verify tags before publishing.",
      recommendedPlugins: ["slack-tools"],
    },
    persona: "Calm release coordinator",
    thinkingLevel: "high",
    plugins: ["slack-tools"],
  },
  "codex-unpinned": {
    sourceKind: "json",
    filename: "codex-bot.json",
    template: {
      id: "local-codex-bot",
      name: "Codex Bot",
      category: "Local",
      summary: "Runs on Codex.",
      owns: [],
      doesNotOwn: [],
      needsApproval: [],
      instructions: "Ship clean patches.",
      recommendedPlugins: [],
    },
    runtime: "codex",
    machineId: null,
  },
  "local-claude-unpinned": {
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
  },
};

// The template gallery over a host with one model, `source:model`. Storage `phone` opens the
// phone layout, `initial` the template a link named, `draft` a preset initialDraft, `models` "0"
// takes the models away, `create` "fail" makes the host refuse the agent, `chat` "fail" refuses
// the chat made for it, `plugins` "1" populates installed plugins, `external` "1" advertises
// Claude Code/Codex/Antigravity, `machines` "0"/"1"/"2" seeds the machine list, and `existing`
// seeds an existing agent of that name.
function Fixture(props: {
  phone: boolean;
  next: boolean;
  initial?: string;
  draft?: ImportedBotDraft;
  models: boolean;
  fail: boolean;
  chatFail: boolean;
  plugins: boolean;
  external: boolean;
  machines: number;
  existing?: string;
}) {
  const host = createHost();
  const sent = signal<string[]>([]);
  const created = signal("");
  const opened = signal("");
  const marketOpened = signal(false);
  const activeInitial = signal<string | undefined>(props.initial);
  const activeDraft = signal<ImportedBotDraft | undefined>(props.draft);
  nshHost.on("switch-link", () => activeInitial.set("pr-reviewer"));
  nshHost.on("switch-draft", () =>
    activeDraft.set(presetDrafts["plugin-ready"]),
  );
  const machineList: MachineView[] =
    props.machines === 0
      ? []
      : props.machines === 2
        ? [primaryMachine, secondMachine]
        : [primaryMachine];
  const existingAgents: AgentView[] = props.existing
    ? [
        {
          id: "existing-1",
          name: props.existing,
          instructions: "",
          persona: "",
          runtime: "eta",
          model: "source:model",
          thinkingLevel: null,
          machineId: null,
          plugins: [],
          skippedPlugins: [],
          systemRole: null,
          avatarSeed: null,
          avatarSeeds: [],
          home: "/agents/existing-1",
          homeProjectId: "home-existing-1",
          status: "idle",
          createdAt: 1,
          updatedAt: 1,
        },
      ]
    : [];
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: props.external ? ["agents.runtimes"] : [],
    targets: {
      ...state.targets,
      machines: {
        version: 1,
        revisions: {},
        sections: { list: machineList },
      },
      agents: {
        version: 1,
        revisions: {},
        sections: { list: existingAgents },
      },
      plugins: {
        version: 1,
        revisions: {},
        sections: {
          list: props.plugins ? [readyPlugin, unconfiguredPlugin] : [],
          audit: [],
        },
      },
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
                models: props.models ? [{ id: "model" }] : [],
              },
            ],
          },
        },
      },
    },
  }));
  host.call = (async (target: string, action: string, args: unknown) => {
    if (target === "plugins" && action === "composioPlugins")
      return { plugins: [] };
    if (target === "agents" && action === "runtimes")
      return { runtimes: props.external ? externalRuntimes : [] };
    sent.set([...sent(), `${target}.${action} ${JSON.stringify(args)}`]);
    if (target === "agents" && action === "create") {
      const avatarSeed = (args as { avatarSeed?: string | undefined })
        .avatarSeed;
      // The same boundary rules as apps/eta/src/agents/create.ts.
      if (avatarSeed !== undefined && !/^[\w:-]{1,64}$/.test(avatarSeed))
        throw new Error(
          "avatarSeed must be 1 to 64 letters, digits, -, _ or :",
        );
      const createArgs = args as {
        runtime?: string;
        machineId?: string | null;
      };
      const createRuntime = createArgs.runtime ?? "eta";
      if (createRuntime !== "eta" && !createArgs.machineId)
        throw new Error(
          `agents on ${createRuntime} must be pinned to a machine`,
        );
      if (props.fail) throw new Error("name taken");
      const name =
        typeof (args as { name?: unknown })?.name === "string"
          ? (args as { name: string }).name
          : "Agent";
      const agent: AgentView = {
        id: "new-agent",
        name,
        instructions: "",
        persona: "",
        runtime: "eta",
        model: "source:model",
        thinkingLevel: null,
        machineId: null,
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
    if (target === "conversations" && action === "create") {
      if (props.chatFail) throw new Error("no such project");
      return { conversation: { id: "new-conversation" } };
    }
    return {};
  }) as typeof host.call;
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Button
          label="Switch link"
          onPress={() => activeInitial.set("pr-reviewer")}
        />
        <Button
          label="Switch draft"
          onPress={() => activeDraft.set(presetDrafts["plugin-ready"])}
        />
        <Text>{`Sent: ${sent().join(" | ")}`}</Text>
        <Text>{`Count: ${sent().filter((entry) => entry.startsWith("agents.create ")).length}`}</Text>
        <Text>{`Created: ${created()}`}</Text>
        <Text>{`Opened: ${opened()}`}</Text>
        <Text>{`Market: ${marketOpened() ? "open" : "closed"}`}</Text>
        {props.next ? (
          <NextTemplateGallery
            initialId={activeInitial()}
            initialDraft={activeDraft()}
            onClose={noop}
            onCreated={(agent) => {
              created.set(`${agent.id}@${agent.homeProjectId}`);
              void openAgentChat(host, agent).then((id) =>
                opened.set(id ?? ""),
              );
            }}
            onModelServices={noop}
            onOpenMarket={() => marketOpened.set(true)}
            onOpenPlugins={noop}
          />
        ) : (
          <TemplateGallery
            phone={props.phone}
            initialId={activeInitial()}
            initialDraft={activeDraft()}
            onClose={noop}
            onCreated={(agent) => {
              created.set(`${agent.id}@${agent.homeProjectId}`);
              void openAgentChat(host, agent).then((id) =>
                opened.set(id ?? ""),
              );
            }}
            onModelServices={noop}
            onOpenMarket={() => marketOpened.set(true)}
          />
        )}
        <NotificationHost />
      </View>
    </Host.Provider>
  );
}

void Promise.all([
  Storage.getItem("phone"),
  Storage.getItem("next"),
  Storage.getItem("initial"),
  Storage.getItem("draft"),
  Storage.getItem("models"),
  Storage.getItem("create"),
  Storage.getItem("chat"),
  Storage.getItem("plugins"),
  Storage.getItem("external"),
  Storage.getItem("machines"),
  Storage.getItem("existing"),
]).then(
  ([
    phone,
    next,
    initial,
    draft,
    models,
    create,
    chat,
    plugins,
    external,
    machines,
    existing,
  ]) =>
    mount(() => (
      <Fixture
        phone={phone === "1"}
        next={next === "1"}
        initial={initial || undefined}
        draft={draft ? presetDrafts[draft] : undefined}
        models={models !== "0"}
        fail={create === "fail"}
        chatFail={chat === "fail"}
        plugins={plugins === "1"}
        external={external === "1"}
        machines={machines === "0" ? 0 : machines === "2" ? 2 : 1}
        existing={existing || undefined}
      />
    )),
);
