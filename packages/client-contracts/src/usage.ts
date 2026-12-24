/**
 * The `usage` target: what the models were used for, and by whom.
 *
 * Every request a session makes to a model is counted (tokens, cost, the model, whether the
 * provider answered or failed) with the agent and the conversation it was made for: a turn, each
 * retry of a turn (the failed attempt and the next one are two requests), a compaction's summary,
 * a side question, and the turns of the subagents it spawned. Rows are kept for
 * `USAGE_RETENTION_DAYS` days; the sections are sums over them, so they carry no history beyond it.
 *
 * `agents` is what an agent's usage line needs: its rolling windows and its models. `models` and
 * `days` are the whole picture, for a settings page. A generation made in a session that belongs
 * to no agent and no routine counts under `agentId: null`; a routine's runs count under
 * `routines`.
 */

/** How long a generation is kept. */
export const USAGE_RETENTION_DAYS = 30;

/** The rolling windows an agent's usage is summed over, ending now. `30d` is the retention. */
export const USAGE_WINDOWS = ["5h", "24h", "7d", "30d"] as const;
export type UsageWindow = (typeof USAGE_WINDOWS)[number];

/** Counted, not measured: every generation adds one request and its tokens. */
export interface UsageTotals {
  /** Requests made, the failed and the stopped ones and every retry attempt included. */
  requests: number;
  /** Of those, the ones the provider answered with an error. */
  failed: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** A subset of `output`, for the providers that say. */
  reasoning: number;
  /** Everything charged: the provider's own total, or the sum of the parts when it gives none. */
  total: number;
  /** In dollars, as the model catalog prices the tokens. */
  cost: number;
}

export interface ModelUsage extends UsageTotals {
  provider: string;
  model: string;
}

export interface AgentUsage {
  /** Null for sessions that belong to no agent. */
  agentId: string | null;
  windows: Record<UsageWindow, UsageTotals>;
  /** Over the retention window, the most tokens first. */
  models: ModelUsage[];
}

/** The same for a routine: what its runs (and revisions of its brief) used. */
export interface RoutineUsage {
  routineId: string;
  windows: Record<UsageWindow, UsageTotals>;
  /** Over the retention window, the most tokens first. */
  models: ModelUsage[];
}

export interface DayUsage extends UsageTotals {
  /** `YYYY-MM-DD`, in UTC. */
  day: string;
}

/** One provider's rolling windows, all agents and routines together. */
export interface ProviderUsage {
  /** A provider's id, or an external runtime's (`claude`, `codex`, ...) for the runs it made. */
  provider: string;
  windows: Record<UsageWindow, UsageTotals>;
}

export interface UsageSections {
  /** Every agent with usage in the retention window, the most tokens in 30 days first. */
  agents: AgentUsage[];
  /**
   * Every routine with usage in the retention window, the most tokens in 30 days first. Their
   * generations are not in `agents` (a routine's session belongs to no agent), only in `models`
   * and `days`.
   */
  routines: RoutineUsage[];
  /** All agents together, the most tokens first. */
  models: ModelUsage[];
  /** All agents together, oldest first; a day without usage has no row. */
  days: DayUsage[];
  /** Every provider with usage in the retention window, the most tokens in 30 days first. */
  providers: ProviderUsage[];
  /**
   * The last read of the CLIs' subscriptions (what `usage.subscriptions` answers), null before
   * the first read is in. Following the target never starts a read; a read that ends updates it.
   */
  subscriptions?: UsageSubscriptionsResult | null;
}

/** The RPC actions the `usage` target exposes. */
export const USAGE_ACTIONS = ["query", "subscriptions", "modelPrices"] as const;
export type UsageAction = (typeof USAGE_ACTIONS)[number];

/** Per-1M-token USD pricing from the Host's cached `models.dev` catalog. */
export interface UsageModelPrice {
  /** USD per 1M input tokens */
  input: number;
  /** USD per 1M output tokens */
  output: number;
  /** USD per 1M cache read tokens */
  cacheRead: number;
  /** USD per 1M cache write tokens */
  cacheWrite: number;
}

export interface UsageModelPricesResult {
  hasCatalog: boolean;
  byProviderModel: Record<string, UsageModelPrice>;
  byModel: Record<string, UsageModelPrice>;
}

