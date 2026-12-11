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
  return {
    window,
    provider: null,
    asOf: now,
    totals: {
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
            requests: 100,
            failed: 1,
            input: 3_200_000,
            output: 600_000,
            cacheRead: 7_000_000,
            cacheWrite: 300_000,
            reasoning: 0,
            total: 11_100_000,
            cost: costOf(18.0),
          }
        : null,
    days: Array.from({ length: 7 }, (_, i) => {
      const iso = new Date(now - (6 - i) * DAY_MS).toISOString().slice(0, 10);
      return {
        day: iso,
        requests: 15 + i * 2,
        failed: 0,
        input: 500_000 + i * 30_000,
        output: 90_000 + i * 10_000,
        cacheRead: 1_100_000,
        cacheWrite: 55_000,
        reasoning: 0,
        total: 1_745_000 + i * 40_000,
        cost: costOf(2.4 + i * 0.3),
        costByProvider: (freeOnly
          ? {}
          : { anthropic: costOf(2.4 + i * 0.3) }) as Record<string, number>,
      };
    }),
    models: [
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
    ],
    providers: [],
    agents: [
      {
        agentId: "neon",
        requests: 78,
        failed: 1,
        input: 2_500_000,
        output: 440_000,
        cacheRead: 5_500_000,
        cacheWrite: 260_000,
        reasoning: 0,
        total: 8_700_000,
        cost: costOf(14.1),
      },
      {
        agentId: null,
        requests: 42,
        failed: 1,
        input: 1_500_000,
        output: 260_000,
        cacheRead: 3_000_000,
        cacheWrite: 160_000,
        reasoning: 0,
        total: 4_920_000,
        cost: costOf(8.4),
      },
    ],
    routines: [
      {
        routineId: "rt-1",
        requests: 20,
        failed: 0,
        input: 600_000,
        output: 110_000,
        cacheRead: 1_000_000,
        cacheWrite: 45_000,
        reasoning: 0,
        total: 1_755_000,
        cost: costOf(3.8),
      },
    ],
  };
}

function Fixture() {
  const params = new URL(UrlScheme.url() || "https://eta.example/usage")
    .searchParams;
  const freeOnly = params.get("free") === "1";
  let failOnce = params.get("failOnce") === "1";
  let freshCount = 0;

  const host = createHost();
  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("next");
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
    status: "open",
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
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>(target: string, method: string, args: unknown) => {
    if (target === "usage" && method === "subscriptions") {
      const fresh = (args as { fresh?: boolean })?.fresh === true;
      if (fresh) freshCount += 1;
      return makeSubscriptions(fresh ? 55 + freshCount : 42) as T;
    }
    if (target === "usage" && method === "query") {
      if (failOnce) {
        failOnce = false;
        throw new Error("Simulated usage query timeout");
      }
      const w = (args as { window?: UsageWindow })?.window ?? "7d";
      return makeUsageResult(w, freeOnly) as T;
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
