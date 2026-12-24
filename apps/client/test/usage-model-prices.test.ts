import type { UsageQueryResult } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { QueryClient } from "tanstack-query-nsh";
import {
  MODEL_PRICES_STALE_TIME_MS,
  MODELS_DEV_API_URL,
  usageApi,
} from "../src/api/domains/usage";
import { queryKeys } from "../src/api/keys";
import { createLanguagePreference } from "../src/i18n";
import {
  applyEstimatedBucketCosts,
  buildNextLeaderboardRows,
  computeKpiMetrics,
  estimateTokenCost,
  estimateUsageCosts,
  formatEstimatedCost,
  lookupModelPrice,
  parseModelsDevPrices,
} from "../src/shared/usage-model";

const SAMPLE_MODELS_DEV = {
  anthropic: {
    id: "anthropic",
    models: {
      "claude-sonnet-4-6": {
        id: "claude-sonnet-4-6",
        canonical_model_id: "claude-sonnet-4-6",
        cost: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
      },
      "no-cost-model": {
        id: "no-cost-model",
      },
    },
  },
  openai: {
    id: "openai",
    models: {
      "gpt-5.4": {
        id: "gpt-5.4",
        cost: { input: 2.5, output: 10 },
      },
    },
  },
  openrouter: {
    id: "openrouter",
    models: {
      "anthropic/claude-sonnet-4-6": {
        id: "anthropic/claude-sonnet-4-6",
        canonical_model_id: "claude-sonnet-4-6",
        cost: { input: 99, output: 99, cache_read: 99, cache_write: 99 },
      },
    },
  },
};

test("parseModelsDevPrices parses valid entries, defaults cache costs to 0, and ignores invalid ones", () => {
  const catalog = parseModelsDevPrices(SAMPLE_MODELS_DEV);
  expect(catalog.byProviderModel.get("anthropic/claude-sonnet-4-6")).toEqual({
    input: 3,
    output: 15,
    cacheRead: 0.3,
    cacheWrite: 3.75,
  });
  expect(catalog.byProviderModel.get("openai/gpt-5.4")).toEqual({
    input: 2.5,
    output: 10,
    cacheRead: 0,
    cacheWrite: 0,
  });
  expect(catalog.byProviderModel.has("anthropic/no-cost-model")).toBe(false);
  // Primary provider pricing is not overwritten by reseller in byModel fallback
  expect(catalog.byModel.get("claude-sonnet-4-6")?.input).toBe(3);

  const empty = parseModelsDevPrices(null);
  expect(empty.byProviderModel.size).toBe(0);
  expect(empty.byModel.size).toBe(0);
});

test("lookupModelPrice resolves exact provider+model, runtime aliases, prefixes, and canonical fallback", () => {
  const catalog = parseModelsDevPrices(SAMPLE_MODELS_DEV);

  // Exact match
  expect(
    lookupModelPrice(catalog, "anthropic", "claude-sonnet-4-6")?.input,
  ).toBe(3);
  // Runtime alias (claude -> anthropic, codex -> openai)
  expect(lookupModelPrice(catalog, "claude", "claude-sonnet-4-6")?.input).toBe(
    3,
  );
  expect(lookupModelPrice(catalog, "codex", "gpt-5.4")?.input).toBe(2.5);
  // Prefix stripping
  expect(
    lookupModelPrice(catalog, "llm", "anthropic/claude-sonnet-4-6")?.input,
  ).toBe(3);
  expect(
    lookupModelPrice(catalog, "claude", "claude-sonnet-4-6:thinking")?.input,
  ).toBe(3);
  // Canonical model-ID fallback for unknown gateway provider
  expect(lookupModelPrice(catalog, "llm", "gpt-5.4")?.input).toBe(2.5);
  // Unknown model returns null
  expect(lookupModelPrice(catalog, "custom", "unlisted-model-v1")).toBeNull();
});

