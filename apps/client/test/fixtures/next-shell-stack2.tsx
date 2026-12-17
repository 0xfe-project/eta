import type {
  AgentView,
  BoardTaskView,
  CaptainIdentitySection,
  ConversationSummary,
  NotificationView,
  PluginView,
} from "@eta/client-contracts";
import type {
  IconVariant,
  Theme,
  UiVersion,
} from "../../src/shared/appearance-types";
import { mount, signal, Text, View } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { NextNotificationHost } from "../../src/next/ui";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { requestedTemplate } from "../../src/shared/templates/link";
import { palette, Palette } from "../../src/shared/theme";

const at = new Date(2026, 2, 10, 11, 0).getTime();

const makeConv = (
  id: string,
  name: string,
  preview: string,
  participants: string[],
  archived = false,
): ConversationSummary => ({
  id,
  projectId: "proj-1",
  kind: "group",
  name,
  archived,
  stewardId: participants[0] ?? "neon",
  participants: participants.map((agentId) => ({
    agentId,
    sessionId: null,
    lastSeq: 1,
    status: "idle",
  })),
  lastSeq: 5,
  readSeq: 5,
  unread: 0,
  preview,
  lastMessageAt: at,
  createdAt: at,
  updatedAt: at,
});

function Fixture() {
  const host = createHost();
  const savedHosts = createSavedHosts({
    syncLegacy: false,
    initial: [
      {
        origin: "http://127.0.0.1:8787",
        name: "Local Dev",
        local: true,
        lastConnectedAt: at,
      },
    ],
  });

  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("colorful");
  const iconVariant = signal<IconVariant>("colorful");
  const notifEnabled = signal(true);
  const captainFail = signal(false);
  const rpcCalls = signal<string[]>([]);
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const conversationsSignal = signal<ConversationSummary[]>([
    makeConv("nshvm", "nshvm", "Working on shell parity", ["neon", "gold"]),
    makeConv("design", "Swiss Redesign", "Tokens synced", ["neon"]),
  ]);
  const agentsSignal = signal<AgentView[]>([
    {
      id: "captain",
      name: "Captain",
      systemRole: "captain",
      runtime: "eta",
      plugins: [],
      persona: "",
      machineId: null,
    } as unknown as AgentView,
    {
      id: "neon",
      name: "Neon",
      runtime: "eta",
      plugins: [],
      persona: "",
      machineId: null,
    } as unknown as AgentView,
    {
      id: "gold",
      name: "Gold",
      runtime: "eta",
      plugins: [],
      persona: "",
      machineId: null,
    } as unknown as AgentView,
  ]);
  const pluginsSignal = signal<PluginView[]>([
    {
      name: "slack-tools",
      description: "Slack tools",
      enabled: true,
      state: "ready",
      version: "1.0.0",
      source: { kind: "market", source: "official", repo: "eta/plugins" },
      reports: [],
      skills: [],
      servers: [],
      requires: [],
      machines: [],
      fields: [],
      headers: [],
      problem: null,
      agents: [],
      bundledAgents: [
        {
          id: "standup-bot",
          name: "Standup Bot",
          description: "Collects daily team standup notes in Slack.",
          instructions: "Run standups across team channels.",
          path: "agents/standup-bot.md",
        },
      ],
    } as unknown as PluginView,
  ]);
  const pendingNotifsSignal = signal<NotificationView[]>([]);
  const captainNotifsSignal = signal<NotificationView[]>([]);
  const captainConvSignal = signal<ConversationSummary | null>(null);

  const captainIdentity = () => ({
    sections: {
      identity: {
        agentId: "captain",
        name: "Captain",
        home: "/home/captain",
        model: "src:model",
        conversationId: captainConvSignal()?.id ?? null,
        createdAt: at,
        conversation: captainConvSignal(),
      } as unknown as CaptainIdentitySection,
    },
  });

  function syncHost() {
    host.state.update((s) => ({
      ...s,
      status: "open",
      ops: [
        "conversations.update",
        "conversations.resetContext",
        "conversations.create",
        "agents.create",
        "captain.direct",
        "agents.runtimes",
        "plugins.marketCatalog",
      ],
      targets: {
        ...s.targets,
        conversations: list(conversationsSignal()),
        agents: list(agentsSignal()),
        plugins: list(pluginsSignal()),
        projects: list([
          {
            id: "proj-1",
            name: "eta",
            display: "~/repo/eta",
            path: "/home/user/repo/eta",
            machineId: "primary",
            archived: false,
            createdAt: at,
            updatedAt: at,
          },
        ]),
        machines: list([
          {
            id: "primary",
            name: "Primary",
            kind: "primary",
            status: "online",
          },
        ]),
        providers: {
          sections: {
            config: {
              providers: [
                {
                  id: "src",
                  name: "Source",
                  kind: "openai-compatible",
                  baseUrl: "https://example.invalid",
                  hasApiKey: true,
                  models: [
                    {
                      id: "model",
                      name: "Neon Model",
                      maxContextTokens: null,
                      reasoning: false,
                    },
                  ],
                },
              ],
              defaultModel: "src:model",
            },
          },
          revisions: {},
          version: 0,
        },
        inbox: list([]),
        tasks: list([
          {
            id: "task-42",
            number: 42,
            title: "Verify global shell parity",
            description: "",
            status: "in_progress",
            assigneeAgentId: "neon",
            createdBy: { kind: "user" },
            conversationId: "nshvm",
            archivedAt: null,
            runStatus: null,
            createdAt: at,
            updatedAt: at,
          } as unknown as BoardTaskView,
        ]),
        notifications: {
          sections: {
            pending: pendingNotifsSignal(),
            captain: captainNotifsSignal(),
          },
          revisions: {},
          version: 1,
        },
        captain: { ...captainIdentity(), revisions: {}, version: 0 },
      },
    }));
  }

  syncHost();
  host.address.set({ origin: "http://127.0.0.1:8787", local: true });

  let seqCounter = 1;
  host.call = (async <T,>(
    target: string,
    action: string,
    args?: Record<string, unknown>,
  ): Promise<T> => {
    rpcCalls.update((prev) => [
      ...prev,
      `${target}.${action}:${JSON.stringify(args ?? {})}`,
    ]);
    if (target === "captain" && action === "direct") {
      if (captainFail()) throw new Error("captain unavailable");
      const capConv: ConversationSummary = {
        ...makeConv("captain-chat", "Captain", "", ["captain"]),
        kind: "captain",
      };
      captainConvSignal.set(capConv);
      syncHost();
      return { conversationId: "captain-chat", conversation: capConv } as T;
    }
    if (target === "conversations" && action === "update") {
      const id = String(args?.conversationId ?? "");
      conversationsSignal.update((list) =>
        list.map((c) =>
          c.id === id
            ? {
                ...c,
                ...(typeof args?.name === "string"
                  ? { name: args.name.trim() }
                  : {}),
                ...(typeof args?.archived === "boolean"
                  ? { archived: args.archived }
                  : {}),
              }
            : c,
        ),
      );
      syncHost();
      return {} as T;
    }
    if (target === "conversations" && action === "resetContext") {
      return {} as T;
    }
    if (target === "agents" && action === "create") {
      const id = `agent-${++seqCounter}`;
      const agent = {
        id,
        name: String(args?.name ?? "Agent"),
        runtime: (args?.runtime as AgentView["runtime"]) ?? "eta",
        plugins: (args?.plugins as string[]) ?? [],
        persona: String(args?.persona ?? ""),
        machineId: (args?.machineId as string | null) ?? null,
        homeProjectId: `home-${id}`,
        avatarSeed: args?.avatarSeed,
      } as unknown as AgentView;
      agentsSignal.update((list) => [...list, agent]);
      syncHost();
      return { agent } as T;
    }
    if (target === "conversations" && action === "create") {
      const id = `conv-${++seqCounter}`;
      const created = makeConv(
        id,
        String(args?.name ?? `Chat ${seqCounter}`),
        "",
        (args?.agentIds as string[]) ?? ["neon"],
      );
      conversationsSignal.update((list) => [...list, created]);
      syncHost();
      return { conversation: created } as T;
    }
    if (target === "agents" && action === "runtimes") {
      return { runtimes: [] } as T;
    }
    if (target === "plugins" && action === "marketCatalog") {
      return { sources: [] } as T;
    }
    return undefined as T;
  }) as typeof host.call;

  let notifSeq = 0;
  const c = () => palette(theme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={c}>
          <View style={{ flex: 1 }}>
            <NextWorkspace
              layout="desktop"
              theme={theme()}
              onTheme={theme.set}
              paletteId="default"
              onPalette={() => {}}
              flavor="mocha"
              onFlavor={() => {}}
              chatWidth="standard"
              onChatWidth={() => {}}
              chatRail={false}
              onChatRail={() => {}}
              onFonts={() => {}}
              uiVersion={uiVersion()}
              onUiVersion={uiVersion.set}
              iconVariant={iconVariant()}
              onIconVariant={iconVariant.set}
              notifications={{
                enabled: notifEnabled,
                changeEnabled: notifEnabled.set,
              }}
              onConnect={() => {}}
            />
            <NextNotificationHost />

            {/* Fixture verification triggers */}
            <View
              style={{
                flexDirection: "row",
                gap: 4,
                height: 24,
                paddingHorizontal: 8,
                alignItems: "center",
              }}
            >
              <View
                testID="test-toggle-icon-variant"
                role="button"
                onPress={() =>
                  iconVariant.set(
                    iconVariant() === "colorful" ? "mono" : "colorful",
                  )
                }
              >
                <Text>{`icon:${iconVariant()}`}</Text>
              </View>
              <View
                testID="test-trigger-pending-notif"
                role="button"
                onPress={() => {
                  pendingNotifsSignal.set([
                    {
                      kind: "waiting",
                      id: `eta:waiting:design`,
                      conversationId: "design",
                      agentId: "neon",
                      count: ++notifSeq,
                      excerpt: "Ready for review",
                      askedAt: at,
                    } as unknown as NotificationView,
                  ]);
                  syncHost();
                }}
              >
                <Text>trigger-notif</Text>
              </View>
              <View
                testID="test-toggle-notif-enabled"
                role="button"
                onPress={() => notifEnabled.set(!notifEnabled())}
              >
                <Text>{`notif:${notifEnabled()}`}</Text>
              </View>
              <View
                testID="test-toggle-captain-fail"
                role="button"
                onPress={() => captainFail.set(!captainFail())}
              >
                <Text>{`capfail:${captainFail()}`}</Text>
              </View>
              <View
                testID="test-deep-link-template"
                role="button"
                onPress={() => requestedTemplate.set("triage")}
              >
                <Text>deep-link</Text>
              </View>
              <Text testID="test-calls">{rpcCalls().join("\n")}</Text>
            </View>
          </View>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
