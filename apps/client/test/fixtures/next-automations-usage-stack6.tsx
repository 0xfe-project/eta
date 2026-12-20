import type {
  AgentView,
  BriefView,
  CaptainIdentitySection,
  ConversationSummary,
  FeedbackView,
  LlmAccounts,
  LlmQuota,
  ProvidersView,
  RoutineArgs,
  RoutineSummary,
  RunView,
  TriggerCatalogItem,
  UsageQueryResult,
  UsageSubscriptionsResult,
  UsageWindow,
  WebhookTriggerInfo,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { mount, signal } from "nsh";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.UTC(2026, 11, 10, 12, 0);
const DAY_MS = 24 * 3_600_000;

const CLAUDE_SVG =
  '<svg viewBox="0 0 24 24" fill="none"><path fill="currentColor" d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5Z"/></svg>';
const OPENAI_SVG =
  '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="2"/></svg>';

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

function makeUsageResult(
  window: UsageWindow,
  provider: string | null,
): UsageQueryResult {
  const mult =
    window === "5h" ? 0.1 : window === "24h" ? 0.3 : window === "30d" ? 3 : 1;
  const isAnthropic = provider === "anthropic" || provider === "claude";
  const isOpenAi = provider === "openai" || provider === "codex";
  const scale = isAnthropic ? 0.65 : isOpenAi ? 0.35 : 1;
  const dayCount = window === "30d" ? 30 : 7;

  const allModels = [
    {
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      requests: Math.round(90 * mult),
      failed: 1,
      input: Math.round(2_600_000 * mult),
      output: Math.round(420_000 * mult),
      cacheRead: Math.round(5_800_000 * mult),
      cacheWrite: Math.round(250_000 * mult),
      reasoning: 0,
      total: Math.round(9_070_000 * mult),
      cost: Number((15.6 * mult).toFixed(2)),
    },
    {
      provider: "openai",
      model: "gpt-5.4",
      requests: Math.round(50 * mult),
      failed: 1,
      input: Math.round(1_400_000 * mult),
      output: Math.round(230_000 * mult),
      cacheRead: Math.round(2_800_000 * mult),
      cacheWrite: Math.round(130_000 * mult),
      reasoning: 0,
      total: Math.round(4_560_000 * mult),
      cost: Number((8.4 * mult).toFixed(2)),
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
      requests: Math.round(90 * mult),
      failed: 1,
      input: Math.round(2_600_000 * mult),
      output: Math.round(420_000 * mult),
      cacheRead: Math.round(5_800_000 * mult),
      cacheWrite: Math.round(250_000 * mult),
      reasoning: 0,
      total: Math.round(9_070_000 * mult),
      cost: Number((15.6 * mult).toFixed(2)),
    },
    {
      provider: "openai",
      requests: Math.round(50 * mult),
      failed: 1,
      input: Math.round(1_400_000 * mult),
      output: Math.round(230_000 * mult),
      cacheRead: Math.round(2_800_000 * mult),
      cacheWrite: Math.round(130_000 * mult),
      reasoning: 0,
      total: Math.round(4_560_000 * mult),
      cost: Number((8.4 * mult).toFixed(2)),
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
          input: Math.round(2_600_000 * mult),
          output: Math.round(420_000 * mult),
          cacheRead: Math.round(5_800_000 * mult),
          cacheWrite: Math.round(250_000 * mult),
          reasoning: 0,
          total: Math.round(9_070_000 * mult),
          cost: Number((15.6 * mult).toFixed(2)),
        }
      : isOpenAi
        ? {
            requests: Math.round(50 * mult),
            failed: 1,
            input: Math.round(1_400_000 * mult),
            output: Math.round(230_000 * mult),
            cacheRead: Math.round(2_800_000 * mult),
            cacheWrite: Math.round(130_000 * mult),
            reasoning: 0,
            total: Math.round(4_560_000 * mult),
            cost: Number((8.4 * mult).toFixed(2)),
          }
        : {
            requests: Math.round(140 * mult),
            failed: 2,
            input: Math.round(4_000_000 * mult),
            output: Math.round(650_000 * mult),
            cacheRead: Math.round(8_600_000 * mult),
            cacheWrite: Math.round(380_000 * mult),
            reasoning: 0,
            total: Math.round(13_630_000 * mult),
            cost: Number((24.0 * mult).toFixed(2)),
          },
    priorTotals: null,
    days: Array.from({ length: dayCount }, (_, i) => {
      const iso = new Date(now - (dayCount - 1 - i) * DAY_MS)
        .toISOString()
        .slice(0, 10);
      return {
        day: iso,
        requests: Math.max(1, Math.round((12 + (i % 7) * 2) * scale)),
        failed: i % 5 === 0 ? 1 : 0,
        input: Math.round(420_000 * scale),
        output: Math.round(75_000 * scale),
        cacheRead: Math.round(920_000 * scale),
        cacheWrite: Math.round(40_000 * scale),
        reasoning: 0,
        total: Math.round(1_455_000 * scale),
        cost: Number(((2.0 + (i % 4) * 0.4) * scale).toFixed(2)),
        costByProvider: (isAnthropic
          ? { anthropic: Number(((2.0 + (i % 4) * 0.4) * scale).toFixed(2)) }
          : isOpenAi
            ? { openai: Number(((2.0 + (i % 4) * 0.4) * scale).toFixed(2)) }
            : {
                anthropic: Number(((2.0 + (i % 4) * 0.4) * 0.65).toFixed(2)),
                openai: Number(((2.0 + (i % 4) * 0.4) * 0.35).toFixed(2)),
              }) as Record<string, number>,
      };
    }),
    models,
    providers,
    agents: [
      {
        agentId: "neon",
        requests: Math.round(95 * scale * mult),
        failed: 1,
        input: Math.round(2_700_000 * scale * mult),
        output: Math.round(440_000 * scale * mult),
        cacheRead: Math.round(5_900_000 * scale * mult),
        cacheWrite: Math.round(260_000 * scale * mult),
        reasoning: 0,
        total: Math.round(9_300_000 * scale * mult),
        cost: Number((16.2 * scale * mult).toFixed(2)),
      },
      {
        agentId: "gold",
        requests: Math.round(45 * scale * mult),
        failed: 1,
        input: Math.round(1_300_000 * scale * mult),
        output: Math.round(210_000 * scale * mult),
        cacheRead: Math.round(2_700_000 * scale * mult),
        cacheWrite: Math.round(120_000 * scale * mult),
        reasoning: 0,
        total: Math.round(4_330_000 * scale * mult),
        cost: Number((7.8 * scale * mult).toFixed(2)),
      },
    ],
    routines: [
      {
        routineId: "rt-1",
        requests: Math.max(1, Math.round(20 * scale * mult)),
        failed: 0,
        input: Math.round(500_000 * scale * mult),
        output: Math.round(90_000 * scale * mult),
        cacheRead: Math.round(900_000 * scale * mult),
        cacheWrite: Math.round(40_000 * scale * mult),
        reasoning: 0,
        total: Math.round(1_530_000 * scale * mult),
        cost: Number((3.2 * scale * mult).toFixed(2)),
      },
    ],
  };
}

function Fixture() {
  const host = createHost();
  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("colorful");

  let freshCount = 0;
  let webhookInfo: WebhookTriggerInfo = {
    routineId: "r-wh",
    path: "/hooks/tok_stack6_1",
    publicUrl: null,
    authMode: "hmac-sha256",
    headerName: "X-Hub-Signature-256",
    hasSecret: true,
    secret: "whsec_stack6_alpha",
  };

  let routinesList: RoutineSummary[] = [
    {
      id: "r-wh",
      name: "Webhook 构建巡检",
      schedule: null,
      trigger: {
        provider: "webhook",
        source: "github",
        trigger: "workflow_run",
        accountId: null,
        config: { authMode: "hmac-sha256", headerName: "X-Hub-Signature-256" },
        instanceId: "ti-wh-1",
        mode: "webhook",
        pollingIntervalMinutes: null,
        fallbackReason: null,
        status: "active",
        lastError: null,
        lastEventAt: now - 3_600_000,
      },
      timezone: "Europe/Berlin",
      enabled: true,
      nextRunAt: null,
      revising: false,
      unseenReports: 1,
      unseenFailures: 0,
      createdAt: now - 7 * DAY_MS,
      updatedAt: now - 3_600_000,
      runs: [
        {
          id: "run-wh-1",
          routineId: "r-wh",
          startedBy: "trigger",
          status: "sent",
          startedAt: now - 3_600_000,
          finishedAt: now - 3_570_000,
          title: "GitHub Webhook 触发检查通过",
          sessionId: "sess-wh-1",
        },
      ],
    },
  ];

  const runsByRoutine: Record<string, RunView[]> = {
    "r-wh": [
      {
        id: "run-wh-1",
        routineId: "r-wh",
        startedBy: "trigger",
        status: "sent",
        startedAt: now - 3_600_000,
        finishedAt: now - 3_570_000,
        title: "GitHub Webhook 触发检查通过",
        sessionId: "sess-wh-1",
        report: "## Webhook 巡检\n\n- 构建任务全部成功",
        error: null,
        gateReason: null,
        steps: [],
        seenAt: null,
        feedback: [],
      },
    ],
  };

  const briefsByRoutine: Record<string, BriefView[]> = {
    "r-wh": [
      {
        version: 1,
        text: "收到 webhook 后巡检流水线状态。",
        createdAt: now - 7 * DAY_MS,
        feedback: null,
      },
    ],
  };

  const catalogTriggers: TriggerCatalogItem[] = [
    {
      provider: "github",
      source: "github",
      sourceName: "GitHub",
      trigger: "workflow_run",
      name: "工作流运行",
      description: "Triggered when workflow finishes",
      modes: ["webhook"],
      configSchema: {},
      payloadSchema: {},
      accounts: [],
    },
  ];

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

  const providersConfig: ProvidersView = {
    revision: "1",
    providers: [
      {
        id: "anthropic",
        name: "Anthropic",
        kind: "anthropic",
        baseUrl: "https://api.anthropic.com",
        hasApiKey: true,
        models: [{ id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" }],
      } as unknown as ProvidersView["providers"][number],
      {
        id: "openai",
        name: "OpenAI",
        kind: "openai",
        baseUrl: "https://api.openai.com",
        hasApiKey: true,
        models: [{ id: "gpt-5.4", name: "GPT-5.4" }],
      } as unknown as ProvidersView["providers"][number],
    ],
  };

  const accounts: LlmAccounts = {
    connectors: [{ id: "anthropic", name: "Anthropic" }],
    connections: [],
  } as unknown as LlmAccounts;

  const quotas: LlmQuota[] = [];

  const syncTargets = () => {
    const routineTargets: Record<
      string,
      {
        sections: Record<string, unknown>;
        revisions: Record<string, number>;
        version: number;
      }
    > = {};
    for (const r of routinesList) {
      routineTargets[`routines.${r.id}`] = {
        sections: {
          info: r,
          briefs: briefsByRoutine[r.id] ?? [],
          runs: runsByRoutine[r.id] ?? [],
        },
        revisions: {},
        version: 0,
      };
    }

    host.state.update((s) => ({
      ...s,
      status: "open",
      ops: [
        "routines.create",
        "routines.update",
        "routines.delete",
        "routines.run",
        "routines.seen",
        "routines.triggers",
        "routines.feedback",
        "routines.webhookInfo",
        "routines.webhookRotate",
        "routines.webhookSetSecret",
        "usage.query",
        "usage.subscriptions",
        "llm.refresh",
        "providers.logos",
      ],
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
            model: "claude-sonnet-4-6",
            plugins: [],
          } as unknown as AgentView,
          {
            id: "gold",
            name: "Gold",
            model: "gpt-5.4",
            plugins: [],
          } as unknown as AgentView,
        ]),
        plugins: list([]),
        inbox: list([]),
        tasks: list([]),
        routines: {
          sections: {
            list: routinesList,
            status: { captainOn: true, reason: null },
          },
          revisions: {},
          version: 0,
        },
        ...routineTargets,
        providers: {
          sections: { config: providersConfig },
          revisions: {},
          version: 0,
        },
        llm: {
          sections: { accounts, quota: quotas },
          revisions: {},
          version: 0,
        },
        captain: { ...captainIdentity, revisions: {}, version: 0 },
      },
    }));
  };

  syncTargets();
  host.address.set({ origin: "http://example.invalid" });

  const subsResult = (pct: number): UsageSubscriptionsResult => ({
    observedAt: new Date(now).toISOString(),
    subscriptions: [
      {
        id: "claude:1",
        machines: [{ id: "m1", name: "host" }],
        runtime: "claude",
        label: "Claude Code",
        state: "available",
        plan: "max",
        windows: [{ id: "five_hour", label: "5h", used: pct }],
        observedAt: new Date(now).toISOString(),
      },
      {
        id: "codex:1",
        machines: [{ id: "m1", name: "host" }],
        runtime: "codex",
        label: "Codex",
        state: "available",
        plan: "plus",
        windows: [{ id: "five_hour", label: "5h", used: 22 }],
        observedAt: new Date(now).toISOString(),
      },
    ],
  });

  host.call = async <T,>(
    target: string,
    action: string,
    args?: unknown,
  ): Promise<T> => {
    if (target === "providers" && action === "logos") {
      return {
        logos: {
          "runtime:claude": CLAUDE_SVG,
          "runtime:codex": OPENAI_SVG,
          "provider:anthropic": CLAUDE_SVG,
          "provider:openai": OPENAI_SVG,
        },
      } as T;
    }
    if (target === "usage" && action === "subscriptions") {
      if ((args as { fresh?: boolean })?.fresh) freshCount += 1;
      return subsResult(40 + freshCount * 10) as T;
    }
    if (target === "usage" && action === "query") {
      const w = (args as { window?: UsageWindow })?.window ?? "7d";
      const p = (args as { provider?: string | null })?.provider ?? null;
      return makeUsageResult(w, p) as T;
    }
    if (target === "llm" && action === "refresh") return undefined as T;

    if (target === "routines") {
      if (action === "triggers")
        return { triggers: catalogTriggers, providers: [] } as T;
      if (action === "seen") {
        const { routineId } = args as RoutineArgs["seen"];
        routinesList = routinesList.map((r) =>
          r.id === routineId
            ? { ...r, unseenReports: 0, unseenFailures: 0 }
            : r,
        );
        syncTargets();
        return { routine: routinesList.find((r) => r.id === routineId) } as T;
      }
      if (action === "feedback") {
        const { routineId, runId, text } = args as RoutineArgs["feedback"];
        const entry: FeedbackView = {
          id: `fb-${Date.now()}`,
          runId,
          text,
          createdAt: Date.now(),
          briefVersion: 2,
          revisionFailed: false,
        };
        runsByRoutine[routineId] = (runsByRoutine[routineId] ?? []).map(
          (run) =>
            run.id === runId
              ? { ...run, feedback: [...run.feedback, entry] }
              : run,
        );
        syncTargets();
        return { feedback: entry } as T;
      }
      if (action === "webhookInfo") return { ...webhookInfo } as T;
      if (action === "webhookSetSecret") {
        const { secret } = args as RoutineArgs["webhookSetSecret"];
        webhookInfo = {
          ...webhookInfo,
          hasSecret: true,
          secret: secret.trim(),
        };
        return { ...webhookInfo } as T;
      }
      if (action === "webhookRotate") {
        webhookInfo = {
          ...webhookInfo,
          path: "/hooks/tok_stack6_rotated",
          secret: "whsec_stack6_beta",
        };
        return { ...webhookInfo } as T;
      }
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