test("estimateUsageCosts excludes unknown-price models from totals and renders Unknown/未知", () => {
  const catalog = parseModelsDevPrices(SAMPLE_MODELS_DEV);
  const report: UsageQueryResult = {
    window: "7d",
    provider: null,
    asOf: Date.now(),
    totals: {
      requests: 30,
      failed: 0,
      input: 1_500_000,
      output: 300_000,
      cacheRead: 1_000_000,
      cacheWrite: 0,
      reasoning: 0,
      total: 2_800_000,
      cost: 0,
    },
    priorTotals: null,
    days: [],
    models: [
      {
        provider: "claude",
        model: "claude-sonnet-4-6",
        requests: 10,
        failed: 0,
        input: 1_000_000, // $3.00
        output: 200_000, // $3.00
        cacheRead: 1_000_000, // $0.30
        cacheWrite: 0,
        reasoning: 0,
        total: 2_200_000,
        cost: 0,
      },
      {
        provider: "custom",
        model: "mystery-model",
        requests: 20,
        failed: 0,
        input: 500_000,
        output: 100_000,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: 0,
        total: 600_000,
        cost: 0,
      },
    ],
    providers: [
      {
        provider: "claude",
        requests: 10,
        failed: 0,
        input: 1_000_000,
        output: 200_000,
        cacheRead: 1_000_000,
        cacheWrite: 0,
        reasoning: 0,
        total: 2_200_000,
        cost: 0,
      },
      {
        provider: "custom",
        requests: 20,
        failed: 0,
        input: 500_000,
        output: 100_000,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: 0,
        total: 600_000,
        cost: 0,
      },
    ],
    agents: [],
    routines: [],
  };

  const estimated = estimateUsageCosts(report, catalog);
  expect(estimated.hasCatalog).toBe(true);
  expect(
    Math.abs((estimated.modelCosts.get("claude:claude-sonnet-4-6") ?? 0) - 6.3),
  ).toBeLessThan(1e-6);
  expect(estimated.modelCosts.get("custom:mystery-model")).toBeNull();
  // Excluded from totalCost and pricedRequests denominator
  expect(Math.abs((estimated.totalCost ?? 0) - 6.3)).toBeLessThan(1e-6);
  expect(estimated.pricedRequests).toBe(10);
  expect(
    Math.abs((estimated.providerCosts.get("claude") ?? 0) - 6.3),
  ).toBeLessThan(1e-6);
  expect(estimated.providerCosts.get("custom")).toBeNull();

  const kpi = computeKpiMetrics("7d", report.totals, null, estimated);
  expect(kpi.avgCostText).toBe("$0.630");

  const lang = createLanguagePreference();
  lang.set("en");
  const rowsEn = buildNextLeaderboardRows({
    report,
    estimatedCosts: estimated,
    tab: "models",
    metric: "cost",
    agentName: () => undefined,
    routineName: () => undefined,
    providerName: (id) => id,
  });
  expect(rowsEn.find((r) => r.label === "claude-sonnet-4-6")?.formatted).toBe(
    "$6.30",
  );
  expect(rowsEn.find((r) => r.label === "mystery-model")?.formatted).toBe(
    "Unknown",
  );
  expect(rowsEn.find((r) => r.label === "mystery-model")?.cost).toBeNull();

  lang.set("zh");
  expect(formatEstimatedCost(null)).toBe("未知");
  lang.set("en");

  // All-unknown window returns totalCost: null -> Unknown/未知 instead of $0.00
  const allUnknown = estimateUsageCosts(
    {
      ...report,
      models: [report.models[1]!],
      providers: [report.providers[1]!],
    },
    catalog,
  );
  expect(allUnknown.totalCost).toBeNull();
  expect(formatEstimatedCost(allUnknown.totalCost)).toBe("Unknown");
  expect(
    Math.abs(
      estimateTokenCost(report.models[0]!, {
        input: 3,
        output: 15,
        cacheRead: 0.3,
        cacheWrite: 3.75,
      }) - 6.3,
    ),
  ).toBeLessThan(1e-6);
});

