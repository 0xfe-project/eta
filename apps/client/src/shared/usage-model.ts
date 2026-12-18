import type {
  LlmAccounts,
  LlmQuota,
  UsageQueryResult,
  UsageSubscription,
  UsageTotals,
  UsageWindow,
} from "@eta/client-contracts";
import type { PaletteColorKey, TrendBucket } from "./usage-format";
import { LLM_PROVIDER_ID } from "@eta/client-contracts";
import { uiText } from "../i18n";
import {
  cacheHitRate,
  elapsedTickPercent,
  formatInt,
  formatReportedTokens,
  formatResetCountdown,
  formatUsd,
  isReadableQuota,
  isReadableSubscription,
  percentDelta,
  planLabel,
  quotaWindowLabel,
  subscriptionMachines,
  subscriptionTickPercent,
  subscriptionWindowLabel,
} from "./usage-format";

export type UsageChartMetric = "cost" | "tokens" | "requests";
export type UsageTrendGranularity = "daily" | "weekly" | "heatmap";
export type NextLeaderboardTab = "models" | "providers" | "agents" | "routines";
export type UsageSortKey = "total" | "requests" | "cost";

export interface ModelTokenPrice {
  /** USD per 1M input tokens */
  input: number;
  /** USD per 1M output tokens */
  output: number;
  /** USD per 1M cache read tokens */
  cacheRead: number;
  /** USD per 1M cache write tokens */
  cacheWrite: number;
}

export interface ModelPriceCatalog {
  /** Exact `${provider}/${modelId}` -> price (lowercased). */
  byProviderModel: ReadonlyMap<string, ModelTokenPrice>;
  /** Canonical/unique `modelId` fallback -> price (lowercased). */
  byModel: ReadonlyMap<string, ModelTokenPrice>;
}

export interface EstimatedUsageCosts {
  /** Per-model estimated USD cost (`null` when unknown), keyed by `${provider}:${model}`. */
  modelCosts: ReadonlyMap<string, number | null>;
  /** Per-provider estimated USD cost (`null` when all models for that provider are unknown). */
  providerCosts: ReadonlyMap<string, number | null>;
  /** Summed estimated USD cost across models with known pricing (`null` if none known). */
  totalCost: number | null;
  /** Request count across models with known pricing (denominator for avg cost/req). */
  pricedRequests: number;
  /** True when a `models.dev` catalog is loaded. */
  hasCatalog: boolean;
}

const PRIMARY_PRICE_PROVIDERS = new Set([
  "anthropic",
  "openai",
  "google",
  "deepseek",
  "moonshotai",
  "xai",
  "mistral",
  "cohere",
  "alibaba",
  "minimax",
  "zhipuai",
]);

const PROVIDER_PRICE_ALIASES: Readonly<Record<string, string>> = {
  claude: "anthropic",
  codex: "openai",
  gemini: "google",
  antigravity: "google",
  kimi: "moonshotai",
  qwen: "alibaba",
  grok: "xai",
};

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Parses the `https://models.dev/api.json` payload into an in-memory lookup catalog
 * of per-1M-token USD pricing.
 */
