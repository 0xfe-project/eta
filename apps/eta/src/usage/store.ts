/**
 * The usage table: one row per generation a session made.
 *
 * Counted, not measured: a row is written when a generation ends, with the agent and conversation
 * its session belongs to, and every sum a client sees is a read of the rows still inside the
 * retention window. A failed generation is a row too (a provider that answers 429 is still a
 * provider that was asked), as is one the user stopped.
 */
import type {
  AgentUsage,
  DayUsage,
  ModelUsage,
  ProviderUsage,
  RoutineUsage,
  UsageAgentSummary,
  UsageDayBucket,
  UsageProviderSummary,
  UsageQueryArgs,
  UsageQueryResult,
  UsageRoutineSummary,
  UsageTotals,
  UsageWindow,
} from "@eta/client-contracts";
import type { Database } from "xmas:sqlite";
import { USAGE_RETENTION_DAYS, USAGE_WINDOWS } from "@eta/client-contracts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** How long each window reaches back from now. */
const WINDOW_MS: Record<UsageWindow, number> = {
  "5h": 5 * HOUR_MS,
  "24h": DAY_MS,
  "7d": 7 * DAY_MS,
  "30d": USAGE_RETENTION_DAYS * DAY_MS,
};

/** One generation, as the session saw it end. */
export interface UsageEntry {
  at: number;
  sessionId: string;
  agentId: string | null;
  /** The routine whose run this was, when it was one. */
  routineId: string | null;
  conversationId: string | null;
  provider: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  total: number;
  cost: number;
  status: "ok" | "error" | "aborted";
  /** The provider's own words, when it failed. */
  error: string | null;
  /** The task and run this was for, when it was a task's run. */
  taskId?: string | null;
  runId?: string | null;
  /** Which road it came by (`0072-usage-sources.sql`); `model` when not said. */
  source?: UsageSource;
  /** What an adopted row was, so adopting it again is a no-op. */
  ref?: string | null;
}

/**
 * `model`: eta's own loop, counted per request where it goes out. `transcript`: an external
 * runtime's assistant message, counted when its run ends. `task_usage`: adopted from `task_usage`.
 */
type UsageSource = "model" | "transcript" | "task_usage";

/** One `task_usage` row to adopt, with whose it was (`adoptTaskUsage`). */
export interface AdoptableRow {
  id: number;
  at: number;
  runId: string;
  taskId: string;
  sessionId: string;
  provider: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
}

/** The sums a read asks of a group of rows. */
const TOTALS = `
  COUNT(*) AS requests,
  COALESCE(SUM(status = 'error'), 0) AS failed,
  COALESCE(SUM(input), 0) AS input,
  COALESCE(SUM(output), 0) AS output,
  COALESCE(SUM(cache_read), 0) AS cache_read,
  COALESCE(SUM(cache_write), 0) AS cache_write,
  COALESCE(SUM(reasoning), 0) AS reasoning,
  COALESCE(SUM(total), 0) AS total,
  COALESCE(SUM(cost), 0) AS cost`;

interface TotalsRow {
  requests: number;
  failed: number;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  reasoning: number;
  total: number;
  cost: number;
}

// Sums of floats: kept to the millionth of a dollar, so a sum does not read as 0.30000000000000004.
const roundCost = (value: number): number => Math.round(value * 1e6) / 1e6;

const totalsOf = (row: TotalsRow): UsageTotals => ({
  requests: row.requests,
  failed: row.failed,
  input: row.input,
  output: row.output,
  cacheRead: row.cache_read,
  cacheWrite: row.cache_write,
  reasoning: row.reasoning,
  total: row.total,
  cost: roundCost(row.cost),
});