export interface UsageQueryArgs {
  window: UsageWindow;
  provider?: string | null | undefined;
}

export interface UsageDayBucket extends DayUsage {
  /** USD cost per provider on that UTC day, rounded to 1e-6. */
  costByProvider: Record<string, number>;
}

export interface UsageProviderSummary extends UsageTotals {
  provider: string;
}

export interface UsageAgentSummary extends UsageTotals {
  agentId: string | null;
}

export interface UsageRoutineSummary extends UsageTotals {
  routineId: string;
}

export interface UsageQueryResult {
  window: UsageWindow;
  provider: string | null;
  asOf: number;
  totals: UsageTotals;
  priorTotals: UsageTotals | null;
  days: UsageDayBucket[];
  models: ModelUsage[];
  providers: UsageProviderSummary[];
  agents: UsageAgentSummary[];
  routines: UsageRoutineSummary[];
}

/**
 * One subscription window, as the runtime that holds the sign-in reports it: how much is used,
 * when it starts over, and how long it is (for the elapsed-time tick).
 */
export interface UsageSubscriptionWindow {
  /** The runtime's own key, stable across reads (`five_hour`, `seven_day_opus`, ...); else the label. */
  id: string;
  /** The runtime's name for it (`Current week (Opus)`). */
  label: string;
  /** Percent used, 0 to 100. */
  used: number;
  /** ISO 8601, when the runtime says. */
  resetsAt?: string | undefined;
  durationMs?: number | undefined;
  /** What it limits: the whole account, or one model or group of models, by the runtime's name. */
  scope?:
    | { kind: "account" }
    | { kind: "model" | "models"; name: string }
    | undefined;
}

/**
 * A subscription an external CLI is signed in to (Claude Code's claude.ai login, Codex's ChatGPT
 * login, ...), read with the CLI's own read-only usage query on the machine it is signed in on: the
 * sign-in never leaves it, and nothing is renewed or written. The account's email is not carried.
 *
 * One account signed in on several machines is one subscription, with each of those machines in
 * `machines`. Anything that is not a read (not signed in, offline, ...) is one per machine.
 */
export interface UsageSubscription {
  /** `<runtime>:<account>` for a read account; `<machineId>:<runtime>` otherwise. */
  id: string;
  /** Where it was read: every machine signed in to the account, or the one machine a problem is on. */
  machines: { id: string; name: string }[];
  /** Opaque: equal for the same account on every machine. Absent when the runtime cannot tell. */
  account?: string | undefined;
  /** The runtime id (`claude`, `codex`, `antigravity`, `kimi`, ...): also its usage provider id. */
  runtime: string;
  /** The runtime's name (`Claude Code`). */
  label: string;
  /**
   * `available`: windows read. `expired`: the CLI's sign-in has expired; it renews it itself the
   * next time it runs, or the user signs in again. `signed_out`: not signed in (or the sign-in was
   * rejected). `unsupported`: this sign-in cannot say its usage (an API key, an old CLI), `reason`
   * says why. `offline`: the machine is not connected. `error`: the read failed, `detail` says how.
   */
  state:
    | "available"
    | "expired"
    | "signed_out"
    | "unsupported"
    | "offline"
    | "error";
  plan?: string | undefined;
  rateLimited?: boolean | undefined;
  windows: UsageSubscriptionWindow[];
  /** The runtime's reason code (`unsupported_auth_mode`, `not_authenticated`, ...). */
  reason?: string | undefined;
  detail?: string | undefined;
  /** When it was read, ISO 8601. */
  observedAt: string;
}

export interface UsageSubscriptionsArgs {
  /**
   * Wait for a new read. Without it the last read is answered at once (a new one starts behind
   * it when it is a few minutes old, and the `subscriptions` section brings it).
   */
  fresh?: boolean | undefined;
}

export interface UsageSubscriptionsResult {
  subscriptions: UsageSubscription[];
  /** When the oldest card was read, ISO 8601; null with no cards. */
  observedAt: string | null;
}

export interface UsageArgs {
  query: UsageQueryArgs;
  subscriptions: UsageSubscriptionsArgs;
  modelPrices: Record<string, never>;
}

export interface UsageResults {
  query: UsageQueryResult;
  subscriptions: UsageSubscriptionsResult;
  modelPrices: UsageModelPricesResult;
}