export function parseModelsDevPrices(payload: unknown): ModelPriceCatalog {
  const byProviderModel = new Map<string, ModelTokenPrice>();
  const byModel = new Map<string, ModelTokenPrice>();

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { byProviderModel, byModel };
  }

  for (const [rawProviderId, providerEntry] of Object.entries(
    payload as Record<string, unknown>,
  )) {
    if (
      !providerEntry ||
      typeof providerEntry !== "object" ||
      Array.isArray(providerEntry)
    ) {
      continue;
    }
    const models = (providerEntry as { models?: unknown }).models;
    if (!models || typeof models !== "object" || Array.isArray(models)) {
      continue;
    }

    const providerKey = rawProviderId.trim().toLowerCase();
    const isPrimary = PRIMARY_PRICE_PROVIDERS.has(providerKey);

    for (const [rawModelKey, modelEntry] of Object.entries(
      models as Record<string, unknown>,
    )) {
      if (
        !modelEntry ||
        typeof modelEntry !== "object" ||
        Array.isArray(modelEntry)
      ) {
        continue;
      }
      const entry = modelEntry as {
        id?: unknown;
        canonical_model_id?: unknown;
        cost?: unknown;
      };
      const cost = entry.cost;
      if (!cost || typeof cost !== "object" || Array.isArray(cost)) continue;
      const c = cost as Record<string, unknown>;
      if (!isFiniteNonNegative(c.input) || !isFiniteNonNegative(c.output)) {
        continue;
      }

      const price: ModelTokenPrice = {
        input: c.input,
        output: c.output,
        cacheRead: isFiniteNonNegative(c.cache_read) ? c.cache_read : 0,
        cacheWrite: isFiniteNonNegative(c.cache_write) ? c.cache_write : 0,
      };

      const keyLower = rawModelKey.trim().toLowerCase();
      const idLower =
        typeof entry.id === "string" && entry.id.trim()
          ? entry.id.trim().toLowerCase()
          : keyLower;

      byProviderModel.set(`${providerKey}/${idLower}`, price);
      if (keyLower && keyLower !== idLower) {
        byProviderModel.set(`${providerKey}/${keyLower}`, price);
      }
      if (isPrimary || !byModel.has(idLower)) {
        byModel.set(idLower, price);
      }

      if (
        typeof entry.canonical_model_id === "string" &&
        entry.canonical_model_id.trim()
      ) {
        const canonical = entry.canonical_model_id.trim().toLowerCase();
        if (!byProviderModel.has(`${providerKey}/${canonical}`)) {
          byProviderModel.set(`${providerKey}/${canonical}`, price);
        }
        if (isPrimary || !byModel.has(canonical)) {
          byModel.set(canonical, price);
        }
      }
    }
  }

  return { byProviderModel, byModel };
}

/**
 * Resolves token pricing for `(provider, model)` using exact provider+model match first
 * (with runtime/provider aliases and prefix stripping), then canonical/model-ID fallback.
 */
export function lookupModelPrice(
  catalog: ModelPriceCatalog | null | undefined,
  provider: string,
  model: string,
): ModelTokenPrice | null {
  if (!catalog || !model) return null;
  const rawProvider = provider.trim().toLowerCase();
  const mappedProvider = PROVIDER_PRICE_ALIASES[rawProvider] ?? rawProvider;
  const rawModel = model.trim().toLowerCase();
  if (!rawModel) return null;

  const lookupExact = (prov: string, mod: string): ModelTokenPrice | null =>
    catalog.byProviderModel.get(`${prov}/${mod}`) ?? null;

  const candidates = [rawModel];
  const strippedVariant = rawModel.replace(
    /(?:@[^/]+|:(?:thinking|high|medium|low))$/,
    "",
  );
  if (strippedVariant && strippedVariant !== rawModel) {
    candidates.push(strippedVariant);
  }

  for (const mod of candidates) {
    const direct =
      (rawProvider && lookupExact(rawProvider, mod)) ||
      (mappedProvider && lookupExact(mappedProvider, mod));
    if (direct) return direct;

    const slashIdx = mod.indexOf("/");
    if (slashIdx > 0 && slashIdx < mod.length - 1) {
      const prefix = mod.slice(0, slashIdx);
      const rest = mod.slice(slashIdx + 1);
      const mappedPrefix = PROVIDER_PRICE_ALIASES[prefix] ?? prefix;
      const lastSeg = mod.slice(mod.lastIndexOf("/") + 1);
      const prefixedMatch =
        lookupExact(prefix, rest) ||
        lookupExact(mappedPrefix, rest) ||
        (mappedProvider ? lookupExact(mappedProvider, rest) : null) ||
        (mappedProvider && lastSeg !== rest
          ? lookupExact(mappedProvider, lastSeg)
          : null);
      if (prefixedMatch) return prefixedMatch;
    }
  }

  for (const mod of candidates) {
    const byId = catalog.byModel.get(mod);
    if (byId) return byId;
    const slashIdx = mod.lastIndexOf("/");
    if (slashIdx >= 0 && slashIdx < mod.length - 1) {
      const tail = catalog.byModel.get(mod.slice(slashIdx + 1));
      if (tail) return tail;
    }
  }

  return null;
}

