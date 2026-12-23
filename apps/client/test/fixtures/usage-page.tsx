import type {
  AgentView,
  ConversationSummary,
  LlmAccounts,
  LlmQuota,
  ModelUsage,
  ProvidersView,
  RoutineSummary,
  UsageAgentSummary,
  UsageDayBucket,
  UsageProviderSummary,
  UsageQueryArgs,
  UsageSubscription,
  UsageQueryResult,
  UsageRoutineSummary,
  UsageTotals,
  UsageWindow,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { mount, signal, Text, UrlScheme, View, windowSize } from "nsh";
import { Workspace } from "../../src/app/workspace";
import { Fonts, Palette, palette, Screen } from "../../src/components";
import { createLanguagePreference, LanguageSettings } from "../../src/i18n";
import { createHost, Host } from "../../src/services/host";

const NOW = Date.now();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WINDOW_MS: Record<UsageWindow, number> = {
  "5h": 5 * HOUR,
  "24h": DAY,
  "7d": 7 * DAY,
  "30d": 30 * DAY,
};

interface SampleRow {
  at: number;
  provider: string;
  model: string;
  agentId: string | null;
  routineId: string | null;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  requests: number;
  failed: number;
}

const SAMPLE_ROWS: SampleRow[] = [
  // Inside 5h
  {
    at: NOW - 1 * HOUR,
    provider: "claude",
    model: "claude-opus-4-6",
    agentId: "agent-jinjian",
    routineId: null,
    input: 420_000,
    output: 95_000,
    cacheRead: 3_100_000,
    cacheWrite: 180_000,
    cost: 4.82,
    requests: 42,
    failed: 1,
  },
  {
    at: NOW - 2 * HOUR,
    provider: "codex",
    model: "gpt-5.3-codex",
    agentId: "agent-opus",
    routineId: null,
    input: 310_000,
    output: 72_000,
    cacheRead: 1_450_000,
    cacheWrite: 0,
    cost: 1.85,
    requests: 31,
    failed: 0,
  },
  {
    at: NOW - 3 * HOUR,
    provider: "antigravity",
    model: "gemini-3.1-pro",
    agentId: null,
    routineId: "routine-ci",
    input: 210_000,
    output: 44_000,
    cacheRead: 820_000,
    cacheWrite: 55_000,
    cost: 1.04,
    requests: 19,
    failed: 1,
  },
  // Inside 24h (outside 5h)
  {
    at: NOW - 12 * HOUR,
    provider: "claude",
    model: "claude-sonnet-4-6",
    agentId: "agent-captain",
    routineId: null,
    input: 680_000,
    output: 140_000,
    cacheRead: 4_200_000,
    cacheWrite: 240_000,
    cost: 6.1,
    requests: 64,
    failed: 2,
  },
  {
    at: NOW - 18 * HOUR,
    provider: "deepseek",
    model: "deepseek-reasoner",
    agentId: "agent-executor",
    routineId: null,
    input: 520_000,
    output: 160_000,
    cacheRead: 1_900_000,
    cacheWrite: 0,
    cost: 0.91,
    requests: 48,
    failed: 0,
  },
  // Prior 24h ([NOW - 48h, NOW - 24h))
  {
    at: NOW - 30 * HOUR,
    provider: "claude",
    model: "claude-opus-4-6",
    agentId: "agent-jinjian",
    routineId: null,
    input: 910_000,
    output: 185_000,
    cacheRead: 5_100_000,
    cacheWrite: 320_000,
    cost: 11.4,
    requests: 88,
    failed: 3,
  },
  {
    at: NOW - 36 * HOUR,
    provider: "codex",
    model: "gpt-5.3-codex",
    agentId: null,
    routineId: "routine-clean",
    input: 380_000,
    output: 84_000,
    cacheRead: 1_700_000,
    cacheWrite: 0,
    cost: 2.21,
    requests: 37,
    failed: 0,
  },
  // Inside 7d (outside 48h)
  {
    at: NOW - 3 * DAY,
    provider: "claude",
    model: "claude-opus-4-6",
    agentId: "agent-opus",
    routineId: null,
    input: 1_400_000,
    output: 260_000,
    cacheRead: 8_400_000,
    cacheWrite: 490_000,
    cost: 16.5,
    requests: 140,
    failed: 2,
  },
  {
    at: NOW - 4 * DAY,
    provider: "antigravity",
    model: "gemini-3.1-pro",
    agentId: null,
    routineId: null,
    input: 740_000,
    output: 115_000,
    cacheRead: 2_600_000,
    cacheWrite: 190_000,
    cost: 3.12,
    requests: 76,
    failed: 1,
  },
  {
    at: NOW - 5 * DAY,
    provider: "deepseek",
    model: "deepseek-reasoner",
    agentId: null,
    routineId: "routine-sec",
    input: 620_000,
    output: 190_000,
    cacheRead: 2_100_000,
    cacheWrite: 0,
    cost: 1.05,
    requests: 58,
    failed: 0,
  },
  // Prior 7d ([NOW - 14d, NOW - 7d))
  {
    at: NOW - 9 * DAY,
    provider: "claude",
    model: "claude-sonnet-4-6",
    agentId: "agent-jinjian",
    routineId: null,
    input: 1_800_000,
    output: 310_000,
    cacheRead: 9_600_000,
    cacheWrite: 510_000,
    cost: 14.8,
    requests: 190,
    failed: 4,
  },
  {
    at: NOW - 11 * DAY,
    provider: "codex",
    model: "gpt-5.3-codex",
    agentId: "agent-executor",
    routineId: null,
    input: 920_000,
    output: 190_000,
    cacheRead: 4_100_000,
    cacheWrite: 0,
    cost: 5.22,
    requests: 95,
    failed: 1,
  },
  // Inside 30d (outside 14d)
  {
    at: NOW - 16 * DAY,
    provider: "claude",
    model: "claude-opus-4-6",
    agentId: "agent-jinjian",
    routineId: null,
    input: 2_400_000,
    output: 420_000,
    cacheRead: 13_200_000,
    cacheWrite: 780_000,
    cost: 28.4,
    requests: 225,
    failed: 5,
  },
  {
    at: NOW - 21 * DAY,
    provider: "commandcode",
    model: "command-code-v2",
    agentId: "agent-lihua",
    routineId: null,
    input: 560_000,
    output: 120_000,
    cacheRead: 1_100_000,
    cacheWrite: 0,
    cost: 2.63,
    requests: 62,
    failed: 2,
  },
  {
    at: NOW - 26 * DAY,
    provider: "codex",
    model: "gpt-5.3-codex",
    agentId: "agent-captain",
    routineId: null,
    input: 1_150_000,
    output: 215_000,
    cacheRead: 5_200_000,
    cacheWrite: 0,
    cost: 6.33,
    requests: 112,
    failed: 1,
  },
];

function emptyTotals(): UsageTotals {
  return {
    requests: 0,
    failed: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    total: 0,
    cost: 0,
  };
}

function addRow(target: UsageTotals, row: SampleRow) {
  target.requests += row.requests;
  target.failed += row.failed;
  target.input += row.input;
  target.output += row.output;
  target.cacheRead += row.cacheRead;
  target.cacheWrite += row.cacheWrite;
  target.total += row.input + row.output + row.cacheRead + row.cacheWrite;
  target.cost = Math.round((target.cost + row.cost) * 1e6) / 1e6;
}

/** The same report with every cost at 0, as the host gives it when nothing has a price. */
function withoutCosts(result: UsageQueryResult): UsageQueryResult {
  const free = <T extends { cost: number }>(item: T): T => ({
    ...item,
    cost: 0,
  });
  return {
    ...result,
    totals: free(result.totals),
    priorTotals: result.priorTotals && free(result.priorTotals),
    days: result.days.map((day) => ({ ...free(day), costByProvider: {} })),
    models: result.models.map(free),
    providers: result.providers.map(free),
    agents: result.agents.map(free),
    routines: result.routines.map(free),
  };
}

function computeQueryResult(
  args: UsageQueryArgs,
  empty: boolean,
): UsageQueryResult {
  if (empty) {
    return {
      window: args.window,
      provider: args.provider ?? null,
      asOf: NOW,
      totals: emptyTotals(),
      priorTotals:
        args.window === "24h" || args.window === "7d" ? emptyTotals() : null,
      days: [],
      models: [],
      providers: [],
      agents: [],
      routines: [],
    };
  }
  const provider = args.provider?.trim() || null;
  const span = WINDOW_MS[args.window];
  const since = NOW - span;
  const retentionSince = NOW - WINDOW_MS["30d"];

  const inWindowAll = SAMPLE_ROWS.filter((r) => r.at >= since);
  const inWindow = provider
    ? inWindowAll.filter((r) => r.provider === provider)
    : inWindowAll;
  const totals = emptyTotals();
  for (const row of inWindow) addRow(totals, row);

  let priorTotals: UsageTotals | null = null;
  if (args.window === "24h" || args.window === "7d") {
    priorTotals = emptyTotals();
    const priorRows = SAMPLE_ROWS.filter(
      (r) =>
        r.at >= since - span &&
        r.at < since &&
        (!provider || r.provider === provider),
    );
    for (const row of priorRows) addRow(priorTotals, row);
  }

  const dayMap = new Map<string, UsageDayBucket>();
  const dayRows = SAMPLE_ROWS.filter(
    (r) => r.at >= retentionSince && (!provider || r.provider === provider),
  );
  for (const row of dayRows) {
    const day = new Date(row.at).toISOString().slice(0, 10);
    let bucket = dayMap.get(day);
    if (!bucket) {
      bucket = { day, ...emptyTotals(), costByProvider: {} };
      dayMap.set(day, bucket);
    }
    addRow(bucket, row);
    bucket.costByProvider[row.provider] =
      Math.round(
        ((bucket.costByProvider[row.provider] ?? 0) + row.cost) * 1e6,
      ) / 1e6;
  }
  const days = [...dayMap.values()].sort((a, b) => a.day.localeCompare(b.day));

  const modelMap = new Map<string, ModelUsage>();
  for (const row of inWindow) {
    const key = `${row.provider}\u0000${row.model}`;
    let m = modelMap.get(key);
    if (!m) {
      m = { provider: row.provider, model: row.model, ...emptyTotals() };
      modelMap.set(key, m);
    }
    addRow(m, row);
  }
  const models = [...modelMap.values()].sort((a, b) => b.total - a.total);

  const provMap = new Map<string, UsageProviderSummary>();
  for (const row of inWindowAll) {
    let p = provMap.get(row.provider);
    if (!p) {
      p = { provider: row.provider, ...emptyTotals() };
      provMap.set(row.provider, p);
    }
    addRow(p, row);
  }
  const providers = [...provMap.values()].sort((a, b) => b.total - a.total);

  const agentMap = new Map<string | null, UsageAgentSummary>();
  for (const row of inWindow.filter((r) => r.routineId === null)) {
    let a = agentMap.get(row.agentId);
    if (!a) {
      a = { agentId: row.agentId, ...emptyTotals() };
      agentMap.set(row.agentId, a);
    }
    addRow(a, row);
  }
  const agents = [...agentMap.values()].sort((a, b) => b.total - a.total);

  const routineMap = new Map<string, UsageRoutineSummary>();
  for (const row of inWindow.filter((r) => r.routineId !== null)) {
    const rid = row.routineId!;
    let r = routineMap.get(rid);
    if (!r) {
      r = { routineId: rid, ...emptyTotals() };
      routineMap.set(rid, r);
    }
    addRow(r, row);
  }
  const routines = [...routineMap.values()].sort((a, b) => b.total - a.total);

  return {
    window: args.window,
    provider,
    asOf: NOW,
    totals,
    priorTotals,
    days,
    models,
    providers,
    agents,
    routines,
  };
}

function Fixture() {
  const host = createHost();
  const observedIso = new Date(NOW).toISOString();
  let params = new URLSearchParams();
  const rawUrl = UrlScheme.url();
  if (rawUrl) {
    try {
      params = new URL(rawUrl).searchParams;
    } catch {
      // Ignore malformed test URLs.
    }
  }
  const themeMode = params.get("theme") === "dark" ? "dark" : "light";
  const empty = params.get("empty") === "1";
  const noQuotas = params.get("noQuotas") === "1";
  const showTrace = params.get("trace") === "1";
  // `subs=1`: the host reads the CLIs' own subscriptions (#685); `subs=none` reads none, and with
  // `gateway=none` there is no quota at all: the empty state.
  const subsMode = params.get("subs");
  const noGateway = params.get("gateway") === "none";
  // `free=1`: nothing has a price (subscriptions and gateways report none), every cost is 0.
  const free = params.get("free") === "1";
  // `slow=<ms>`: the host takes that long to answer a usage read, as a real one can.
  const slowMs = Number(params.get("slow") ?? 0);
  // `refuse=1`: the first usage read is refused, the next one answered.
  let refusals = params.get("refuse") === "1" ? 1 : 0;
  // `offline=1`: the connection dropped before any usage came.
  const offline = params.get("offline") === "1";
  // `subs=refused`: the subscriptions cannot be read the first time, and can the next.
  let subsRefusals = params.get("subs") === "refused" ? 1 : 0;
  const answer = async <T,>(value: T): Promise<T> => {
    if (slowMs > 0) await new Promise((done) => setTimeout(done, slowMs));
    return value;
  };
  const requestedLocale = params.get("locale");

  const language = createLanguagePreference();
  if (requestedLocale === "en" || requestedLocale === "zh") {
    language.set(requestedLocale);
  }

  const calls = signal<string[]>([]);

  const initialQuotas: LlmQuota[] = noQuotas
    ? []
    : [
        {
          connectionId: "conn-claude-max",
          plan: "Max 20x",
          observedAt: observedIso,
          windows: [
            {
              kind: "5h",
              used: 68,
              durationSeconds: 18_000,
              resetsAt: new Date(NOW + 72 * 60_000).toISOString(),
            },
            {
              kind: "weekly",
              used: 44,
              durationSeconds: (7 * DAY) / 1000,
              resetsAt: new Date(NOW + 3 * DAY + 14 * HOUR).toISOString(),
            },
          ],
        },
        {
          connectionId: "conn-codex-pro",
          plan: "Pro",
          observedAt: observedIso,
          windows: [
            {
              kind: "5h",
              used: 22,
              durationSeconds: 18_000,
              resetsAt: new Date(NOW + 195 * 60_000).toISOString(),
            },
            {
              kind: "weekly",
              used: 31,
              durationSeconds: (7 * DAY) / 1000,
              resetsAt: new Date(NOW + 4 * DAY + 2 * HOUR).toISOString(),
            },
          ],
        },
        {
          connectionId: "conn-antigravity",
          plan: "Ultra",
          observedAt: observedIso,
          windows: [
            {
              kind: "5h",
              used: 94,
              durationSeconds: 18_000,
              resetsAt: new Date(NOW + 28 * 60_000).toISOString(),
            },
            {
              kind: "weekly",
              used: 52,
              durationSeconds: (7 * DAY) / 1000,
              resetsAt: new Date(NOW + 3 * DAY + 10 * HOUR).toISOString(),
            },
          ],
        },
        {
          connectionId: "conn-kimi",
          plan: "OAuth",
          windows: [],
          error: {
            code: "login_expired",
            message: "The login has expired.",
          },
        },
      ];

  const accounts: LlmAccounts = {
    ready: true,
    connectors: [
      { id: "claude", name: "Claude", flow: "oauth_device" },
      { id: "codex", name: "Codex", flow: "oauth_device" },
      { id: "antigravity", name: "Antigravity", flow: "oauth_redirect" },
      { id: "kimi", name: "Kimi", flow: "oauth_device" },
    ],
    connections: [
      {
        id: "conn-claude-max",
        connector: "claude",
        label: "main",
        plan: "Max 20x",
        state: "active",
        createdAt: "2026-01-01",
      },
      {
        id: "conn-codex-pro",
        connector: "codex",
        label: "work",
        plan: "Pro",
        state: "active",
        createdAt: "2026-01-01",
      },
      {
        id: "conn-antigravity",
        connector: "antigravity",
        label: "team",
        plan: "Ultra",
        state: "active",
        createdAt: "2026-01-01",
      },
      {
        id: "conn-kimi",
        connector: "kimi",
        label: "oauth",
        plan: "OAuth",
        state: "needs_login",
        createdAt: "2026-01-01",
      },
    ],
  };

  const agents: AgentView[] = [
    {
      id: "agent-jinjian",
      name: "金渐层",
      runtime: "eta",
      model: "claude-opus-4-6",
      instructions: "",
      status: "idle",
    },
    {
      id: "agent-opus",
      name: "Opus",
      runtime: "eta",
      model: "claude-opus-4-6",
      instructions: "",
      status: "idle",
    },
    {
      id: "agent-captain",
      name: "Captain",
      runtime: "eta",
      model: "claude-sonnet-4-6",
      systemRole: "captain",
      instructions: "",
      status: "idle",
    },
    {
      id: "agent-executor",
      name: "Executor",
      runtime: "eta",
      model: "deepseek-reasoner",
      instructions: "",
      status: "idle",
    },
    {
      id: "agent-lihua",
      name: "狸花猫",
      runtime: "eta",
      model: "command-code-v2",
      instructions: "",
      status: "idle",
    },
  ] as unknown as AgentView[];

  const routines: RoutineSummary[] = [
    { id: "routine-ci", name: "CI 巡检日报" },
    { id: "routine-clean", name: "每日工作树清理" },
    { id: "routine-sec", name: "依赖安全扫描" },
  ] as unknown as RoutineSummary[];

  const group: ConversationSummary = {
    id: "group",
    projectId: "project",
    kind: "group",
    name: "eta",
    archived: false,
    stewardId: null,
    participants: [],
    lastSeq: 0,
    readSeq: 0,
    unread: 0,
    preview: "",
    lastMessageAt: null,
    createdAt: 0,
    updatedAt: 0,
  };

  const providers: ProvidersView = {
    revision: "r1",
    providers: [
      {
        id: "deepseek",
        balanceRevision: "b1",
        kind: "deepseek",
        name: "DeepSeek",
        baseUrl: "https://api.deepseek.com",
        hasApiKey: true,
        models: [{ id: "deepseek-reasoner", name: "deepseek-reasoner" }],
      },
      {
        id: "commandcode",
        balanceRevision: "b2",
        kind: "commandcode",
        name: "Command Code",
        baseUrl: "https://api.commandcode.ai/provider/v1",
        hasApiKey: true,
        models: [{ id: "command-code-v2", name: "command-code-v2" }],
      },
    ],
  };

  host.state.update((state) => ({
    ...state,
    status: offline ? "reconnecting" : "open",
    ops:
      subsMode === null
        ? ["usage.query", "llm.refresh"]
        : ["usage.query", "llm.refresh", "usage.subscriptions"],
    targets: {
      ...state.targets,
      agents: { version: 1, revisions: {}, sections: { list: agents } },
      projects: { version: 1, revisions: {}, sections: { list: [] } },
      conversations: {
        version: 1,
        revisions: {},
        sections: { list: [group] },
      },
      "conversations.group": {
        version: 1,
        revisions: {},
        sections: { timeline: { messages: [], hasMore: false, held: [] } },
      },
      routines: { version: 1, revisions: {}, sections: { list: routines } },
      providers: {
        version: 1,
        revisions: {},
        sections: { config: providers },
      },
      llm: {
        version: 1,
        revisions: {},
        sections: {
          accounts,
          models: [],
          quota: noGateway ? [] : initialQuotas,
        },
      },
      ...(offline
        ? {}
        : {
            usage: {
              version: 1,
              revisions: {},
              sections: {
                agents: [],
                routines: [],
                models: [],
                days: [],
                providers: [],
              },
            },
          }),
    },
  }));
  if (offline) host.disconnected.set(true);
  host.address.set({ origin: "http://example.invalid" });

  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (target === "usage" && action === "query") {
      const payload = args as UsageQueryArgs;
      calls.update((prev) => [
        ...prev,
        `usage.query:${payload.window}:${payload.provider ?? "all"}`,
      ]);
      if (offline) throw new Error("Failed to fetch");
      if (refusals > 0) {
        refusals -= 1;
        throw new Error("refused by host");
      }
      const result = computeQueryResult(payload, empty);
      return (await answer(free ? withoutCosts(result) : result)) as T;
    }
    if (target === "usage" && action === "subscriptions") {
      const fresh = (args as { fresh?: boolean } | undefined)?.fresh === true;
      calls.update((prev) => [
        ...prev,
        `usage.subscriptions:${fresh ? "fresh" : "cached"}`,
      ]);
      if (subsRefusals > 0) {
        subsRefusals -= 1;
        throw new Error("refused by host");
      }
      return (await answer({
        subscriptions: subsMode === "1" ? cliSubscriptions(Date.now()) : [],
        observedAt: null,
      })) as T;
    }
    if (target === "llm" && action === "refresh") {
      calls.update((prev) => [...prev, "llm.refresh"]);
      host.state.update((prev) => {
        const currentQuota = (prev.targets.llm?.sections.quota ??
          []) as LlmQuota[];
        return {
          ...prev,
          targets: {
            ...prev.targets,
            llm: {
              ...prev.targets.llm!,
              version: (prev.targets.llm?.version ?? 1) + 1,
              sections: {
                ...prev.targets.llm!.sections,
                quota: currentQuota.map((q) =>
                  q.error
                    ? q
                    : {
                        ...q,
                        windows: q.windows.map((w, idx) =>
                          idx === 0
                            ? { ...w, used: Math.min(99, w.used + 1) }
                            : w,
                        ),
                      },
                ),
              },
            },
          },
        };
      });
      return {} as T;
    }
    return {} as T;
  };

  const layout = (): Layout =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  const c = () => palette(themeMode, "default", "mocha");
  const noop = () => {};

  return (
    <LanguageSettings.Provider value={language}>
      <Host.Provider value={host}>
        <Palette.Provider value={c}>
          <Fonts.Provider value={() => ({ interface: "", mono: "" })}>
            <Screen.Provider value={layout}>
              <View style={{ flex: 1, backgroundColor: c().canvas }}>
                <Workspace
                  layout={layout()}
                  theme={themeMode}
                  onTheme={noop}
                  paletteId="default"
                  onPalette={noop}
                  flavor="mocha"
                  onFlavor={noop}
                  chatWidth="standard"
                  onChatWidth={noop}
                  chatRail={false}
                  onChatRail={noop}
                  onFonts={noop}
                  onConnect={noop}
                />
                <If when={showTrace}>
                  <Each of={calls()}>{(entry) => <Text>{entry()}</Text>}</Each>
                </If>
              </View>
            </Screen.Provider>
          </Fonts.Provider>
        </Palette.Provider>
      </Host.Provider>
    </LanguageSettings.Provider>
  );
}