const NONE: UsageTotals = {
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

export class UsageStore {
  readonly #db: Database;
  readonly #now: () => number;
  #prunedAt = 0;

  constructor(db: Database, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  /** Count one generation. Rows past the retention are dropped at most once a day, as it goes. */
  record(entry: UsageEntry): void {
    this.#insert(entry);
    if (this.#now() - this.#prunedAt >= DAY_MS) this.prune();
  }

  /** Count several at once (a run's transcript): all of them, or none. */
  recordAll(entries: readonly UsageEntry[]): void {
    if (entries.length === 0) return;
    this.#db.transaction(() => {
      for (const entry of entries) this.#insert(entry);
    })();
    if (this.#now() - this.#prunedAt >= DAY_MS) this.prune();
  }

  /**
   * The `task_usage` rows of external runtimes (`transcript`, and `journal` from the one-time
   * backfill) that this table has not counted, inside the retention window: what runs on Claude
   * Code, Codex or an ACP agent used before this table took transcripts.
   *
   * Deduplication: a run that has any `transcript` row here was counted live, so none of its
   * `task_usage` rows are taken (they are the same messages); and each adopted row carries
   * `ref = task_usage:<id>` under a unique index, so asking again adopts nothing twice. Rows of
   * eta's own loop (`model`, and `usage` from the backfill) are never taken: they were made from
   * this table's own rows, or alongside them by the same `generated` call.
   */
  adoptable(): AdoptableRow[] {
    return this.#db
      .query<AdoptableRow, [number]>(
        `SELECT tu.id, tu.at, tu.run_id AS runId, r.task_id AS taskId,
                COALESCE(r.session_id, '') AS sessionId, tu.provider, tu.model,
                COALESCE(tu.input, 0) AS input, COALESCE(tu.output, 0) AS output,
                COALESCE(tu.cache_read, 0) AS cacheRead,
                COALESCE(tu.cache_write, 0) AS cacheWrite,
                COALESCE(tu.reasoning, 0) AS reasoning
           FROM task_usage tu JOIN task_run r ON r.id = tu.run_id
          WHERE tu.source IN ('transcript', 'journal') AND tu.at >= ?
            AND NOT EXISTS (
              SELECT 1 FROM usage u WHERE u.run_id = tu.run_id AND u.source = 'transcript')
            AND NOT EXISTS (SELECT 1 FROM usage u WHERE u.ref = 'task_usage:' || tu.id)
          ORDER BY tu.at, tu.id`,
      )
      .all(this.#now() - WINDOW_MS["30d"]);
  }

  /** Count adopted rows; one already adopted is skipped. Returns how many were new. */
  adopt(entries: readonly UsageEntry[]): number {
    let added = 0;
    const insert = this.#db.query(
      `INSERT OR IGNORE INTO usage
         (at, session_id, agent_id, routine_id, conversation_id, provider, model, input, output,
          cache_read, cache_write, reasoning, total, cost, status, error, task_id, run_id, source, ref)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'task_usage', ?)`,
    );
    this.#db.transaction(() => {
      for (const entry of entries)
        added += insert.run(
          entry.at,
          entry.sessionId,
          entry.agentId,
          entry.routineId,
          entry.conversationId,
          entry.provider,
          entry.model,
          entry.input,
          entry.output,
          entry.cacheRead,
          entry.cacheWrite,
          entry.reasoning,
          entry.total,
          entry.cost,
          entry.status,
          entry.error,
          entry.taskId ?? null,
          entry.runId ?? null,
          entry.ref ?? null,
        ).changes;
    })();
    return added;
  }

  #insert(entry: UsageEntry): void {
    this.#db
      .query(
        `INSERT INTO usage
           (at, session_id, agent_id, routine_id, conversation_id, provider, model, input, output, cache_read,
            cache_write, reasoning, total, cost, status, error, task_id, run_id, source, ref)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.at,
        entry.sessionId,
        entry.agentId,
        entry.routineId,
        entry.conversationId,
        entry.provider,
        entry.model,
        entry.input,
        entry.output,
        entry.cacheRead,
        entry.cacheWrite,
        entry.reasoning,
        entry.total,
        entry.cost,
        entry.status,
        entry.error,
        entry.taskId ?? null,
        entry.runId ?? null,
        entry.source ?? "model",
        entry.ref ?? null,
      );
  }

  /** Drop what is older than the retention. Returns how many rows went. */
  prune(): number {
    const now = this.#now();
    this.#prunedAt = now;
    return this.#db
      .query("DELETE FROM usage WHERE at < ?")
      .run(now - WINDOW_MS["30d"]).changes;
  }

  /** Every agent with usage in the retention window: its rolling windows and its models. */
  agents(): AgentUsage[] {
    return this.#owners("agent_id", "routine_id IS NULL").map(
      ({ id, ...rest }) => ({ agentId: id, ...rest }),
    );
  }

  /** Every routine with usage in the retention window, the same way. */
  routines(): RoutineUsage[] {
    return this.#owners("routine_id", "routine_id IS NOT NULL").map(
      ({ id, ...rest }) => ({ routineId: id!, ...rest }),
    );
  }

  /** The generations grouped by whoever made them (`column`), with their windows and models. */
  #owners(
    column: "agent_id" | "routine_id",
    filter: string,
  ): {
    id: string | null;
    windows: Record<UsageWindow, UsageTotals>;
    models: ModelUsage[];
  }[] {
    const now = this.#now();
    const byOwner = new Map<
      string | null,
      {
        id: string | null;
        windows: Record<UsageWindow, UsageTotals>;
        models: ModelUsage[];
      }
    >();
    const ownerOf = (id: string | null) => {
      let owner = byOwner.get(id);
      if (owner === undefined) {
        owner = {
          id,
          windows: Object.fromEntries(
            USAGE_WINDOWS.map((window) => [window, NONE]),
          ) as Record<UsageWindow, UsageTotals>,
          models: [],
        };
        byOwner.set(id, owner);
      }
      return owner;
    };
    for (const window of USAGE_WINDOWS) {
      const rows = this.#db
        .query<TotalsRow & { owner: string | null }, [number]>(
          `SELECT ${column} AS owner, ${TOTALS} FROM usage WHERE at >= ? AND ${filter}
            GROUP BY ${column}`,
        )
        .all(now - WINDOW_MS[window]);
      for (const row of rows)
        ownerOf(row.owner).windows[window] = totalsOf(row);
    }
    const models = this.#db
      .query<
        TotalsRow & { owner: string | null; provider: string; model: string },
        [number]
      >(
        `SELECT ${column} AS owner, provider, model, ${TOTALS} FROM usage
          WHERE at >= ? AND ${filter}
          GROUP BY ${column}, provider, model ORDER BY SUM(total) DESC, provider, model`,
      )
      .all(now - WINDOW_MS["30d"]);
    for (const row of models) {
      ownerOf(row.owner).models.push({
        provider: row.provider,
        model: row.model,
        ...totalsOf(row),
      });
    }
    return [...byOwner.values()].sort(
      (a, b) =>
        b.windows["30d"].total - a.windows["30d"].total ||
        (a.id ?? "").localeCompare(b.id ?? ""),
    );
  }

  /** Every model used in the retention window, all agents together, the most tokens first. */
  models(): ModelUsage[] {
    return this.#db
      .query<TotalsRow & { provider: string; model: string }, [number]>(
        `SELECT provider, model, ${TOTALS} FROM usage WHERE at >= ?
          GROUP BY provider, model ORDER BY SUM(total) DESC, provider, model`,
      )
      .all(this.#now() - WINDOW_MS["30d"])
      .map((row) => ({
        provider: row.provider,
        model: row.model,
        ...totalsOf(row),
      }));
  }

  /**
   * Every provider with usage in the retention window, over the rolling windows, all agents and
   * routines together; an external runtime's runs count under the runtime's id.
   */
  providers(): ProviderUsage[] {
    const now = this.#now();
    const byProvider = new Map<string, ProviderUsage>();
    for (const window of USAGE_WINDOWS) {
      const rows = this.#db
        .query<TotalsRow & { provider: string }, [number]>(
          `SELECT provider, ${TOTALS} FROM usage WHERE at >= ? GROUP BY provider`,
        )
        .all(now - WINDOW_MS[window]);
      for (const row of rows) {
        let entry = byProvider.get(row.provider);
        if (entry === undefined) {
          entry = {
            provider: row.provider,
            windows: Object.fromEntries(
              USAGE_WINDOWS.map((each) => [each, NONE]),
            ) as Record<UsageWindow, UsageTotals>,
          };
          byProvider.set(row.provider, entry);
        }
        entry.windows[window] = totalsOf(row);
      }
    }
    return [...byProvider.values()].sort(
      (a, b) =>
        b.windows["30d"].total - a.windows["30d"].total ||
        a.provider.localeCompare(b.provider),
    );
  }

  /** Each UTC day with usage in the retention window, all agents together, oldest first. */
  days(): DayUsage[] {
    return this.#db
      .query<TotalsRow & { day: string }, [number]>(
        `SELECT strftime('%Y-%m-%d', at / 1000, 'unixepoch') AS day, ${TOTALS}
           FROM usage WHERE at >= ? GROUP BY day ORDER BY day`,
      )
      .all(this.#now() - WINDOW_MS["30d"])
      .map((row) => ({ day: row.day, ...totalsOf(row) }));
  }

  /**
   * Windowed report for the Usage page: totals, gated like-for-like priorTotals (24h & 7d only),
   * 30-day daily buckets with per-provider cost breakdown, and per-window leaderboards.
   */
  query(args: UsageQueryArgs): UsageQueryResult {
    const now = this.#now();
    const provider = args.provider?.trim() || undefined;
    const providerParam = provider ?? null;
    const since = now - WINDOW_MS[args.window];
    const retentionSince = now - WINDOW_MS["30d"];

    const totalRow = this.#db
      .query<TotalsRow, [number, string | null, string | null]>(
        `SELECT ${TOTALS} FROM usage WHERE at >= ? AND (? IS NULL OR provider = ?)`,
      )
      .get(since, providerParam, providerParam);
    const totals =
      totalRow && totalRow.requests > 0 ? totalsOf(totalRow) : { ...NONE };

    let priorTotals: UsageTotals | null = null;
    if (args.window === "24h" || args.window === "7d") {
      const span = WINDOW_MS[args.window];
      const priorRow = this.#db
        .query<TotalsRow, [number, number, string | null, string | null]>(
          `SELECT ${TOTALS} FROM usage
            WHERE at >= ? AND at < ? AND (? IS NULL OR provider = ?)`,
        )
        .get(since - span, since, providerParam, providerParam);
      priorTotals =
        priorRow && priorRow.requests > 0 ? totalsOf(priorRow) : { ...NONE };
    }

    const dayRows = this.#db
      .query<
        TotalsRow & { day: string },
        [number, string | null, string | null]
      >(
        `SELECT strftime('%Y-%m-%d', at / 1000, 'unixepoch') AS day, ${TOTALS}
           FROM usage WHERE at >= ? AND (? IS NULL OR provider = ?)
           GROUP BY day ORDER BY day`,
      )
      .all(retentionSince, providerParam, providerParam);
    const dayCostRows = this.#db
      .query<
        { day: string; provider: string; cost: number },
        [number, string | null, string | null]
      >(
        `SELECT strftime('%Y-%m-%d', at / 1000, 'unixepoch') AS day, provider,
                COALESCE(SUM(cost), 0) AS cost
           FROM usage WHERE at >= ? AND (? IS NULL OR provider = ?)
           GROUP BY day, provider ORDER BY day, provider`,
      )
      .all(retentionSince, providerParam, providerParam);
    const costByDay = new Map<string, Record<string, number>>();
    for (const row of dayCostRows) {
      let byProvider = costByDay.get(row.day);
      if (byProvider === undefined) {
        byProvider = {};
        costByDay.set(row.day, byProvider);
      }
      byProvider[row.provider] = roundCost(row.cost);
    }
    const days: UsageDayBucket[] = dayRows.map((row) => ({
      day: row.day,
      ...totalsOf(row),
      costByProvider: costByDay.get(row.day) ?? {},
    }));

    const models: ModelUsage[] = this.#db
      .query<
        TotalsRow & { provider: string; model: string },
        [number, string | null, string | null]
      >(
        `SELECT provider, model, ${TOTALS} FROM usage
          WHERE at >= ? AND (? IS NULL OR provider = ?)
          GROUP BY provider, model ORDER BY SUM(total) DESC, provider, model`,
      )
      .all(since, providerParam, providerParam)
      .map((row) => ({
        provider: row.provider,
        model: row.model,
        ...totalsOf(row),
      }));

    // Unfiltered by `provider` so the page's provider dropdown and switcher stay complete.
    const providers: UsageProviderSummary[] = this.#db
      .query<TotalsRow & { provider: string }, [number]>(
        `SELECT provider, ${TOTALS} FROM usage
          WHERE at >= ?
          GROUP BY provider ORDER BY SUM(total) DESC, provider`,
      )
      .all(since)
      .map((row) => ({
        provider: row.provider,
        ...totalsOf(row),
      }));

    const agents: UsageAgentSummary[] = this.#db
      .query<
        TotalsRow & { agentId: string | null },
        [number, string | null, string | null]
      >(
        `SELECT agent_id AS agentId, ${TOTALS} FROM usage
          WHERE at >= ? AND routine_id IS NULL AND (? IS NULL OR provider = ?)
          GROUP BY agent_id ORDER BY SUM(total) DESC, COALESCE(agent_id, '')`,
      )
      .all(since, providerParam, providerParam)
      .map((row) => ({
        agentId: row.agentId,
        ...totalsOf(row),
      }));

    const routines: UsageRoutineSummary[] = this.#db
      .query<
        TotalsRow & { routineId: string },
        [number, string | null, string | null]
      >(
        `SELECT routine_id AS routineId, ${TOTALS} FROM usage
          WHERE at >= ? AND routine_id IS NOT NULL AND (? IS NULL OR provider = ?)
          GROUP BY routine_id ORDER BY SUM(total) DESC, routine_id`,
      )
      .all(since, providerParam, providerParam)
      .map((row) => ({
        routineId: row.routineId,
        ...totalsOf(row),
      }));

    return {
      window: args.window,
      provider: provider ?? null,
      asOf: now,
      totals,
      priorTotals,
      days,
      models,
      providers,
      agents,
      routines,
    };
  }
}