/** Computes USD cost from token counts and per-1M-token pricing. */
export function estimateTokenCost(
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
  },
  price: ModelTokenPrice,
): number {
  return (
    (tokens.input * price.input +
      tokens.output * price.output +
      tokens.cacheRead * price.cacheRead +
      tokens.cacheWrite * price.cacheWrite) /
    1_000_000
  );
}

/**
 * Estimates per-model, per-provider, and total costs from a `models.dev` price catalog,
 * excluding unknown-price models (`null`) from totals and per-request denominators.
 */
export function estimateUsageCosts(
  report: UsageQueryResult,
  catalog: ModelPriceCatalog | null | undefined,
): EstimatedUsageCosts {
  const modelCosts = new Map<string, number | null>();
  const providerCosts = new Map<string, number | null>();

  if (!catalog) {
    const hasReportedCost = report.totals.cost > 0;
    for (const item of report.models) {
      modelCosts.set(
        `${item.provider}:${item.model}`,
        item.cost > 0 ? item.cost : null,
      );
    }
    for (const item of report.providers) {
      providerCosts.set(item.provider, item.cost > 0 ? item.cost : null);
    }
    return {
      modelCosts,
      providerCosts,
      totalCost: hasReportedCost ? report.totals.cost : null,
      pricedRequests: hasReportedCost ? report.totals.requests : 0,
      hasCatalog: false,
    };
  }

  let totalSum = 0;
  let pricedModels = 0;
  let pricedRequests = 0;
  const providerSums = new Map<string, number>();

  for (const item of report.models) {
    const price = lookupModelPrice(catalog, item.provider, item.model);
    const cost = price ? estimateTokenCost(item, price) : null;
    modelCosts.set(`${item.provider}:${item.model}`, cost);
    if (cost !== null) {
      totalSum += cost;
      pricedModels += 1;
      pricedRequests += item.requests;
      providerSums.set(
        item.provider,
        (providerSums.get(item.provider) ?? 0) + cost,
      );
    }
  }

  for (const item of report.providers) {
    providerCosts.set(item.provider, providerSums.get(item.provider) ?? null);
  }

  return {
    modelCosts,
    providerCosts,
    totalCost: pricedModels > 0 ? totalSum : null,
    pricedRequests,
    hasCatalog: true,
  };
}

export function formatEstimatedCost(cost: number | null): string {
  return cost === null ? uiText("usageUnknownPrice") : formatUsd(cost);
}

/**
 * Distributes `models.dev` estimated provider costs across trend buckets whose
 * backend-reported cost is `0`, preserving backend values on buckets that already
 * report positive cost. Because `UsageDayBucket` does not carry per-provider token
 * counts, unpriced buckets receive each provider's remaining estimated cost weighted
 * by `bucket.total / unpricedTotalTokens`.
 */
export function applyEstimatedBucketCosts(
  buckets: readonly TrendBucket[],
  estimatedCosts: EstimatedUsageCosts | undefined,
): TrendBucket[] {
  if (
    !estimatedCosts ||
    !estimatedCosts.hasCatalog ||
    estimatedCosts.totalCost === null ||
    estimatedCosts.totalCost <= 0
  ) {
    return buckets.slice();
  }

  let unpricedTokens = 0;
  let reportedCost = 0;
  const reportedByProvider = new Map<string, number>();

  for (const bucket of buckets) {
    if (bucket.cost > 0) {
      reportedCost += bucket.cost;
      for (const [pid, amount] of Object.entries(bucket.costByProvider)) {
        if (amount > 0) {
          reportedByProvider.set(
            pid,
            (reportedByProvider.get(pid) ?? 0) + amount,
          );
        }
      }
    } else if (bucket.total > 0) {
      unpricedTokens += bucket.total;
    }
  }

  if (unpricedTokens <= 0) {
    return buckets.slice();
  }

  const remainingProviders: Array<[string, number]> = [];
  for (const [pid, estCost] of estimatedCosts.providerCosts.entries()) {
    if (estCost === null || estCost <= 0) continue;
    const remaining = estCost - (reportedByProvider.get(pid) ?? 0);
    if (remaining > 0) {
      remainingProviders.push([pid, remaining]);
    }
  }

  const remainingTotal =
    remainingProviders.length > 0
      ? 0
      : Math.max(0, estimatedCosts.totalCost - reportedCost);

  if (remainingProviders.length === 0 && remainingTotal <= 0) {
    return buckets.slice();
  }

  const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

  return buckets.map((bucket) => {
    if (bucket.cost > 0 || bucket.total <= 0) return bucket;
    const share = bucket.total / unpricedTokens;
    if (remainingProviders.length > 0) {
      const costByProvider: Record<string, number> = {
        ...bucket.costByProvider,
      };
      let costSum = 0;
      for (const [pid, remaining] of remainingProviders) {
        const allocated = round6(remaining * share);
        if (allocated > 0) {
          costByProvider[pid] = allocated;
          costSum += allocated;
        }
      }
      return {
        ...bucket,
        cost: round6(costSum),
        costByProvider,
      };
    }
    return {
      ...bucket,
      cost: round6(remainingTotal * share),
    };
  });
}