/** The shapes a real host answered with, ids and times made up. */
function cliSubscriptions(now: number): UsageSubscription[] {
  const at = (ms: number) => new Date(now + ms).toISOString();
  const HOUR = 3_600_000;
  return [
    {
      id: "primary:claude",
      machines: [{ id: "primary", name: "this host" }],
      runtime: "claude",
      label: "Claude Code",
      state: "available",
      plan: "Max 20x",
      rateLimited: false,
      windows: [
        {
          id: "five_hour",
          label: "Current session",
          used: 41,
          resetsAt: at(2 * HOUR),
          durationMs: 5 * HOUR,
          scope: { kind: "account" },
        },
        {
          id: "seven_day",
          label: "Current week (all models)",
          used: 23,
          resetsAt: at(80 * HOUR),
          durationMs: 168 * HOUR,
          scope: { kind: "account" },
        },
        {
          id: "seven_day_opus",
          label: "Current week (Opus)",
          used: 57,
          resetsAt: at(80 * HOUR),
          durationMs: 168 * HOUR,
          scope: { kind: "model", name: "Opus" },
        },
      ],
      observedAt: at(0),
    },
    {
      id: "laptop:codex",
      machines: [{ id: "laptop", name: "laptop" }],
      runtime: "codex",
      label: "Codex",
      state: "expired",
      reason: "access_token_expired",
      windows: [],
      observedAt: at(0),
    },
    {
      id: "laptop:antigravity",
      machines: [{ id: "laptop", name: "laptop" }],
      runtime: "antigravity",
      label: "Antigravity",
      state: "signed_out",
      reason: "not_authenticated",
      windows: [],
      observedAt: at(0),
    },
  ];
}

mount(Fixture);
