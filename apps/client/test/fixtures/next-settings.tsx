import type {
  AcpMachineList,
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
import { CHANNEL_PLATFORMS } from "@eta/client-contracts";
import { colorScheme, mount, signal, Storage, Text, UrlScheme } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { Button } from "../../src/components";
import { NextSettingsPage } from "../../src/next/pages/settings";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const at = new Date(2026, 0, 2, 9, 0).getTime();

function Fixture() {
  const host = createHost();
  const budget = UrlScheme.url()?.endsWith("/budget");
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const theme = signal<Theme>(
    UrlScheme.url()?.endsWith("/dark") ? "dark" : "light",
  );
  const uiVersion = signal<UiVersion>("colorful");
  const iconVariant = signal<IconVariant>("colorful");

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
      channels: list<ChannelView>(
        UrlScheme.url()?.endsWith("/empty")
          ? []
          : ["telegram", ...CHANNEL_PLATFORMS].map(
              (platform, i): ChannelView => ({
                id: i === 0 ? "ch-1" : platform,
                name:
                  i === 0
                    ? "Partner Support and Customer Operations North America"
                    : `Custom account ${i}`,
                platform,
                status: i === 0 ? "connected" : i === 1 ? "error" : "disabled",
                enabled: i < 2,
                language: "zh",
                target: { kind: "captain" },
                allowedSenders: ["123456789"],
                senderNames: {},
                unreachableSenders: [],
                mirror: false,
                guilds: false,
                tokenSet: true,
                lastMessageAt: null,
                lastError: i === 1 ? "Offline" : null,
                retryAt: null,
                droppedCount: 0,
                createdAt: at,
                updatedAt: at,
              }),
            ),
      ),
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
            captainAcceptance: false,
            autoAnswerAsks: false,
            archiveAfterDays: 7,
            draftTimeout: { enabled: true, minutes: 30, action: "discard" },
            maxAutoWakeLimit: 10,
          },
        },
        revisions: {},
        version: 0,
      },
      conversations: list([]),
      projects: list([]),
      memory: {
        sections: {
          settings: {
            autoConsolidate: true,
            trashDays: 30,
            ...(budget && { agentHotCap: 3000 }),
          },
        },
        revisions: {},
        version: 0,
      },
    },
  }));
  host.address.set({ origin: "http://127.0.0.1:4242" });
  const sent = signal("");
  const releaseSave = signal<(() => void) | undefined>(undefined);
  host.call = (async (target: string, action: string, args: unknown) => {
    if (
      (target === "tasks" || target === "memory") &&
      action === "setSettings"
    ) {
      sent.set(`${target}.setSettings ${JSON.stringify(args)}`);
      const patch = args as Record<string, unknown>;
      if (
        target === "memory" &&
        patch.agentHotCap === 6000 &&
        (await Storage.getItem("holdBudget")) === "yes"
      ) {
        await new Promise<void>((resolve) => releaseSave.set(resolve));
        releaseSave.set(undefined);
      }
      host.state.update((state) => ({
        ...state,
        targets: {
          ...state.targets,
          [target]: {
            ...state.targets[target]!,
            sections: {
              ...state.targets[target]!.sections,
              settings: {
                ...(state.targets[target]!.sections.settings as Record<
                  string,
                  unknown
                >),
                ...patch,
              },
            },
          },
        },
      }));
    }
    if (target === "mcp" && action === "servers") {
      // Storage `mcp` "broken": the file is not valid JSON.
      if ((await Storage.getItem("mcp")) === "broken")
        throw new Error("mcp.json is not valid JSON");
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
      const { agentHotCap } = host.state().targets.memory!.sections
        .settings as { agentHotCap?: number };
      return {
        overview: {
          hotChars: 120,
          hotCap: agentHotCap ?? 4000,
          ...(budget && {
            prompt:
              agentHotCap === 9000
                ? {
                    chars: 3684,
                    omittedEntries: 0,
                    omittedPinned: 1,
                    omittedIndex: 2,
                  }
                : agentHotCap === 6000
                  ? { chars: 3100, omittedEntries: 0 }
                  : { chars: 2884, omittedEntries: 1 },
          }),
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
    if (target === "acp" && action === "save") {
      sent.set(`acp.save ${JSON.stringify(args)}`);
      return {
        ...((args as { agent?: Record<string, unknown> })?.agent ?? {}),
        runtime: `acp.${String((args as { agent?: { id?: string } })?.agent?.id ?? "")}`,
        status: "available",
      };
    }
    return {};
  }) as typeof host.call;

  const c = () =>
    palette(
      theme() === "system"
        ? colorScheme()
        : theme() === "dark"
          ? "dark"
          : "light",
    );

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={c}>
          <If when={sent() !== ""}>
            <Text>{sent()}</Text>
          </If>
          <If when={releaseSave() !== undefined}>
            <Button label="Finish saving" onPress={() => releaseSave()?.()} />
          </If>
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
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
