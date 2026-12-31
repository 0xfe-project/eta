import type {
  LlmConnector,
  LlmQuota,
  LlmQuotaWindow,
  ProviderSummary,
  TaskTokenTotals,
  UsageAgentSummary,
  UsageDayBucket,
  UsageProviderSummary,
  UsageQueryResult,
  UsageRoutineSummary,
  UsageSections,
  UsageSubscription,
  UsageSubscriptionWindow,
  UsageTotals,
  UsageWindow,
} from "@eta/client-contracts";
import {
  LLM_PROVIDER_ID,
  modelSource,
  providerLabel,
} from "@eta/client-contracts";
import { formatLocale, uiText } from "../i18n";

const DAY_MS = 24 * 3_600_000;
const HOUR_MS = 3_600_000;

/**
 * The values beside a chart's four grid lines, the top one first, over a highest bar of `highest`.
 * `whole`: the metric counts (tokens, requests), so no two lines round to the same number.
 */
export function axisTicks(highest: number, whole: boolean): readonly number[] {
  const room = Math.max(1, highest) * 1.12;
  const top = whole ? Math.ceil(room / 3) * 3 : room;
  return [top, (top * 2) / 3, top / 3, 0];
}

export type QuotaTone = "ok" | "default" | "warning" | "red";

export type PaletteColorKey =
  | "blue"
  | "green"
  | "ink"
  | "warning"
  | "muted"
  | "red";

const PROVIDER_TONES: readonly PaletteColorKey[] = [
  "blue",
  "green",
  "ink",
  "warning",
  "muted",
  "red",
];

const RUNTIME_LABELS: Readonly<Record<string, string>> = {
  claude: "Claude",
  codex: "Codex",
  opencode: "OpenCode",
  pi: "Pi",
  antigravity: "Antigravity",
  grok: "Grok Build",
  qwen: "Qwen Code",
  qoder: "Qoder",
  codebuddy: "CodeBuddy Code",
  devin: "Devin",
  dsh: "DeepSeek Harness",
  factory: "Factory Droid",
  kimi: "Kimi Code",
  muse: "Muse Code",
  bottega: "Bottega",
  "minimax-code": "MiniMax Code",
  bub: "Bub",
  cybion: "Cybion",
  dim: "Dim",
  fx: "fx",
  morph: "Mister Morph",
  oi: "oi",
  omp: "Oh My Pi",
  vibe: "Mistral Vibe",
  gemini: "Gemini",
};

