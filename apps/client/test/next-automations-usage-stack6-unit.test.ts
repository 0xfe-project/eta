import type {
  UsageQueryResult,
  UsageSubscription,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  canSubmitRunFeedback,
  feedbackRevisionMeta,
  WEBHOOK_SECRET_MASK,
  webhookAuthLabel,
} from "../src/shared/routines/automations";
import { logoKey, resolveSourceLogoSvg } from "../src/shared/source-logos";
import {
  buildNextLeaderboardRows,
  buildQuotaCards,
  computeTrendSegmentHeights,
  heatIntensityLevel,
  trendMetricValue,
} from "../src/shared/usage-model";

const nowMs = Date.UTC(2026, 11, 10, 12, 0);

const sampleReport: UsageQueryResult = {
  window: "7d",
  provider: null,
  asOf: nowMs,
  totals: {
    requests: 150,
    failed: 3,
    input: 3_000_000,
    output: 500_000,
    cacheRead: 6_500_000,
    cacheWrite: 200_000,
    reasoning: 0,
    total: 10_200_000,
    cost: 30,
  },
  priorTotals: null,
  days: [],
  models: [
    {
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      requests: 100,
      failed: 1,
      input: 2_000_000,
      output: 300_000,
      cacheRead: 4_500_000,
      cacheWrite: 150_000,
      reasoning: 0,
      total: 6_950_000,
      cost: 20,
    },
    {
      provider: "openai",
      model: "gpt-5.4",
      requests: 50,
      failed: 2,
      input: 1_000_000,
      output: 200_000,
      cacheRead: 2_000_000,
      cacheWrite: 50_000,
      reasoning: 0,
      total: 3_250_000,
      cost: 10,
    },
  ],
  providers: [
    {
      provider: "anthropic",
      requests: 100,
      failed: 1,
      input: 2_000_000,
      output: 300_000,
      cacheRead: 4_500_000,
      cacheWrite: 150_000,
      reasoning: 0,
      total: 6_950_000,
      cost: 20,
    },
    {
      provider: "openai",
      requests: 50,
      failed: 2,
      input: 1_000_000,
      output: 200_000,
      cacheRead: 2_000_000,
      cacheWrite: 50_000,
      reasoning: 0,
      total: 3_250_000,
      cost: 10,
    },
  ],
  agents: [
    {
      agentId: "neon",
      requests: 90,
      failed: 1,
      input: 1_800_000,
      output: 280_000,
      cacheRead: 4_000_000,
      cacheWrite: 120_000,
      reasoning: 0,
      total: 6_200_000,
      cost: 18,
    },
    {
      agentId: null,
      requests: 60,
      failed: 2,
      input: 1_200_000,
      output: 220_000,
      cacheRead: 2_500_000,
      cacheWrite: 80_000,
      reasoning: 0,
      total: 4_000_000,
      cost: 12,
    },
  ],
  routines: [
    {
      routineId: "rt-1",
      requests: 25,
      failed: 0,
      input: 500_000,
      output: 90_000,
      cacheRead: 900_000,
      cacheWrite: 30_000,
      reasoning: 0,
      total: 1_520_000,
      cost: 4.5,
    },
  ],
};

test("Automations helpers validate feedback state, revision status, and webhook labels", () => {
  expect(WEBHOOK_SECRET_MASK.length).toBe(32);

  expect(
    webhookAuthLabel({ authMode: "header", headerName: "X-Eta-Signature" }),
  ).toContain("X-Eta-Signature");
  expect(
    webhookAuthLabel({ authMode: "hmac-sha256", headerName: null }),
  ).toContain("X-Hub-Signature-256");
  expect(
    webhookAuthLabel({ authMode: "none", headerName: null }).length,
  ).toBeGreaterThan(0);

  expect(
    canSubmitRunFeedback({
      runStatus: "sent",
      text: "Include PR links",
      revising: false,
      sending: false,
      canFeedback: true,
    }),
  ).toBe(true);
  expect(
    canSubmitRunFeedback({
      runStatus: "running",
      text: "Include PR links",
      revising: false,
      sending: false,
      canFeedback: true,
    }),
  ).toBe(false);
  expect(
    canSubmitRunFeedback({
      runStatus: "sent",
      text: "Include PR links",
      revising: true,
      sending: false,
      canFeedback: true,
    }),
  ).toBe(false);
  expect(
    canSubmitRunFeedback({
      runStatus: "sent",
      text: "   ",
      revising: false,
      sending: false,
      canFeedback: true,
    }),
  ).toBe(false);
  expect(
    canSubmitRunFeedback({
      runStatus: "sent",
      text: "ok",
      revising: false,
      sending: false,
      canFeedback: false,
    }),
  ).toBe(false);

  expect(
    feedbackRevisionMeta({ briefVersion: 3, revisionFailed: false }).tone,
  ).toBe("green");
  expect(
    feedbackRevisionMeta({ briefVersion: null, revisionFailed: true }).tone,
  ).toBe("red");
  expect(
    feedbackRevisionMeta({ briefVersion: null, revisionFailed: false }).tone,
  ).toBe("muted");
});

