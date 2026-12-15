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
): UsageKpiMetrics {
  const hasPrior =
    (window === "24h" || window === "7d") && priorTotals !== null;
  const hitRate = cacheHitRate(totals);
  const successRate =
    totals.requests > 0
      ? ((totals.requests - totals.failed) / totals.requests) * 100
      : 100;
  const avgCostText =
    totals.requests > 0 ? formatUsd(totals.cost / totals.requests) : "—";

  let hitDelta: number | null = null;
  if (hasPrior) {
    const prevDenom =
      priorTotals.input + priorTotals.cacheRead + priorTotals.cacheWrite;
    if (priorTotals.total > 0 && prevDenom > 0) {
      hitDelta = hitRate - cacheHitRate(priorTotals);
    }
  }

  return {
    hasPrior,
    avgCostText,
    hitRate,
    successRate,
    costDelta: hasPrior ? percentDelta(totals.cost, priorTotals.cost) : null,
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
): UsageChartMetric {
  if (!userToggled && chosen === "cost" && totals.cost <= 0 && totals.total > 0)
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
  cost: number;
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
  } = options;

  const formatMetric = (item: UsageTotals) => {
    if (metric === "cost") return formatUsd(item.cost);
    if (metric === "requests") return formatInt(item.requests);
    return formatReportedTokens(item.total, item);
  };
  const pickValue = (item: UsageTotals) => {
    if (metric === "cost") return item.cost;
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
    cost: number;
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
        cost: item.cost,
        value: pickValue(item),
        total: item.total,
        requests: item.requests,
        formatted: formatMetric(item),
      };
    });
  } else if (tab === "providers") {
    const list =
      providerFilter === "all"
        ? report.providers
        : report.providers.filter((item) => item.provider === providerFilter);
    raw = list.map((item) => {
      const display = providerName(item.provider);
      return {
        key: item.provider,
        label: display,
        sub: display !== item.provider ? item.provider : undefined,
        input: item.input,
        output: item.output,
        cacheRead: item.cacheRead,
        cacheWrite: item.cacheWrite,
        failed: item.failed,
        cost: item.cost,
        value: pickValue(item),
        total: item.total,
        requests: item.requests,
        formatted: formatMetric(item),
      };
    });
  } else if (tab === "models") {
    raw = report.models.map((item) => ({
      key: `${item.provider}:${item.model}`,
      label: item.model,
      sub: providerName(item.provider),
      input: item.input,
      output: item.output,
      cacheRead: item.cacheRead,
      cacheWrite: item.cacheWrite,
      failed: item.failed,
      cost: item.cost,
      value: pickValue(item),
      total: item.total,
      requests: item.requests,
      formatted: formatMetric(item),
    }));
  } else {
    raw = report.routines.map((item) => ({
      key: item.routineId,
      label: routineName(item.routineId) ?? item.routineId,
      input: item.input,
      output: item.output,
      cacheRead: item.cacheRead,
      cacheWrite: item.cacheWrite,
      failed: item.failed,
      cost: item.cost,
      value: pickValue(item),
      total: item.total,
      requests: item.requests,
      formatted: formatMetric(item),
    }));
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

  const showCost = report.totals.cost > 0;
  const effectiveSortKey = sortKey === "cost" && !showCost ? "total" : sortKey;

  const sortedList = filtered.slice().sort((a, b) => {
    if (effectiveSortKey) {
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
