import type {
  LlmAccounts,
  LlmQuota,
  UsageQueryResult,
  UsageSubscription,
  UsageTotals,
  UsageWindow,
} from "@eta/client-contracts";
import { LLM_PROVIDER_ID } from "@eta/client-contracts";
import { uiText } from "../i18n";
import {
  cacheHitRate,
  elapsedTickPercent,
  formatResetCountdown,
  formatTokens,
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

export type UsageChartMetric = "cost" | "tokens";
export type NextLeaderboardTab = "agents" | "models" | "routines";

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
  routineName: (id: string) => string | undefined;
  providerName: (id: string) => string;
  maxRows?: number;
}): NextLeaderboardRow[] {
  const {
    report,
    tab,
    metric,
    agentName,
    routineName,
    providerName,
    maxRows = 8,
  } = options;

  const formatMetric = (cost: number, total: number) =>
    metric === "cost" ? formatUsd(cost) : formatTokens(total);
  const pickValue = (cost: number, total: number) =>
    metric === "cost" ? cost : total;

  interface RawRow {
    key: string;
    label: string;
    sub?: string | undefined;
    seed?: string | undefined;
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
        seed: resolved ?? item.agentId ?? "unassigned",
        value: pickValue(item.cost, item.total),
        total: item.total,
        requests: item.requests,
        formatted: formatMetric(item.cost, item.total),
      };
    });
  } else if (tab === "models") {
    raw = report.models.map((item) => ({
      key: `${item.provider}:${item.model}`,
      label: item.model,
      sub: providerName(item.provider),
      value: pickValue(item.cost, item.total),
      total: item.total,
      requests: item.requests,
      formatted: formatMetric(item.cost, item.total),
    }));
  } else {
    raw = report.routines.map((item) => ({
      key: item.routineId,
      label: routineName(item.routineId) ?? item.routineId,
      value: pickValue(item.cost, item.total),
      total: item.total,
      requests: item.requests,
      formatted: formatMetric(item.cost, item.total),
    }));
  }

  const sorted = raw
    .slice()
    .sort(
      (a, b) =>
        b.value - a.value || b.total - a.total || b.requests - a.requests,
    )
    .slice(0, maxRows);

  const maxPrimary = sorted.reduce((acc, r) => Math.max(acc, r.value), 0);
  const maxTokens = sorted.reduce((acc, r) => Math.max(acc, r.total), 0);
  const useTokenBar = maxPrimary <= 0 && maxTokens > 0;

  return sorted.map((row) => ({
    ...row,
    barPct: useTokenBar
      ? (row.total / maxTokens) * 100
      : maxPrimary > 0
        ? (row.value / maxPrimary) * 100
        : 0,
  }));
}