test("Source logos & buildQuotaCards resolve runtime and connector marks cleanly", () => {
  const mockCache: Record<string, string> = {
    [logoKey.runtime("claude")]: "<svg>claude</svg>",
    [logoKey.connector("openai")]: "<svg>openai</svg>",
    [logoKey.kind("deepseek")]: "<svg>deepseek</svg>",
  };
  const lookup = (key: string) => mockCache[key];

  expect(resolveSourceLogoSvg(lookup, "claude")).toBe("<svg>claude</svg>");
  expect(resolveSourceLogoSvg(lookup, "openai")).toBe("<svg>openai</svg>");
  expect(resolveSourceLogoSvg(lookup, "deepseek")).toBe("<svg>deepseek</svg>");
  expect(resolveSourceLogoSvg(lookup, "unknown-vendor")).toBeUndefined();

  const subs: UsageSubscription[] = [
    {
      id: "claude:1",
      runtime: "claude",
      label: "Claude Code",
      state: "available",
      plan: "max",
      machines: [{ id: "m1", name: "host" }],
      windows: [{ id: "five_hour", label: "5h", used: 42 }],
      observedAt: new Date(nowMs).toISOString(),
    },
  ];

  const quotaResult = buildQuotaCards({
    subscriptions: subs,
    quotas: [],
    accounts: undefined,
    knownProviders: ["anthropic", "openai"],
    nowMs,
  });
  expect(quotaResult.reading).toBe(false);
  expect(quotaResult.cards).toHaveLength(1);
  expect(quotaResult.cards[0]!.filterTarget).toBe("claude");
  expect(quotaResult.cards[0]!.logoTarget).toBe("claude");
});

test("buildNextLeaderboardRows supports all 4 dimensions, filtering, sorting, and trend helpers", () => {
  const providerName = (id: string) =>
    id === "anthropic" ? "Anthropic" : id === "openai" ? "OpenAI" : id;
  const agentName = (id: string) => (id === "neon" ? "Neon" : id);
  const agentModel = (id: string) =>
    id === "neon" ? "claude-sonnet-4-6" : undefined;
  const routineName = (id: string) => (id === "rt-1" ? "Nightly Audit" : id);

  const filteredProviders = buildNextLeaderboardRows({
    report: sampleReport,
    tab: "providers",
    metric: "cost",
    agentName,
    agentModel,
    routineName,
    providerName,
    providerFilter: "openai",
  });
  expect(filteredProviders).toHaveLength(1);
  expect(filteredProviders[0]!.key).toBe("openai");
  expect(filteredProviders[0]!.formatted).toBe("$10.00");

  const modelRows = buildNextLeaderboardRows({
    report: sampleReport,
    tab: "models",
    metric: "cost",
    agentName,
    agentModel,
    routineName,
    providerName,
  });
  expect(modelRows).toHaveLength(2);
  expect(modelRows[0]!.key).toBe("anthropic:claude-sonnet-4-6");
  expect(modelRows[0]!.formatted).toBe("$20.00");

  const providerRowsAsc = buildNextLeaderboardRows({
    report: sampleReport,
    tab: "providers",
    metric: "tokens",
    agentName,
    routineName,
    providerName,
    sortKey: "requests",
    sortDir: "asc",
  });
  expect(providerRowsAsc.map((r) => r.key)).toEqual(["openai", "anthropic"]);
  expect(Math.round(providerRowsAsc[1]!.sharePct)).toBe(68);

  const searchedAgents = buildNextLeaderboardRows({
    report: sampleReport,
    tab: "agents",
    metric: "requests",
    agentName,
    agentModel,
    routineName,
    providerName,
    query: "neon",
  });
  expect(searchedAgents).toHaveLength(1);
  expect(searchedAgents[0]!.sub).toBe("claude-sonnet-4-6");
  expect(searchedAgents[0]!.formatted).toBe("90");

  const routineRows = buildNextLeaderboardRows({
    report: sampleReport,
    tab: "routines",
    metric: "cost",
    agentName,
    routineName,
    providerName,
  });
  expect(routineRows).toHaveLength(1);
  expect(routineRows[0]!.label).toBe("Nightly Audit");

  expect(
    trendMetricValue({ cost: 4.5, requests: 12, total: 9000 }, "cost"),
  ).toBe(4.5);
  expect(
    trendMetricValue({ cost: 4.5, requests: 12, total: 9000 }, "requests"),
  ).toBe(12);
  expect(
    trendMetricValue({ cost: 4.5, requests: 12, total: 9000 }, "tokens"),
  ).toBe(9000);

  const heights = computeTrendSegmentHeights(
    [
      { key: "input", value: 1000, colorKey: "blue" },
      { key: "output", value: 5, colorKey: "warning" },
      { key: "zero", value: 0, colorKey: "green" },
    ],
    1005,
    1005,
    100,
  );
  expect(heights).toHaveLength(2);
  expect(heights[1]!.height).toBeGreaterThanOrEqual(1);
  expect(heights.reduce((s, h) => s + h.height, 0)).toBeLessThanOrEqual(100);

  expect(heatIntensityLevel(0, 10)).toBe(0);
  expect(heatIntensityLevel(1, 10)).toBe(1);
  expect(heatIntensityLevel(4, 10)).toBe(2);
  expect(heatIntensityLevel(6, 10)).toBe(3);
  expect(heatIntensityLevel(9, 10)).toBe(4);
});
