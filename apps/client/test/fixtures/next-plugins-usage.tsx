import type {
  AgentView,
  CaptainIdentitySection,
  ConversationSummary,
  MarketCatalog,
  MarketPreview,
  PluginView,
  RoutineSummary,
  UsageQueryResult,
  UsageSubscriptionsResult,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { mount, signal } from "nsh";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.UTC(2026, 11, 10, 12, 0);
const DAY_MS = 24 * 3_600_000;

const conv = (id: string, name: string): ConversationSummary => ({
  id,
  projectId: "proj-1",
  kind: "group",
  name,
  archived: false,
  stewardId: "neon",
  participants: [
    { agentId: "neon", sessionId: null, lastSeq: 1, status: "idle" },
  ],
  lastSeq: 1,
  readSeq: 1,
  unread: 0,
  preview: "",
  lastMessageAt: now,
  createdAt: now,
  updatedAt: now,
});

const pluginsFixture: PluginView[] = [
  {
    name: "github-mcp",
    version: "1.4.2",
    description: "GitHub repositories, PR reviews, and issue workflows.",
    source: {
      kind: "git",
      repo: "https://github.com/eta-market/github-mcp",
      rev: "main",
      sha: "a1b2c3d4e5f60000111122223333444455556666",
      path: ".",
    },
    enabled: true,
    state: "ready",
    problem: null,
    reports: [],
    skills: [{ name: "pr-review", description: "Review pull requests" }],
    servers: [
      {
        name: "github",
        transport: "stdio",
        command: ["npx", "-y", "@modelcontextprotocol/server-github"],
        env: ["GITHUB_TOKEN"],
        headers: [],
        plainHttp: false,
        problem: null,
      },
    ],
    requires: ["npx"],
    machines: [],
    fields: [
      {
        name: "GITHUB_TOKEN",
        title: "GitHub Token",
        description: "Personal access token",
        type: "string",
        secret: true,
        required: true,
        set: true,
        value: null,
        agent: "none",
        level: "none",
        levels: ["none", "read"],
        issue: null,
      },
      {
        name: "AUTO_LABEL",
        title: "Auto-label PRs",
        description: "Automatically apply size labels",
        type: "boolean",
        secret: false,
        required: false,
        set: true,
        value: true,
        default: true,
        agent: "none",
        level: "none",
        levels: ["none"],
        issue: null,
      },
      {
        name: "MAX_FILES",
        title: "Max Diff Files",
        description: "Maximum files per review",
        type: "number",
        int: true,
        min: 1,
        max: 200,
        secret: false,
        required: false,
        set: true,
        value: 40,
        default: 40,
        agent: "none",
        level: "none",
        levels: ["none"],
        issue: null,
      },
      {
        name: "REVIEW_STYLE",
        title: "Review Style",
        description: "Tone of review feedback",
        type: "select",
        multiple: false,
        options: [
          { value: "concise", label: "Concise" },
          { value: "thorough", label: "Thorough" },
        ],
        secret: false,
        required: false,
        set: true,
        value: "concise",
        default: "concise",
        agent: "none",
        level: "none",
        levels: ["none"],
        issue: null,
      },
    ],
    headers: [],
    agents: [{ id: "neon", name: "Neon" }],
  },
  {
    name: "linear-sync",
    version: "0.9.0",
    description: "Sync tasks and project issues with Linear.",
    source: {
      kind: "local",
      path: "/plugins/linear-sync",
    },
    enabled: true,
    state: "needs_config",
    problem: null,
    reports: [],
    skills: [],
    servers: [
      {
        name: "linear",
        transport: "sse",
        url: "https://mcp.linear.app/sse",
        env: [],
        headers: ["Authorization"],
        plainHttp: false,
        problem: null,
      },
    ],
    requires: [],
    machines: [],
    fields: [
      {
        name: "LINEAR_API_KEY",
        title: "Linear API Key",
        description: "Workspace API key",
        type: "string",
        secret: true,
        required: true,
        set: false,
        value: null,
        agent: "none",
        level: "none",
        levels: ["none"],
        issue: { field: "LINEAR_API_KEY", code: "required" },
      },
    ],
    headers: [],
    agents: [],
  },
];

const catalogFixture: MarketCatalog = {
  proxy: "",
  sources: [
    {
      source: {
        url: "composio://builtin",
        name: "Composio",
        enabled: true,
        kind: "composio",
      },
      entries: [],
      rejected: [],
      error: null,
      status: "ready",
      toolkits: [
        {
          kind: "composio",
          slug: "slack",
          name: "Slack",
          description: "Send messages and read channels via Composio OAuth.",
          auth: "oauth",
          authSchemes: ["OAUTH2"],
          managed: true,
          categories: ["Communication", "Team"],
          logo: null,
          appUrl: "https://slack.com",
          toolsCount: 42,
          source: "composio://builtin",
          sourceName: "Composio",
        },
        {
          kind: "composio",
          slug: "hackernews",
          name: "Hacker News",
          description: "Read top stories and comments without sign-in.",
          auth: "none",
          authSchemes: [],
          managed: true,
          categories: ["News"],
          logo: null,
          appUrl: null,
          toolsCount: 6,
          source: "composio://builtin",
          sourceName: "Composio",
        },
      ],
    },
    {
      source: {
        url: "https://github.com/eta-market/catalog",
        name: "eta-market",
        enabled: true,
        kind: "git",
      },
      entries: [
        {
          name: "figma-mcp",
          description: "Inspect Figma design frames, styles, and tokens.",
          author: "eta-team",
          version: "2.1.0",
          repo: "https://github.com/eta-market/figma-mcp",
          path: "plugins/figma",
          rev: "9f8e7d6c5b4a32109876543210fedcba12345678",
          homepage: null,
          requires: ["node"],
          installed: "no",
          unsupported: null,
          source: "https://github.com/eta-market/catalog",
          sourceName: "eta-market",
        },
        {
          name: "github-mcp",
          description: "GitHub repositories, PR reviews, and issue workflows.",
          author: "eta-team",
          version: "1.4.2",
          repo: "https://github.com/eta-market/github-mcp",
          path: ".",
          rev: "a1b2c3d4e5f60000111122223333444455556666",
          homepage: null,
          requires: ["npx"],
          installed: "this",
          unsupported: null,
          source: "https://github.com/eta-market/catalog",
          sourceName: "eta-market",
        },
      ],
      rejected: [],
      error: null,
      updatedAt: now - 3_600_000,
    },
  ],
};

const previewFixture: MarketPreview = {
  name: "figma-mcp",
  version: "2.1.0",
  description: "Inspect Figma design frames, styles, and tokens.",
  repo: "https://github.com/eta-market/figma-mcp",
  path: "plugins/figma",
  sha: "9f8e7d6c5b4a32109876543210fedcba12345678",
  requires: ["node"],
  servers: [
    {
      name: "figma",
      transport: "stdio",
      command: ["npx", "-y", "figma-developer-mcp"],
      env: ["FIGMA_API_KEY"],
      headers: [],
      plainHttp: false,
      problem: null,
      fixedEnv: { FIGMA_READONLY: "1" },
      cwd: null,
    },
  ],
  skills: [{ name: "figma-inspect", description: "Inspect frames" }],
  proxy: null,
  reports: [],
  layout: null,
  fields: [{ name: "FIGMA_API_KEY", secret: true, required: true }],
  bundledAgents: [
    {
      id: "design-auditor",
      name: "Design Auditor",
      description: "Checks visual parity against Figma frames.",
      path: "agents/design-auditor.md",
      instructions: "Audit visual parity.",
    },
  ],
};

const subscriptionsFixture: UsageSubscriptionsResult = {
  observedAt: new Date(now).toISOString(),
  subscriptions: [
    {
      id: "claude:acct-1",
      machines: [{ id: "m1", name: "local" }],
      runtime: "claude",
      label: "Claude Code",
      state: "available",
      plan: "max",
      windows: [
        {
          id: "five_hour",
          label: "5h",
          used: 42,
          resetsAt: new Date(now + 2 * 3_600_000).toISOString(),
          durationMs: 5 * 3_600_000,
        },
      ],
      observedAt: new Date(now).toISOString(),
    },
    {
      id: "codex:acct-2",
      machines: [{ id: "m1", name: "local" }],
      runtime: "codex",
      label: "Codex",
      state: "available",
      plan: "Pro",
      windows: [
        {
          id: "seven_day",
          label: "7d",
          used: 74,
          resetsAt: new Date(now + 3 * DAY_MS).toISOString(),
          durationMs: 7 * DAY_MS,
        },
      ],
      observedAt: new Date(now).toISOString(),
    },
  ],
};

function makeUsageResult(
  window: "24h" | "7d" | "30d",
  provider: string | null = null,
): UsageQueryResult {
  const mult = window === "24h" ? 0.2 : window === "30d" ? 3.5 : 1;
  const isAnthropic = provider === "anthropic" || provider === "claude";
  const isOpenAi = provider === "openai" || provider === "codex";
  const scale = isAnthropic ? 0.67 : isOpenAi ? 0.33 : 1;
  const allModels = [
    {
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      requests: 90,
      failed: 1,
      input: 2_800_000,
      output: 440_000,
      cacheRead: 6_200_000,
      cacheWrite: 300_000,
      reasoning: 0,
      total: 9_740_000,
      cost: Number((12.3 * mult).toFixed(2)),
    },
    {
      provider: "openai",
      model: "gpt-5.4",
      requests: 52,
      failed: 1,
      input: 1_400_000,
      output: 240_000,
      cacheRead: 2_900_000,
      cacheWrite: 150_000,
      reasoning: 0,
      total: 4_690_000,
      cost: Number((6.12 * mult).toFixed(2)),
    },
  ];
  const models = isAnthropic
    ? allModels.filter((m) => m.provider === "anthropic")
    : isOpenAi
      ? allModels.filter((m) => m.provider === "openai")
      : allModels;
  const allProviders = [
    {
      provider: "anthropic",
      requests: 90,
      failed: 1,
      input: 2_800_000,
      output: 440_000,
      cacheRead: 6_200_000,
      cacheWrite: 300_000,
      reasoning: 0,
      total: 9_740_000,
      cost: Number((12.3 * mult).toFixed(2)),
    },
    {
      provider: "openai",
      requests: 52,
      failed: 1,
      input: 1_400_000,
      output: 240_000,
      cacheRead: 2_900_000,
      cacheWrite: 150_000,
      reasoning: 0,
      total: 4_690_000,
      cost: Number((6.12 * mult).toFixed(2)),
    },
  ];
  const providers = isAnthropic
    ? allProviders.filter((p) => p.provider === "anthropic")
    : isOpenAi
      ? allProviders.filter((p) => p.provider === "openai")
      : allProviders;

  return {
    window,
    provider,
    asOf: now,
    totals: isAnthropic
      ? {
          requests: Math.round(90 * mult),
          failed: 1,
          input: Math.round(2_800_000 * mult),
          output: Math.round(440_000 * mult),
          cacheRead: Math.round(6_200_000 * mult),
          cacheWrite: Math.round(300_000 * mult),
          reasoning: 0,
          total: Math.round(9_740_000 * mult),
          cost: Number((12.3 * mult).toFixed(2)),
        }
      : isOpenAi
        ? {
            requests: Math.round(52 * mult),
            failed: 1,
            input: Math.round(1_400_000 * mult),
            output: Math.round(240_000 * mult),
            cacheRead: Math.round(2_900_000 * mult),
            cacheWrite: Math.round(150_000 * mult),
            reasoning: 0,
            total: Math.round(4_690_000 * mult),
            cost: Number((6.12 * mult).toFixed(2)),
          }
        : {
            requests: Math.round(142 * mult),
            failed: 2,
            input: Math.round(4_200_000 * mult),
            output: Math.round(680_000 * mult),
            cacheRead: Math.round(9_100_000 * mult),
            cacheWrite: Math.round(450_000 * mult),
            reasoning: 0,
            total: Math.round(14_430_000 * mult),
            cost: Number((18.42 * mult).toFixed(2)),
          },
    priorTotals: {
      requests: Math.round(120 * scale),
      failed: 1,
      input: Math.round(3_600_000 * scale),
      output: Math.round(590_000 * scale),
      cacheRead: Math.round(7_800_000 * scale),
      cacheWrite: Math.round(390_000 * scale),
      reasoning: 0,
      total: Math.round(12_380_000 * scale),
      cost: Number((16.1 * scale).toFixed(2)),
    },
    days: Array.from({ length: 7 }, (_, i) => {
      const iso = new Date(now - (6 - i) * DAY_MS).toISOString().slice(0, 10);
      return {
        day: iso,
        requests: Math.max(1, Math.round((18 + i * 2) * scale)),
        failed: 0,
        input: Math.round((520_000 + i * 40_000) * scale),
        output: Math.round((85_000 + i * 10_000) * scale),
        cacheRead: Math.round(1_200_000 * scale),
        cacheWrite: Math.round(60_000 * scale),
        reasoning: 0,
        total: Math.round((1_865_000 + i * 50_000) * scale),
        cost: Number(((2.1 + i * 0.35) * mult * scale).toFixed(2)),
        costByProvider: (isOpenAi
          ? {
              openai: Number(((2.1 + i * 0.35) * mult * scale).toFixed(2)),
            }
          : {
              anthropic: Number(((2.1 + i * 0.35) * mult * scale).toFixed(2)),
            }) as Record<string, number>,
      };
    }),
    models,
    providers,
    agents: [
      {
        agentId: "neon",
        requests: Math.round(88 * scale),
        failed: 1,
        input: Math.round(2_600_000 * scale),
        output: Math.round(420_000 * scale),
        cacheRead: Math.round(5_800_000 * scale),
        cacheWrite: Math.round(280_000 * scale),
        reasoning: 0,
        total: Math.round(9_100_000 * scale),
        cost: Number((11.5 * mult * scale).toFixed(2)),
      },
      {
        agentId: "gold",
        requests: Math.round(54 * scale),
        failed: 1,
        input: Math.round(1_600_000 * scale),
        output: Math.round(260_000 * scale),
        cacheRead: Math.round(3_300_000 * scale),
        cacheWrite: Math.round(170_000 * scale),
        reasoning: 0,
        total: Math.round(5_330_000 * scale),
        cost: Number((6.92 * mult * scale).toFixed(2)),
      },
    ],
    routines: [
      {
        routineId: "rt-1",
        requests: Math.max(1, Math.round(24 * scale)),
        failed: 0,
        input: Math.round(640_000 * scale),
        output: Math.round(120_000 * scale),
        cacheRead: Math.round(1_100_000 * scale),
        cacheWrite: Math.round(50_000 * scale),
        reasoning: 0,
        total: Math.round(1_910_000 * scale),
        cost: Number((3.45 * mult * scale).toFixed(2)),
      },
    ],
  };
}

function Fixture() {
  const host = createHost();
  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("colorful");
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const captainIdentity: { sections: { identity: CaptainIdentitySection } } = {
    sections: {
      identity: {
        agentId: "captain",
        name: "Captain",
        home: "/home/captain",
        model: "fake:model",
        conversationId: "captain-chat",
        createdAt: now,
        conversation: { ...conv("captain-chat", "Captain"), kind: "captain" },
      },
    },
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["usage.query", "usage.subscriptions", "plugins.setLevel"],
    targets: {
      ...s.targets,
      conversations: list([conv("eta", "eta")]),
      agents: list([
        {
          id: "captain",
          name: "Captain",
          systemRole: "captain",
          plugins: [],
        } as unknown as AgentView,
        {
          id: "neon",
          name: "Neon",
          plugins: ["github-mcp"],
        } as unknown as AgentView,
        { id: "gold", name: "Gold", plugins: [] } as unknown as AgentView,
      ]),
      plugins: list(pluginsFixture),
      routines: list([{ id: "rt-1", name: "Nightly Audit" } as RoutineSummary]),
      inbox: list([]),
      tasks: list([]),
      captain: { ...captainIdentity, revisions: {}, version: 0 },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  const calls: { target: string; method: string; args: unknown }[] = [];
  host.call = async <T,>(target: string, method: string, args: unknown) => {
    calls.push({ target, method, args });
    if (target === "plugins" && method === "marketCatalog") {
      return catalogFixture as T;
    }
    if (target === "plugins" && method === "marketPreview") {
      return previewFixture as T;
    }
    if (target === "plugins" && method === "composioConnected") {
      return { status: "ready", slugs: ["slack"] } as T;
    }
    if (target === "plugins" && method === "composioAdded") {
      return { status: "ready", slugs: [] } as T;
    }
    if (target === "plugins" && method === "composioStatus") {
      return { enabled: true, configured: true } as T;
    }
    if (target === "plugins" && method === "composioToolkits") {
      return {
        toolkits: [
          {
            slug: "slack",
            name: "Slack",
            description: "Send messages and read channels via Composio OAuth.",
          },
        ],
      } as T;
    }
    if (target === "plugins" && method === "composioPlugins") {
      return {
        plugins: [
          {
            slug: "slack",
            name: "@composio/slack",
            provider: "composio",
            enabled: true,
            state: "ready",
          },
        ],
      } as T;
    }
    if (target === "plugins" && method === "configure") {
      return { state: "ready", issues: [] } as T;
    }
    if (target === "plugins" && method === "testServer") {
      return {
        status: "ok",
        ms: 42,
        serverName: "github-mcp-server",
        serverVersion: "1.4.2",
        toolCount: 2,
        resourceCount: 0,
        promptCount: 0,
        tools: [
          {
            name: "list_pull_requests",
            description: "List open pull requests in a repository",
            params: ["owner", "repo"],
          },
          {
            name: "get_pull_request",
            description: "Fetch pull request metadata and diff",
            params: ["owner", "repo", "number"],
          },
        ],
      } as T;
    }
    if (target === "plugins" && method === "composioAdd") {
      return { status: "ready" } as T;
    }
    if (target === "plugins" && method === "composioDisconnect") {
      return { status: "ready" } as T;
    }
    if (target === "usage" && method === "subscriptions") {
      return subscriptionsFixture as T;
    }
    if (target === "usage" && method === "query") {
      const w = (args as { window?: "24h" | "7d" | "30d" })?.window ?? "7d";
      const p = (args as { provider?: string | null })?.provider ?? null;
      return makeUsageResult(w, p) as T;
    }
    return undefined as T;
  };

  const c = () => palette(theme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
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
          onConnect={() => {}}
        />
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