export const EMPTY_USAGE_TOTALS: UsageTotals = {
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

export function formatTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

export interface TokenUsageAggregate {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  requests?: number;
  runs?: number;
}

/**
 * True when token counts are measured or the aggregate is an empty zero-activity window.
 * Aggregates with runs/requests > 0 and all-zero token counters are treated as unreported.
 */
export function hasReportedTokens(
  totals: TokenUsageAggregate | null | undefined,
): boolean {
  if (!totals) return false;
  if (
    totals.input > 0 ||
    totals.output > 0 ||
    totals.cacheRead > 0 ||
    totals.cacheWrite > 0 ||
    totals.total > 0
  ) {
    return true;
  }
  return (totals.requests ?? 0) <= 0 && (totals.runs ?? 0) <= 0;
}

export function formatReportedTokens(
  n: number,
  totals: TokenUsageAggregate | null | undefined,
  format: (value: number) => string = formatTokens,
): string {
  return hasReportedTokens(totals) ? format(n) : "—";
}

export function reportedTaskTokens(
  tokens: TaskTokenTotals | null | undefined,
  runs = 1,
): TaskTokenTotals | null {
  if (!tokens) return null;
  return hasReportedTokens({ ...tokens, runs }) ? tokens : null;
}

export function formatUsd(n: number): string {
  if (n === 0) return "$0.00";
  if (n >= 100) return `$${n.toFixed(1)}`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(3)}`;
}

export function formatInt(n: number): string {
  return Math.round(n).toLocaleString(formatLocale());
}

export function formatPct(n: number): string {
  return `${n.toFixed(1)}%`;
}

export function pctWidth(percent: number): `${number}%` {
  const clamped = Math.min(100, Math.max(0, percent));
  return `${Number(clamped.toFixed(2))}%`;
}

export function percentDelta(current: number, prior: number): number | null {
  return prior > 0 ? ((current - prior) / prior) * 100 : null;
}

export function cacheHitRate(totals: UsageTotals): number {
  const denom = totals.input + totals.cacheRead + totals.cacheWrite;
  return denom > 0 ? (totals.cacheRead / denom) * 100 : 0;
}

export function formatResetCountdown(
  resetsAt: string | undefined,
  nowMs: number,
): string {
  if (!resetsAt) return "";
  const resetsMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetsMs) || resetsMs <= nowMs) return "";
  const diffMinutes = Math.floor((resetsMs - nowMs) / 60_000);
  if (diffMinutes < 1) return "<1m";
  const days = Math.floor(diffMinutes / 1440);
  const hours = Math.floor((diffMinutes % 1440) / 60);
  const mins = diffMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}

export function elapsedTickPercent(
  window: LlmQuotaWindow,
  observedAt: string | undefined,
): number | null {
  if (
    !window.durationSeconds ||
    window.durationSeconds <= 0 ||
    !window.resetsAt ||
    !observedAt
  ) {
    return null;
  }
  const resetsMs = Date.parse(window.resetsAt);
  const observedMs = Date.parse(observedAt);
  if (!Number.isFinite(resetsMs) || !Number.isFinite(observedMs)) return null;
  const pct =
    (1 - (resetsMs - observedMs) / (window.durationSeconds * 1000)) * 100;
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
  return Math.min(100, Math.max(0, pct));
}

export function quotaTone(used: number): QuotaTone {
  if (used >= 90) return "red";
  if (used >= 65) return "warning";
  if (used < 30) return "ok";
  return "default";
}

export function quotaWindowLabel(kind: LlmQuotaWindow["kind"]): string {
  if (kind === "5h") return uiText("usageQuotaWindow5h");
  if (kind === "monthly") return uiText("usageQuotaWindowMonthly");
  return uiText("usageQuotaWindowWeekly");
}

/** A window's length the way the cards say it: `5h`, `7d`, `30d`; undefined when not round. */
function durationLabel(ms: number | undefined): string | undefined {
  if (ms === undefined || ms <= 0) return undefined;
  if (ms % DAY_MS === 0) return `${ms / DAY_MS}d`;
  if (ms % HOUR_MS === 0) return `${ms / HOUR_MS}h`;
  return undefined;
}

/**
 * A CLI's window as a card row's label: its length, after the model it limits when it limits one
 * (`5h`, `7d`, `Opus 7d`); the runtime's own words when it names no length.
 */
export function subscriptionWindowLabel(
  window: UsageSubscriptionWindow,
): string {
  if (window.id === "extra_usage") return uiText("usageSubWindowExtra");
  if (window.id === "seven_day_oauth_apps")
    return uiText("usageSubWindowOAuthApps");
  const length = durationLabel(window.durationMs);
  if (length === undefined) return window.label;
  return window.scope !== undefined && window.scope.kind !== "account"
    ? `${window.scope.name} ${length}`
    : length;
}

/** Where now is inside the window, as a percent of its length; null when it cannot be placed. */
export function subscriptionTickPercent(
  window: UsageSubscriptionWindow,
  nowMs: number,
): number | null {
  if (!window.durationMs || !window.resetsAt) return null;
  const resetsMs = Date.parse(window.resetsAt);
  if (!Number.isFinite(resetsMs)) return null;
  const pct = (1 - (resetsMs - nowMs) / window.durationMs) * 100;
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
  return pct;
}

/** The machines a subscription was read on, as one line: `this host、box-a`. */
export function subscriptionMachines(sub: UsageSubscription): string {
  return sub.machines.map((m) => m.name).join(uiText("usageListSeparator"));
}

/** A CLI's subscription the page shows: one that was read and has windows to draw. */
export const isReadableSubscription = (sub: UsageSubscription): boolean =>
  sub.state === "available" && sub.windows.length > 0;

/** A gateway account's quota the page shows: one that was read and has windows to draw. */
export const isReadableQuota = (quota: LlmQuota): boolean =>
  quota.error === undefined && quota.windows.length > 0;

/** A runtime's plan code as a name: `max` -> `Max`; a name it already gave stays as it is. */
export function planLabel(plan: string | undefined): string | undefined {
  if (plan === undefined || plan === "") return undefined;
  return plan === plan.toLowerCase()
    ? plan.charAt(0).toUpperCase() + plan.slice(1)
    : plan;
}

export function chunkRows<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    rows.push(items.slice(i, i + size));
  }
  return rows;
}

export interface CalendarDay extends UsageDayBucket {
  label: string;
  succeeded: number;
}

export interface TrendBucket {
  label: string;
  fullTitle: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  requests: number;
  failed: number;
  succeeded: number;
  cost: number;
  costByProvider: Record<string, number>;
}

export function buildCalendarDays(
  days: readonly UsageDayBucket[],
  asOfMs: number,
  count: number,
): CalendarDay[] {
  const byDay = new Map<string, UsageDayBucket>();
  for (const row of days) byDay.set(row.day, row);
  const end = new Date(asOfMs);
  const endUtcMidnight = Date.UTC(
    end.getUTCFullYear(),
    end.getUTCMonth(),
    end.getUTCDate(),
  );
  const result: CalendarDay[] = [];
  for (let offset = count - 1; offset >= 0; offset--) {
    const iso = new Date(endUtcMidnight - offset * DAY_MS)
      .toISOString()
      .slice(0, 10);
    const existing = byDay.get(iso);
    const requests = existing?.requests ?? 0;
    const failed = existing?.failed ?? 0;
    result.push({
      day: iso,
      label: iso.slice(5),
      requests,
      failed,
      succeeded: Math.max(0, requests - failed),
      input: existing?.input ?? 0,
      output: existing?.output ?? 0,
      cacheRead: existing?.cacheRead ?? 0,
      cacheWrite: existing?.cacheWrite ?? 0,
      reasoning: existing?.reasoning ?? 0,
      total: existing?.total ?? 0,
      cost: existing?.cost ?? 0,
      costByProvider: existing?.costByProvider ?? {},
    });
  }
  return result;
}

function mergeTrendSlice(
  label: string,
  fullTitle: string,
  slice: readonly CalendarDay[],
): TrendBucket {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let total = 0;
  let requests = 0;
  let failed = 0;
  let cost = 0;
  const costByProvider: Record<string, number> = {};
  for (const row of slice) {
    input += row.input;
    output += row.output;
    cacheRead += row.cacheRead;
    cacheWrite += row.cacheWrite;
    total += row.total;
    requests += row.requests;
    failed += row.failed;
    cost += row.cost;
    for (const [pid, amount] of Object.entries(row.costByProvider)) {
      costByProvider[pid] = (costByProvider[pid] ?? 0) + amount;
    }
  }
  return {
    label,
    fullTitle,
    input,
    output,
    cacheRead,
    cacheWrite,
    total,
    requests,
    failed,
    succeeded: Math.max(0, requests - failed),
    cost: Math.round(cost * 1e6) / 1e6,
    costByProvider,
  };
}

export function buildTrendBuckets(
  days: readonly CalendarDay[],
  granularity: "daily" | "weekly",
): TrendBucket[] {
  if (granularity === "weekly" && days.length >= 14) {
    const weeks: TrendBucket[] = [];
    for (let i = 0; i < days.length; i += 7) {
      const chunk = days.slice(i, i + 7);
      if (!chunk.length) continue;
      const first = chunk[0]!;
      const last = chunk[chunk.length - 1]!;
      const label =
        chunk.length > 1 ? `${first.label}..${last.label}` : first.label;
      weeks.push(mergeTrendSlice(label, label, chunk));
    }
    return weeks;
  }
  return days.map((day) => mergeTrendSlice(day.label, day.day, [day]));
}

export function resolveProviderLabel(
  providerId: string,
  configuredProviders: readonly ProviderSummary[],
  connectors: readonly LlmConnector[],
): string {
  const configured = configuredProviders.find((item) => item.id === providerId);
  if (configured) return providerLabel(configured);
  const connector = connectors.find((item) => item.id === providerId);
  if (connector) return connector.name;
  const known = modelSource(providerId)?.name;
  if (known) return known;
  if (providerId === LLM_PROVIDER_ID) return uiText("usageLlmGateway");
  return RUNTIME_LABELS[providerId] ?? providerId;
}

export function providerToneKey(
  _providerId: string,
  index: number,
): PaletteColorKey {
  return PROVIDER_TONES[index % PROVIDER_TONES.length]!;
}

function addTotals(a: UsageTotals, b: UsageTotals): UsageTotals {
  return {
    requests: a.requests + b.requests,
    failed: a.failed + b.failed,
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    reasoning: a.reasoning + b.reasoning,
    total: a.total + b.total,
    cost: Math.round((a.cost + b.cost) * 1e6) / 1e6,
  };
}

export function fallbackReportFromSections(
  window: UsageWindow,
  providerFilter: string,
  sections: Partial<UsageSections> | undefined,
  nowMs: number,
): UsageQueryResult {
  const filter = providerFilter === "all" ? null : providerFilter;
  const allProviders = sections?.providers ?? [];
  const providers: UsageProviderSummary[] = allProviders.map((entry) => ({
    provider: entry.provider,
    ...entry.windows[window],
  }));
  const totalsSource = filter
    ? providers.filter((item) => item.provider === filter)
    : providers;
  const totals = totalsSource.reduce(addTotals, { ...EMPTY_USAGE_TOTALS });
  const days: UsageDayBucket[] = (sections?.days ?? []).map((day) => ({
    ...day,
    costByProvider: {},
  }));
  const models =
    window === "30d"
      ? (sections?.models ?? []).filter(
          (item) => !filter || item.provider === filter,
        )
      : [];
  const agents: UsageAgentSummary[] = filter
    ? []
    : (sections?.agents ?? []).map((entry) => ({
        agentId: entry.agentId,
        ...entry.windows[window],
      }));
  const routines: UsageRoutineSummary[] = filter
    ? []
    : (sections?.routines ?? []).map((entry) => ({
        routineId: entry.routineId,
        ...entry.windows[window],
      }));
  return {
    window,
    provider: filter,
    asOf: nowMs,
    totals,
    priorTotals: null,
    days,
    models,
    providers,
    agents,
    routines,
  };
}