export interface QuotaRowModel {
  key: string;
  label: string;
  used: number;
  reset: string;
  tick: number | null;
}

/**
 * One readable quota card, whichever source it came from: a gateway account or a CLI's own
 * sign-in. Quotas that could not be read (signed out, expired, offline, failed) are omitted here
 * and surfaced in Settings instead.
 */
export interface QuotaCardModel {
  key: string;
  title: string;
  plan?: string | undefined;
  /** The machines it was read on, when there is more than one machine to tell apart. */
  machines?: string | undefined;
  filterTarget: string;
  logoTarget: string;
  windows: QuotaRowModel[];
}

export function buildQuotaCards(options: {
  subscriptions: readonly UsageSubscription[] | undefined;
  quotas: readonly LlmQuota[];
  accounts: LlmAccounts | undefined;
  knownProviders: readonly string[];
  nowMs: number;
}): { cards: QuotaCardModel[]; reading: boolean } {
  const { subscriptions, quotas, accounts, knownProviders, nowMs } = options;
  const readableSubs = (subscriptions ?? []).filter(isReadableSubscription);
  const manyMachines =
    new Set(readableSubs.flatMap((sub) => sub.machines.map((m) => m.id))).size >
    1;

  const subCards: QuotaCardModel[] = readableSubs.map((sub) => ({
    key: sub.id,
    title: sub.label,
    plan: planLabel(sub.plan),
    machines: manyMachines ? subscriptionMachines(sub) : undefined,
    filterTarget: sub.runtime,
    logoTarget: sub.runtime,
    windows: sub.windows.map((window) => ({
      key: window.id,
      label: subscriptionWindowLabel(window),
      used: window.used,
      reset: formatResetCountdown(window.resetsAt, nowMs),
      tick: subscriptionTickPercent(window, nowMs),
    })),
  }));

  const allConnections = accounts?.connections ?? [];
  const allConnectors = accounts?.connectors ?? [];
  const gatewayCards: QuotaCardModel[] = quotas
    .filter(isReadableQuota)
    .map((quota) => {
      const connection = allConnections.find(
        (item) => item.id === quota.connectionId,
      );
      const connector = connection
        ? allConnectors.find((item) => item.id === connection.connector)
        : undefined;
      const baseName =
        connector?.name ?? connection?.connector ?? quota.connectionId;
      const peers = connection
        ? allConnections.filter(
            (item) => item.connector === connection.connector,
          )
        : [];
      const ambiguous =
        connection &&
        peers.some(
          (item) =>
            item.id !== connection.id && item.label === connection.label,
        );
      const title =
        connection && peers.length > 1
          ? `${baseName} · ${connection.label}${ambiguous ? ` (${connection.id})` : ""}`
          : baseName;
      const connectorId = connection?.connector;
      const filterTarget =
        connectorId && knownProviders.includes(connectorId)
          ? connectorId
          : knownProviders.includes(LLM_PROVIDER_ID)
            ? LLM_PROVIDER_ID
            : (connectorId ?? quota.connectionId);
      return {
        key: `gateway:${quota.connectionId}`,
        title,
        plan: quota.plan ?? connection?.plan,
        filterTarget,
        logoTarget: connectorId ?? quota.connectionId,
        windows: quota.windows.map((window, index) => ({
          key: `${window.kind}:${index}`,
          label: quotaWindowLabel(window.kind),
          used: window.used,
          reset: formatResetCountdown(window.resetsAt, nowMs),
          tick: elapsedTickPercent(window, quota.observedAt),
        })),
      };
    });

  return {
    cards: [...subCards, ...gatewayCards],
    reading: subscriptions === undefined,
  };
}

