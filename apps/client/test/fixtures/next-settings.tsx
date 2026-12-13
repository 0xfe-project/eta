import type {
  AcpMachineList,
  AgentRuntimeInfo,
  AgentView,
  BoardTaskView,
  ChannelView,
  MachineView,
  McpFileServer,
  McpServerView,
  PluginView,
  ProvidersView,
} from "@eta/client-contracts";
import type {
  IconVariant,
  Theme,
  UiVersion,
} from "../../src/shared/appearance-types";
import { mount, signal, Text, View } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { NextSettingsPage } from "../../src/next/pages/settings";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const at = new Date(2026, 0, 2, 9, 0).getTime();

function Fixture() {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("next");
  const iconVariant = signal<IconVariant>("colorful");
  // Every `target.action args` the page asks for, newest last, so a test can count them.
  const calls = signal<string[]>([]);
  const log: string[] = [];

  savedHosts.remember({ origin: "http://127.0.0.1:4242" });
  savedHosts.rename("http://127.0.0.1:4242", "mac-studio");
  savedHosts.remember({ origin: "https://eta-staging.internal" });
  savedHosts.rename("https://eta-staging.internal", "staging-host");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const providersConfig: ProvidersView = {
    revision: "rev-1",
    providers: [
      {
        id: "openrouter",
        name: "OpenRouter",
        kind: "openai-compatible",
        baseUrl: "https://openrouter.ai/api/v1",
        hasApiKey: true,
        models: [{ id: "deepseek-v4", name: "DeepSeek V4" }],
      },
    ],
    privateNetwork: {
      loopback: true,
      allow: ["100.64.0.0/10", "staging.internal"],
      invalid: [],
    },
  };

  const acpMachinesData: Record<string, AcpMachineList> = {
    "mac-1": {
      agents: [
        {
          id: "claude",
          runtime: "acp.claude",
          label: "Claude Code (ACP)",
          command: "claude",
          args: ["--acp"],
          env: {},
          status: "available",
        },
      ],
    },
  };

  const mcpFileServers: McpFileServer[] = [
    {
      name: "github-mcp",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      disabled: false,
    },
  ];

  const runtimes: AgentRuntimeInfo[] = [
    {
      id: "claude",
      label: "Claude Code",
      status: "available",
      version: "2.1.4",
      models: [{ id: "sonnet", name: "Sonnet", default: true, efforts: [] }],
    },
    {
      id: "codex",
      label: "Codex",
      status: "unauthenticated",
      detail: "codex: not logged in (run `codex login`)",
      models: [],
    },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: [
      "agents.create",
      "agents.update",
      "agents.delete",
      "agents.runtimes",
      "providers.save",
      "providers.delete",
      "providers.check",
      "providers.setPrivateNetwork",
      "providers.setWebSearch",
      "acp.save",
      "acp.delete",
      "acp.test",
      "mcp.servers",
      "mcp.saveServer",
      "mcp.deleteServer",
      "channels.add",
      "channels.update",
      "channels.setEnabled",
      "channels.remove",
      "machines.enroll",
      "machines.rename",
      "machines.setMaxActiveRuns",
      "machines.removePreview",
      "machines.remove",
      "tasks.setSettings",
      "tasks.unarchive",
      "tasks.delete",
      "memory.setSettings",
      "memory.inspect",
      "memory.consolidate",
      "diagnostics.logs",
      "diagnostics.bundle",
      "diagnostics.clear",
    ],
    targets: {
      ...s.targets,
      agents: list<AgentView>([
        {
          id: "neon",
          name: "Neon",
          runtime: "eta",
          model: "gemini-4-neon",
          plugins: ["github-mcp"],
          instructions: "Lead architect",
          persona: "",
          machineId: "mac-1",
          thinkingLevel: null,
        } as AgentView,
      ]),
      plugins: list<PluginView>([
        { name: "github-mcp", enabled: true } as PluginView,
      ]),
      machines: list<MachineView>([
        {
          id: "mac-1",
          name: "mac-studio",
          kind: "primary",
          status: "online",
          platform: "darwin/arm64",
        } as MachineView,
        {
          id: "linux-1",
          name: "linux-dev-box",
          kind: "daemon",
          status: "online",
          platform: "linux/x64",
        } as MachineView,
      ]),
      providers: {
        sections: { config: providersConfig },
        revisions: {},
        version: 0,
      },
      acp: {
        sections: { machines: acpMachinesData },
        revisions: {},
        version: 0,
      },
      mcp: list<McpServerView>([
        {
          agentId: "neon",
          agentName: "Neon",
          server: "github-mcp",
          source: "~/.eta/mcp.json",
          transport: "stdio",
          lifecycle: "session",
          state: "ready",
          toolCount: 14,
          error: null,
          auth: "none",
          overriddenBy: null,
          overrides: null,
        } as unknown as McpServerView,
      ]),
      channels: list<ChannelView>([
        {
          id: "ch-1",
          name: "eta-alerts-bot",
          platform: "telegram",
          status: "connected",
          enabled: true,
          language: "zh",
          target: { kind: "captain" },
          allowedSenders: ["123456789"],
          senderNames: {},
          mirror: false,
          guilds: false,
          error: null,
        } as unknown as ChannelView,
      ]),
      tasks: {
        sections: {
          list: [],
          archived: [
            {
              id: "task-806",
              number: 806,
              title: "Fix Windows setup-nsh action",
              status: "done",
              archivedAt: at,
              updatedAt: at,
            } as BoardTaskView,
          ],
          settings: {
            reactToResults: true,
            autoAnswerAsks: false,
            archiveAfterDays: 7,
            draftTimeout: { enabled: true, minutes: 30, action: "discard" },
          },
        },
        revisions: {},
        version: 0,
      },
      conversations: list([]),
      projects: list([]),
      memory: {
        sections: {
          settings: { autoConsolidate: true, trashDays: 30 },
        },
        revisions: {},
        version: 0,
      },
    },
  }));
  host.address.set({ origin: "http://127.0.0.1:4242" });
  host.call = (async (target: string, action: string, args?: unknown) => {
    log.push(`${target}.${action} ${JSON.stringify(args ?? {})}`);
    calls.set([...log]);
    if (target === "agents" && action === "runtimes") return { runtimes };
    if (target === "mcp" && action === "servers") {
      return { path: "~/.eta/mcp.json", servers: mcpFileServers };
    }
    if (target === "machines" && action === "enroll") {
      return {
        command: "eta daemon join http://127.0.0.1:4242 --token eta_pair_test",
      };
    }
    if (target === "machines" && action === "removePreview") {
      return {
        agents: [],
        projects: [],
        conversations: [],
        activeRuns: 0,
        activeReplies: 0,
      };
    }
    if (target === "memory" && action === "inspect") {
      return {
        overview: {
          hotChars: 120,
          hotCap: 4000,
          needsConsolidation: false,
          pinned: ["Keep PRs small"],
          core: [],
          topics: [],
          journalMonths: [],
          archivedCount: 0,
        },
      };
    }
    if (target === "providers" && action === "check") {
      return { checks: { openrouter: { state: "ok", checkedAt: "now" } } };
    }
    if (target === "acp" && action === "test") {
      return {
        ok: true,
        status: "available",
        agentName: "Claude Code",
        version: "2.1.4",
      };
    }
    return {};
  }) as typeof host.call;

  const c = () => palette(theme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={c}>
          <View style={{ flex: 1 }}>
            <Text testID="fixture-calls">{calls().join("\n")}</Text>
            <NextSettingsPage
              theme={theme()}
              onTheme={theme.set}
              paletteId="default"
              onPalette={() => {}}
              flavor="mocha"
              onFlavor={() => {}}
              chatWidth="standard"
              onChatWidth={() => {}}
              chatRail={true}
              onChatRail={() => {}}
              onFonts={() => {}}
              uiVersion={uiVersion()}
              onUiVersion={uiVersion.set}
              iconVariant={iconVariant()}
              onIconVariant={iconVariant.set}
              onConnect={() => {}}
              onBack={() => {}}
            />
          </View>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