test("usageApi.queries.modelPrices configures 24h in-memory cache without localStorage and handles failures", async () => {
  expect(MODEL_PRICES_STALE_TIME_MS).toBe(24 * 60 * 60 * 1000);
  expect(queryKeys.usage.modelPrices()).toEqual(["usage", "modelPrices"]);

  let fetchCalls = 0;
  const mockFetch = (async (input: string | URL | Request) => {
    fetchCalls += 1;
    expect(String(input)).toBe(MODELS_DEV_API_URL);
    return new Response(JSON.stringify(SAMPLE_MODELS_DEV), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  const opts = usageApi.queries.modelPrices(mockFetch);
  expect(opts.staleTime).toBe(24 * 60 * 60 * 1000);
  expect(opts.gcTime).toBe(24 * 60 * 60 * 1000);
  expect(opts.meta).toEqual({ errorPolicy: "silent" });

  const client = new QueryClient();
  const first = await client.fetchQuery(opts);
  const second = await client.fetchQuery(opts);
  expect(fetchCalls).toBe(1);
  expect(first.byProviderModel.get("anthropic/claude-sonnet-4-6")?.input).toBe(
    3,
  );
  expect(second).toBe(first);
  client.clear();

  const failingFetch = (async () =>
    new Response("unavailable", { status: 503 })) as typeof fetch;
  await expect(
    client.fetchQuery(usageApi.queries.modelPrices(failingFetch)),
  ).rejects.toThrow("models.dev responded with 503");
});

test("usageApi.queries.modelPrices reads from Host usage.modelPrices when supported and falls back when empty", async () => {
  const client = new QueryClient();
  let fetchCalls = 0;
  const fallbackFetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify(SAMPLE_MODELS_DEV), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  const hostTransport = {
    host: { can: (op: string) => op === "usage.modelPrices" },
    trpc: {
      usage: {
        modelPrices: {
          query: async () => ({
            hasCatalog: true,
            byProviderModel: {
              "anthropic/claude-sonnet-4-6": {
                input: 4,
                output: 20,
                cacheRead: 0.4,
                cacheWrite: 5,
              },
            },
            byModel: {
              "claude-sonnet-4-6": {
                input: 4,
                output: 20,
                cacheRead: 0.4,
                cacheWrite: 5,
              },
            },
          }),
        },
      },
    },
  } as unknown as Parameters<typeof usageApi.queries.modelPrices>[0];

  const fromHost = await client.fetchQuery(
    usageApi.queries.modelPrices(hostTransport, fallbackFetch),
  );
  expect(fetchCalls).toBe(0);
  expect(
    fromHost.byProviderModel.get("anthropic/claude-sonnet-4-6")?.input,
  ).toBe(4);
  client.clear();

  const emptyHostTransport = {
    host: { can: (op: string) => op === "usage.modelPrices" },
    trpc: {
      usage: {
        modelPrices: {
          query: async () => ({
            hasCatalog: false,
            byProviderModel: {},
            byModel: {},
          }),
        },
      },
    },
  } as unknown as Parameters<typeof usageApi.queries.modelPrices>[0];

  const fallback = await client.fetchQuery(
    usageApi.queries.modelPrices(emptyHostTransport, fallbackFetch),
  );
  expect(fetchCalls).toBe(1);
  expect(
    fallback.byProviderModel.get("anthropic/claude-sonnet-4-6")?.input,
  ).toBe(3);
});

test("applyEstimatedBucketCosts distributes models.dev provider costs across unpriced trend buckets", () => {
  const catalog = parseModelsDevPrices(SAMPLE_MODELS_DEV);
  const report: UsageQueryResult = {
    window: "7d",
    provider: null,
    asOf: Date.now(),
    totals: {
      requests: 15,
      failed: 0,
      input: 1_000_000,
      output: 200_000,
      cacheRead: 1_000_000,
      cacheWrite: 0,
      reasoning: 0,
      total: 2_200_000,
      cost: 0,
    },
    priorTotals: null,
    days: [],
    models: [
      {
        provider: "claude",
        model: "claude-sonnet-4-6",
        requests: 10,
        failed: 0,
        input: 1_000_000, // $3.00
        output: 200_000, // $3.00
        cacheRead: 1_000_000, // $0.30
        cacheWrite: 0,
        reasoning: 0,
        total: 2_200_000,
        cost: 0,
      },
    ],
    providers: [
      {
        provider: "claude",
        requests: 10,
        failed: 0,
        input: 1_000_000,
        output: 200_000,
        cacheRead: 1_000_000,
        cacheWrite: 0,
        reasoning: 0,
        total: 2_200_000,
        cost: 0,
      },
    ],
    agents: [],
    routines: [],
  };

  const estimated = estimateUsageCosts(report, catalog);
  const buckets = [
    {
      label: "12-16",
      fullTitle: "2026-12-16",
      input: 250_000,
      output: 50_000,
      cacheRead: 250_000,
      cacheWrite: 0,
      total: 550_000, // 25%
      requests: 2,
      failed: 0,
      succeeded: 2,
      cost: 0,
      costByProvider: {},
    },
    {
      label: "12-17",
      fullTitle: "2026-12-17",
      input: 750_000,
      output: 150_000,
      cacheRead: 750_000,
      cacheWrite: 0,
      total: 1_650_000, // 75%
      requests: 8,
      failed: 0,
      succeeded: 8,
      cost: 0,
      costByProvider: {},
    },
    {
      label: "12-18",
      fullTitle: "2026-12-18",
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
      requests: 0,
      failed: 0,
      succeeded: 0,
      cost: 0,
      costByProvider: {},
    },
  ];

  const enriched = applyEstimatedBucketCosts(buckets, estimated);
  expect(Math.abs(enriched[0]!.cost - 1.575)).toBeLessThan(1e-5);
  expect(
    Math.abs((enriched[0]!.costByProvider.claude ?? 0) - 1.575),
  ).toBeLessThan(1e-5);
  expect(Math.abs(enriched[1]!.cost - 4.725)).toBeLessThan(1e-5);
  expect(
    Math.abs((enriched[1]!.costByProvider.claude ?? 0) - 4.725),
  ).toBeLessThan(1e-5);
  // Empty day remains 0
  expect(enriched[2]!.cost).toBe(0);
  expect(enriched[2]!.costByProvider).toEqual({});

  // Total across buckets matches KPI totalCost
  const sumCost = enriched.reduce((acc, b) => acc + b.cost, 0);
  expect(Math.abs(sumCost - (estimated.totalCost ?? 0))).toBeLessThan(1e-5);

  // Preserves backend-reported bucket cost when already > 0
  const mixed = [
    { ...buckets[0]!, cost: 2.0, costByProvider: { claude: 2.0 } },
    buckets[1]!,
  ];
  const mixedEnriched = applyEstimatedBucketCosts(mixed, estimated);
  expect(mixedEnriched[0]!.cost).toBe(2.0);
  expect(mixedEnriched[0]!.costByProvider.claude).toBe(2.0);
  expect(Math.abs(mixedEnriched[1]!.cost - 4.3)).toBeLessThan(1e-5);
  expect(
    Math.abs((mixedEnriched[1]!.costByProvider.claude ?? 0) - 4.3),
  ).toBeLessThan(1e-5);

  // Without catalog / null totalCost, buckets are left untouched
  const noCatalog = estimateUsageCosts(report, null);
  expect(applyEstimatedBucketCosts(buckets, noCatalog)).toEqual(buckets);
  expect(applyEstimatedBucketCosts(buckets, undefined)).toEqual(buckets);

  // Fallback when providerCosts has no positive entries but totalCost > 0
  const noProviderMap = {
    modelCosts: new Map(),
    providerCosts: new Map(),
    totalCost: 4.0,
    pricedRequests: 10,
    hasCatalog: true,
  };
  const fallbackEnriched = applyEstimatedBucketCosts(buckets, noProviderMap);
  expect(Math.abs(fallbackEnriched[0]!.cost - 1.0)).toBeLessThan(1e-5);
  expect(Math.abs(fallbackEnriched[1]!.cost - 3.0)).toBeLessThan(1e-5);
  expect(fallbackEnriched[2]!.cost).toBe(0);
});