export interface UsageKpiMetrics {
  hasPrior: boolean;
  avgCostText: string;
  hitRate: number;
  successRate: number;
  costDelta: number | null;
  inputDelta: number | null;
  outputDelta: number | null;
  totalDelta: number | null;
  hitDelta: number | null;
  reqDelta: number | null;
}

export function computeKpiMetrics(
  window: UsageWindow,
  totals: UsageTotals,
  priorTotals: UsageTotals | null,
  estimatedCosts?: EstimatedUsageCosts,
): UsageKpiMetrics {
  const hasPrior =
    (window === "24h" || window === "7d") && priorTotals !== null;
  const hitRate = cacheHitRate(totals);
  const successRate =
    totals.requests > 0
      ? ((totals.requests - totals.failed) / totals.requests) * 100
      : 100;
  const avgCostText = estimatedCosts
    ? estimatedCosts.totalCost !== null && estimatedCosts.pricedRequests > 0
      ? formatUsd(estimatedCosts.totalCost / estimatedCosts.pricedRequests)
      : "—"
    : totals.requests > 0
      ? formatUsd(totals.cost / totals.requests)
      : "—";

  let hitDelta: number | null = null;
  if (hasPrior) {
    const prevDenom =
      priorTotals.input + priorTotals.cacheRead + priorTotals.cacheWrite;
    if (priorTotals.total > 0 && prevDenom > 0) {
      hitDelta = hitRate - cacheHitRate(priorTotals);
    }
  }

  const costDelta =
    hasPrior &&
    !(estimatedCosts?.hasCatalog || estimatedCosts?.totalCost === null)
      ? percentDelta(totals.cost, priorTotals.cost)
      : null;

  return {
    hasPrior,
    avgCostText,
    hitRate,
    successRate,
    costDelta,
    inputDelta: hasPrior ? percentDelta(totals.input, priorTotals.input) : null,
    outputDelta: hasPrior
      ? percentDelta(totals.output, priorTotals.output)
      : null,
    totalDelta: hasPrior ? percentDelta(totals.total, priorTotals.total) : null,
    hitDelta,
    reqDelta: hasPrior
      ? percentDelta(totals.requests, priorTotals.requests)
      : null,
  };
}

/**
 * When no price was reported in the window (subscription-only usage), default to tokens unless
 * the user explicitly toggled to cost.
 */
export function resolveEffectiveMetric(
  chosen: UsageChartMetric,
  totals: UsageTotals,
  userToggled: boolean,
  estimatedCosts?: EstimatedUsageCosts,
): UsageChartMetric {
  const effectiveCost = estimatedCosts
    ? (estimatedCosts.totalCost ?? 0)
    : totals.cost;
  if (
    !userToggled &&
    chosen === "cost" &&
    effectiveCost <= 0 &&
    totals.total > 0
  )
    return "tokens";
  return chosen;
}

export function formatWindowLabel(window: UsageWindow): string {
  switch (window) {
    case "5h":
      return uiText("usageWindow5h");
    case "24h":
      return uiText("usageWindow24h");
    case "7d":
      return uiText("usageWindow7d");
    case "30d":
      return uiText("usageWindow30d");
  }
}

export interface NextLeaderboardRow {
  key: string;
  label: string;
  sub?: string | undefined;
  seed?: string | undefined;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  failed: number;
  cost: number | null;
  sharePct: number;
  value: number;
  total: number;
  requests: number;
  barPct: number;
  formatted: string;
}

