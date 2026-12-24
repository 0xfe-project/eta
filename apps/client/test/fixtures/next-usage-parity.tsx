import type {
  AgentView,
  CaptainIdentitySection,
  ConversationSummary,
  LlmAccounts,
  LlmQuota,
  RoutineSummary,
  UsageQueryResult,
  UsageSubscriptionsResult,
  UsageWindow,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { mount, signal, UrlScheme } from "nsh";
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

function makeSubscriptions(usedPct: number): UsageSubscriptionsResult {
  return {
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
            used: usedPct,
            resetsAt: new Date(now + 2 * 3_600_000).toISOString(),
            durationMs: 5 * 3_600_000,
          },
        ],
        observedAt: new Date(now).toISOString(),
      },
      {
        id: "codex:expired",
        machines: [{ id: "m2", name: "secret-laptop" }],
        runtime: "codex",
        label: "Codex Expired",
        state: "expired",
        windows: [],
        observedAt: new Date(now).toISOString(),
      },
      {
        id: "grok:signed-out",
        machines: [{ id: "m2", name: "secret-laptop" }],
        runtime: "grok",
        label: "Grok Build",
        state: "signed_out",
        windows: [],
        observedAt: new Date(now).toISOString(),
      },
    ],
  };
}

function makeUsageResult(
  window: UsageWindow,
  freeOnly: boolean,
  provider: string | null = null,
): UsageQueryResult {
  const mult =
    window === "5h"
      ? 0.08
      : window === "24h"
        ? 0.25
        : window === "30d"
          ? 3.2
          : 1;
  const costOf = (base: number) =>
    freeOnly ? 0 : Number((base * mult).toFixed(2));
  const isAnthropic = provider === "anthropic" || provider === "claude";
  const isOpenAi = provider === "openai" || provider === "codex";
  const scale = isAnthropic ? 0.675 : isOpenAi ? 0.325 : 1;

  const allModels = [
    {
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      requests: 80,
      failed: 1,
      input: 2_600_000,
      output: 460_000,
      cacheRead: 5_800_000,
      cacheWrite: 280_000,
      reasoning: 0,
      total: 9_140_000,
      cost: costOf(15.2),
    },
    {
      provider: "openai",
      model: "gpt-5.4",
      requests: 40,
      failed: 1,
      input: 1_400_000,
      output: 240_000,
      cacheRead: 2_700_000,
      cacheWrite: 140_000,
      reasoning: 0,
      total: 4_480_000,
      cost: costOf(7.3),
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
      requests: 80,
      failed: 1,
      input: 2_600_000,
      output: 460_000,
      cacheRead: 5_800_000,
      cacheWrite: 280_000,
      reasoning: 0,
      total: 9_140_000,
      cost: costOf(15.2),
    },
    {
      provider: "openai",
      requests: 40,
      failed: 1,
      input: 1_400_000,
      output: 240_000,
      cacheRead: 2_700_000,
      cacheWrite: 140_000,
      reasoning: 0,
      total: 4_480_000,
      cost: costOf(7.3),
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
          requests: Math.max(1, Math.round(80 * mult)),
          failed: 1,
          input: Math.round(2_600_000 * mult),
          output: Math.round(460_000 * mult),
          cacheRead: Math.round(5_800_000 * mult),
          cacheWrite: Math.round(280_000 * mult),
          reasoning: 0,
          total: Math.round(9_140_000 * mult),
          cost: costOf(15.2),
        }
      : isOpenAi
        ? {
            requests: Math.max(1, Math.round(40 * mult)),
            failed: 1,
            input: Math.round(1_400_000 * mult),
            output: Math.round(240_000 * mult),
            cacheRead: Math.round(2_700_000 * mult),
            cacheWrite: Math.round(140_000 * mult),
            reasoning: 0,
            total: Math.round(4_480_000 * mult),
            cost: costOf(7.3),
          }
        : {
            requests: Math.max(1, Math.round(120 * mult)),
            failed: 2,
            input: Math.round(4_000_000 * mult),
            output: Math.round(700_000 * mult),
            cacheRead: Math.round(8_500_000 * mult),
            cacheWrite: Math.round(420_000 * mult),
            reasoning: 0,
            total: Math.round(13_620_000 * mult),
            cost: costOf(22.5),
          },
    priorTotals:
      window === "24h" || window === "7d"
        ? {
            requests: Math.round(100 * scale),
            failed: 1,
            input: Math.round(3_200_000 * scale),
            output: Math.round(600_000 * scale),
            cacheRead: Math.round(7_000_000 * scale),
            cacheWrite: Math.round(300_000 * scale),
            reasoning: 0,
            total: Math.round(11_100_000 * scale),
            cost: costOf(18.0 * scale),
          }
        : null,
    days: Array.from({ length: 7 }, (_, i) => {
      const iso = new Date(now - (6 - i) * DAY_MS).toISOString().slice(0, 10);
      return {
        day: iso,
        requests: Math.max(1, Math.round((15 + i * 2) * scale)),
        failed: 0,
        input: Math.round((500_000 + i * 30_000) * scale),
        output: Math.round((90_000 + i * 10_000) * scale),
        cacheRead: Math.round(1_100_000 * scale),
        cacheWrite: Math.round(55_000 * scale),
        reasoning: 0,
        total: Math.round((1_745_000 + i * 40_000) * scale),
        cost: costOf((2.4 + i * 0.3) * scale),
        costByProvider: (freeOnly
          ? {}
          : isAnthropic
            ? { anthropic: costOf((2.4 + i * 0.3) * scale) }
            : isOpenAi
              ? { openai: costOf((2.4 + i * 0.3) * scale) }
              : {
                  anthropic: costOf((2.4 + i * 0.3) * 0.675),
                  openai: costOf((2.4 + i * 0.3) * 0.325),
                }) as Record<string, number>,
      };
    }),
    models,
    providers,
    agents: [
      {
        agentId: "neon",
        requests: Math.round(78 * scale),
        failed: 1,
        input: Math.round(2_500_000 * scale),
        output: Math.round(440_000 * scale),
        cacheRead: Math.round(5_500_000 * scale),
        cacheWrite: Math.round(260_000 * scale),
        reasoning: 0,
        total: Math.round(8_700_000 * scale),
        cost: costOf(14.1 * scale),
      },
      {
        agentId: null,
        requests: Math.round(42 * scale),
        failed: 1,
        input: Math.round(1_500_000 * scale),
        output: Math.round(260_000 * scale),
        cacheRead: Math.round(3_000_000 * scale),
        cacheWrite: Math.round(160_000 * scale),
        reasoning: 0,
        total: Math.round(4_920_000 * scale),
        cost: costOf(8.4 * scale),
      },
    ],
    routines: [
      {
        routineId: "rt-1",
        requests: Math.max(1, Math.round(20 * scale)),
        failed: 0,
        input: Math.round(600_000 * scale),
        output: Math.round(110_000 * scale),
        cacheRead: Math.round(1_000_000 * scale),
        cacheWrite: Math.round(45_000 * scale),
        reasoning: 0,
        total: Math.round(1_755_000 * scale),
        cost: costOf(3.8 * scale),
      },
    ],
  };
}