export function buildNextLeaderboardRows(options: {
  report: UsageQueryResult;
  tab: NextLeaderboardTab;
  metric: UsageChartMetric;
  agentName: (id: string) => string | undefined;
  agentModel?: (id: string) => string | null | undefined;
  routineName: (id: string) => string | undefined;
  providerName: (id: string) => string;
  providerFilter?: string;
  query?: string;
  sortKey?: UsageSortKey;
  sortDir?: "desc" | "asc";
  maxRows?: number;
  estimatedCosts?: EstimatedUsageCosts;
}): NextLeaderboardRow[] {
  const {
    report,
    tab,
    metric,
    agentName,
    agentModel,
    routineName,
    providerName,
    providerFilter = "all",
    query = "",
    sortKey,
    sortDir = "desc",
    maxRows,
    estimatedCosts,
  } = options;

  const formatMetric = (item: UsageTotals, resolvedCost: number | null) => {
    if (metric === "cost") return formatEstimatedCost(resolvedCost);
    if (metric === "requests") return formatInt(item.requests);
    return formatReportedTokens(item.total, item);
  };
  const pickValue = (item: UsageTotals, resolvedCost: number | null) => {
    if (metric === "cost") return resolvedCost ?? 0;
    if (metric === "requests") return item.requests;
    return item.total;
  };

  interface RawRow {
    key: string;
    label: string;
    sub?: string | undefined;
    seed?: string | undefined;
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    failed: number;
    cost: number | null;
    value: number;
    total: number;
    requests: number;
    formatted: string;
  }

  let raw: RawRow[];
  if (tab === "agents") {
    raw = report.agents.map((item) => {
      const resolved = item.agentId ? agentName(item.agentId) : undefined;
      const label = item.agentId
        ? (resolved ?? item.agentId)
        : uiText("usageUnassignedSession");
      const cost = estimatedCosts?.hasCatalog
        ? item.cost > 0
          ? item.cost
          : null
        : item.cost;
      return {
        key: item.agentId ?? "__unassigned__",
        label,
        sub:
          (item.agentId ? agentModel?.(item.agentId) : undefined) ?? undefined,
        seed: item.agentId ?? "unassigned",
        input: item.input,
        output: item.output,
        cacheRead: item.cacheRead,
        cacheWrite: item.cacheWrite,
        failed: item.failed,
        cost,
        value: pickValue(item, cost),
        total: item.total,
        requests: item.requests,
        formatted: formatMetric(item, cost),
      };
    });
  } else if (tab === "providers") {
    const list =
      providerFilter === "all"
        ? report.providers
        : report.providers.filter((item) => item.provider === providerFilter);
    raw = list.map((item) => {
      const display = providerName(item.provider);
      const cost = estimatedCosts
        ? (estimatedCosts.providerCosts.get(item.provider) ?? null)
        : item.cost;
      return {
        key: item.provider,
        label: display,
        sub: display !== item.provider ? item.provider : undefined,
        input: item.input,
        output: item.output,
        cacheRead: item.cacheRead,
        cacheWrite: item.cacheWrite,
        failed: item.failed,
        cost,
        value: pickValue(item, cost),
        total: item.total,
        requests: item.requests,
        formatted: formatMetric(item, cost),
      };
    });
  } else if (tab === "models") {
    raw = report.models.map((item) => {
      const cost = estimatedCosts
        ? (estimatedCosts.modelCosts.get(`${item.provider}:${item.model}`) ??
          null)
        : item.cost;
      return {
        key: `${item.provider}:${item.model}`,
        label: item.model,
        sub: providerName(item.provider),
        input: item.input,
        output: item.output,
        cacheRead: item.cacheRead,
        cacheWrite: item.cacheWrite,
        failed: item.failed,
        cost,
        value: pickValue(item, cost),
        total: item.total,
        requests: item.requests,
        formatted: formatMetric(item, cost),
      };
    });
  } else {
    raw = report.routines.map((item) => {
      const cost = estimatedCosts?.hasCatalog
        ? item.cost > 0
          ? item.cost
          : null
        : item.cost;
      return {
        key: item.routineId,
        label: routineName(item.routineId) ?? item.routineId,
        input: item.input,
        output: item.output,
        cacheRead: item.cacheRead,
        cacheWrite: item.cacheWrite,
        failed: item.failed,
        cost,
        value: pickValue(item, cost),
        total: item.total,
        requests: item.requests,
        formatted: formatMetric(item, cost),
      };
    });
  }

  const shareDenom = raw.reduce((acc, item) => acc + item.total, 0);
  const q = query.trim().toLowerCase();
  const filtered = q
    ? raw.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          Boolean(item.sub && item.sub.toLowerCase().includes(q)),
      )
    : raw;

  const showCost = estimatedCosts
    ? estimatedCosts.hasCatalog || (estimatedCosts.totalCost ?? 0) > 0
    : report.totals.cost > 0;
  const effectiveSortKey = sortKey === "cost" && !showCost ? "total" : sortKey;

  const sortedList = filtered.slice().sort((a, b) => {
    if (effectiveSortKey === "cost") {
      if (a.cost !== null || b.cost !== null) {
        if (a.cost === null) return 1;
        if (b.cost === null) return -1;
        const diff = sortDir === "desc" ? b.cost - a.cost : a.cost - b.cost;
        if (diff !== 0) return diff;
      }
    } else if (effectiveSortKey) {
      const diff =
        sortDir === "desc"
          ? b[effectiveSortKey] - a[effectiveSortKey]
          : a[effectiveSortKey] - b[effectiveSortKey];
      if (diff !== 0) return diff;
    } else {
      if (b.value !== a.value) return b.value - a.value;
    }
    return b.total - a.total || b.requests - a.requests;
  });

  const sliced =
    maxRows !== undefined ? sortedList.slice(0, maxRows) : sortedList;

  const maxPrimary = sliced.reduce((acc, r) => Math.max(acc, r.value), 0);
  const maxTokens = sliced.reduce((acc, r) => Math.max(acc, r.total), 0);
  const useTokenBar = maxPrimary <= 0 && maxTokens > 0;

  return sliced.map((row) => ({
    ...row,
    sharePct:
      shareDenom > 0 ? Math.min(100, (row.total / shareDenom) * 100) : 0,
    barPct: useTokenBar
      ? (row.total / maxTokens) * 100
      : maxPrimary > 0
        ? (row.value / maxPrimary) * 100
        : 0,
  }));
}

export interface TrendStackSegment {
  key: string;
  value: number;
  colorKey: PaletteColorKey;
}

export interface TrendSegmentHeight extends TrendStackSegment {
  height: number;
}

/** Pick the primary numeric metric for a trend bucket or heatmap cell. */
export function trendMetricValue(
  bucket: Pick<TrendBucket, "cost" | "requests" | "total">,
  metric: UsageChartMetric,
): number {
  if (metric === "cost") return bucket.cost;
  if (metric === "requests") return bucket.requests;
  return bucket.total;
}

/**
 * Compute pixel heights for stacked segments inside a trend column while keeping positive
 * segments at least 1px tall and capping the stacked column to `plotHeight`.
 */
export function computeTrendSegmentHeights(
  segments: readonly TrendStackSegment[],
  totalValue: number,
  maxVal: number,
  plotHeight: number,
): TrendSegmentHeight[] {
  const positive = segments.filter((seg) => seg.value > 0);
  if (!positive.length || totalValue <= 0 || maxVal <= 0) return [];
  const targetTotal = Math.min(
    plotHeight,
    Math.max(positive.length, Math.round((totalValue / maxVal) * plotHeight)),
  );
  const raw = positive.map((seg) => ({
    ...seg,
    height: Math.max(1, Math.round((seg.value / totalValue) * targetTotal)),
  }));
  let sum = raw.reduce((acc, item) => acc + item.height, 0);
  while (sum > plotHeight) {
    let widestIndex = -1;
    let widestHeight = 1;
    for (let i = 0; i < raw.length; i++) {
      if (raw[i]!.height > widestHeight) {
        widestHeight = raw[i]!.height;
        widestIndex = i;
      }
    }
    if (widestIndex === -1) break;
    raw[widestIndex]!.height -= 1;
    sum -= 1;
  }
  return raw;
}

/** Map an activity value to a 5-step heatmap intensity bucket (0–4). */
export function heatIntensityLevel(
  value: number,
  maxVal: number,
): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || maxVal <= 0) return 0;
  const ratio = value / maxVal;
  if (ratio < 0.25) return 1;
  if (ratio < 0.5) return 2;
  if (ratio < 0.78) return 3;
  return 4;
}