function Fixture() {
  const params = new URL(UrlScheme.url() || "https://eta.example/usage")
    .searchParams;
  const freeOnly = params.get("free") === "1";
  let failOnce = params.get("failOnce") === "1";
  // `offline=1`: the connection dropped before any usage came.
  const offline = params.get("offline") === "1";
  let freshCount = 0;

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

  const accounts: LlmAccounts = {
    connectors: [{ id: "anthropic", name: "Claude" }],
    connections: [
      {
        id: "gw-err",
        connector: "anthropic",
        label: "Expired Key",
        plan: "Pro",
      } as LlmAccounts["connections"][number],
    ],
  } as unknown as LlmAccounts;

  const quotas: LlmQuota[] = [
    {
      connectionId: "gw-err",
      plan: "Pro",
      windows: [],
      error: { code: "login_expired", message: "Expired" },
      observedAt: new Date(now).toISOString(),
    },
  ];

  host.state.update((s) => ({
    ...s,
    status: offline ? "reconnecting" : "open",
    ops: ["usage.query", "usage.subscriptions", "llm.refresh"],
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
        { id: "neon", name: "Neon", plugins: [] } as unknown as AgentView,
      ]),
      plugins: list([]),
      routines: list([{ id: "rt-1", name: "Nightly Audit" } as RoutineSummary]),
      inbox: list([]),
      tasks: list([]),
      llm: {
        sections: { accounts, quota: quotas },
        revisions: {},
        version: 0,
      },
      captain: { ...captainIdentity, revisions: {}, version: 0 },
    },
  }));
  if (offline) host.disconnected.set(true);
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>(target: string, method: string, args: unknown) => {
    if (target === "usage" && method === "subscriptions") {
      const fresh = (args as { fresh?: boolean })?.fresh === true;
      if (fresh) freshCount += 1;
      return makeSubscriptions(fresh ? 55 + freshCount : 42) as T;
    }
    if (target === "usage" && method === "query") {
      if (offline) throw new Error("Failed to fetch");
      if (failOnce) {
        failOnce = false;
        throw new Error("Simulated usage query timeout");
      }
      const w = (args as { window?: UsageWindow })?.window ?? "7d";
      const p = (args as { provider?: string | null })?.provider ?? null;
      return makeUsageResult(w, freeOnly, p) as T;
    }
    if (target === "llm" && method === "refresh") {
      return undefined as T;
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
