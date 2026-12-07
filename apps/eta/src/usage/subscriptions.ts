/**
 * The subscriptions external CLIs are signed in to, on every machine, for the Usage page.
 *
 * A CLI's own sign-in (Claude Code's claude.ai login, Codex's ChatGPT login, Antigravity's Google
 * login, ...) lives on the machine the CLI is on, and is read there: the primary's with its own
 * runtimes, a daemon's by the daemon over the link (`runtimeUsage`), which sends back only the
 * windows. The read is the CLI's own read-only usage query, through oar (`accountUsage`): Claude
 * Code's `get_usage` control request, Codex's app-server `account/rateLimits/read`, ... No sign-in
 * status query is made (some CLIs answer it by renewing their stored sign-in), no credential file is
 * opened by eta, and nothing is written.
 *
 * A subscription belongs to an account, not to a machine: one account signed in on several
 * machines is one card, listing the machines. Claude Code, Codex and Kimi say which account they
 * read (the machine that reads sends a hash of it, not the email); Antigravity and Grok do not, so
 * two of their reads are taken as one account when every window says the same (same key, same
 * reset to the minute, same percent) and at least one is in use: two untouched accounts read alike
 * and are kept apart. What is not a read (not signed in, expired, ...) is one card per runtime and
 * state, naming every machine it is on: the page says "Antigravity: not signed in on box-a and
 * box-b" once, not once per machine.
 *
 * Each read starts processes (Claude Code twice) and waits for every CLI on every machine, so the
 * last read is what a caller gets at once: after a few minutes it is still answered, and a new read
 * starts behind it (`onRead` says when that read is in). Only the first read, and a `fresh` one,
 * are waited for. Reads that overlap share one.
 */
import type {
  AgentRuntimeAccount,
  AgentRuntimeInfo,
  UsageSubscription,
  UsageSubscriptionsResult,
} from "@eta/client-contracts";

const TTL_MS = 5 * 60_000;

type RuntimeUsage = AgentRuntimeAccount["usage"];

export interface SubscriptionMachine {
  id: string;
  name: string;
  /** The primary reads with its own runtimes; any other through its daemon. */
  primary: boolean;
  online: boolean;
}

export interface SubscriptionSources {
  machines: () => SubscriptionMachine[];
  /** The machine's external runtimes, as its settings page lists them. */
  runtimes: (machine: SubscriptionMachine) => Promise<AgentRuntimeInfo[]>;
  /**
   * One runtime's usage on the machine: null when the runtime has no usage query, undefined when
   * the machine does not have the runtime.
   */
  usage: (
    machine: SubscriptionMachine,
    runtime: string,
  ) => Promise<RuntimeUsage | null | undefined>;
  now?: () => number;
  warn?: (message: string) => void;
}

/** A card for one runtime's read. */
export function subscriptionOf(
  machine: Pick<SubscriptionMachine, "id" | "name">,
  runtime: Pick<AgentRuntimeInfo, "id" | "label">,
  usage: RuntimeUsage,
  observedAt: string,
): UsageSubscription {
  const base = {
    id: `${machine.id}:${runtime.id}`,
    machines: [{ id: machine.id, name: machine.name }],
    runtime: runtime.id,
    label: runtime.label,
    windows: [],
    observedAt,
  };
  if (usage === undefined)
    return { ...base, state: "error", detail: "the runtime said nothing" };
  switch (usage.kind) {
    case "available":
      return {
        ...base,
        state: "available",
        ...(usage.account === undefined ? {} : { account: usage.account }),
        ...(usage.plan === undefined ? {} : { plan: usage.plan }),
        rateLimited: usage.rateLimited,
        windows: usage.windows.map((window) => ({
          id: window.id ?? window.label,
          label: window.label,
          used: Math.max(0, Math.min(100, window.usedRatio * 100)),
          ...(window.resetsAt === undefined
            ? {}
            : { resetsAt: window.resetsAt }),
          ...(window.durationMs === undefined
            ? {}
            : { durationMs: window.durationMs }),
          ...(window.scope === undefined ? {} : { scope: window.scope }),
        })),
      };
    case "reauth_required":
      return {
        ...base,
        state:
          usage.reason === "access_token_expired" ? "expired" : "signed_out",
        ...(usage.reason === undefined ? {} : { reason: usage.reason }),
      };
    case "unsupported":
      return {
        ...base,
        state: "unsupported",
        ...(usage.reason === undefined ? {} : { reason: usage.reason }),
      };
    case "error":
      return { ...base, state: "error", detail: usage.detail };
  }
}

/**
 * The key two reads of one account share: the account the runtime named; else, for a runtime that
 * names none, what every window says, when some window is in use. Undefined: keep it on its own.
 */
function sameAccountKey(card: UsageSubscription): string | undefined {
  if (card.state !== "available")
    return card.state === "offline" && card.account !== undefined
      ? `${card.runtime}:${card.account}`
      : `${card.runtime}:${card.state}:${card.reason ?? ""}`;
  if (card.account !== undefined) return `${card.runtime}:${card.account}`;
  if (!card.windows.some((window) => window.used >= 1)) return undefined;
  const minute = (at: string | undefined) =>
    at === undefined ? "" : String(Math.round(Date.parse(at) / 60_000));
  return `${card.runtime}:~${card.windows
    .map((w) => `${w.id}|${minute(w.resetsAt)}|${Math.round(w.used)}`)
    .sort()
    .join(",")}`;
}

/**
 * One card per account: reads of the same account on several machines become one, with the
 * newest read's windows and every machine it was read on, in the order the machines came. The
 * same problem with one runtime on several machines is one card too.
 */
export function byAccount(cards: UsageSubscription[]): UsageSubscription[] {
  const merged: UsageSubscription[] = [];
  const at = new Map<string, number>();
  for (const card of cards) {
    const key = sameAccountKey(card);
    const index = key === undefined ? undefined : at.get(key);
    if (key === undefined || index === undefined) {
      if (key !== undefined) {
        at.set(key, merged.length);
        merged.push({ ...card, id: key });
      } else merged.push(card);
      continue;
    }
    const known = merged[index]!;
    const newer = card.observedAt > known.observedAt ? card : known;
    merged[index] = {
      ...newer,
      id: key,
      machines: [...known.machines, ...card.machines],
    };
  }
  return merged;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class Subscriptions {
  readonly #sources: SubscriptionSources;
  readonly #now: () => number;
  #last: { at: number; result: UsageSubscriptionsResult } | undefined;
  #reading: Promise<UsageSubscriptionsResult> | undefined;
  readonly #listeners = new Set<() => void>();
  /** What each machine said last, to show its cards as offline while it is away. */
  readonly #lastSeen = new Map<string, UsageSubscription[]>();
  /** Runtimes found to have no usage query, by machine: not asked again. */
  readonly #noQuery = new Set<string>();

  constructor(sources: SubscriptionSources) {
    this.#sources = sources;
    this.#now = sources.now ?? Date.now;
  }

  /**
   * The subscriptions: the last read at once, reading again behind it when it is a few minutes
   * old; a new read waited for when there is none yet, or when `fresh` asks for one.
   */
  async read(fresh = false): Promise<UsageSubscriptionsResult> {
    const last = this.#last;
    if (fresh || last === undefined) return await this.#start();
    if (this.#now() - last.at >= TTL_MS)
      this.#start().catch((error: unknown) =>
        this.#sources.warn?.(
          `[eta] could not read the CLIs' subscriptions: ${messageOf(error)}`,
        ),
      );
    return last.result;
  }

  /** The last read, without reading; undefined before the first is in. */
  last(): UsageSubscriptionsResult | undefined {
    return this.#last?.result;
  }

  /** Tells `listener` each time a read is in; returns what stops it. */
  onRead(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #start(): Promise<UsageSubscriptionsResult> {
    this.#reading ??= this.#readAll().finally(() => {
      this.#reading = undefined;
    });
    return this.#reading;
  }

  async #readAll(): Promise<UsageSubscriptionsResult> {
    const machines = this.#sources.machines();
    const perMachine = await Promise.all(
      machines.map(async (machine) => {
        if (!machine.online)
          return {
            machine,
            online: false,
            cards: this.#lastSeen.get(machine.id) ?? [],
          };
        const cards = await this.#readMachine(machine);
        this.#lastSeen.set(machine.id, cards);
        return { machine, online: true, cards };
      }),
    );
    const read = byAccount(
      perMachine.filter((each) => each.online).flatMap((each) => each.cards),
    );
    const readAccounts = new Set(
      read.filter((card) => card.state === "available").map(sameAccountKey),
    );
    // A machine that is away: the accounts it had last, unless another machine read one now. What
    // it could not read then (not signed in, ...) is not repeated.
    const away = perMachine
      .filter((each) => !each.online)
      .flatMap(({ machine, cards }) =>
        cards
          .filter((card) => {
            if (card.state !== "available") return false;
            const key = sameAccountKey(card);
            return key === undefined || !readAccounts.has(key);
          })
          .map(
            (card): UsageSubscription => ({
              ...card,
              id: `${machine.id}:${card.runtime}`,
              machines: [{ id: machine.id, name: machine.name }],
              state: "offline",
              windows: [],
            }),
          ),
      );
    const subscriptions = byAccount([...read, ...away]);
    const times = subscriptions.map((card) => card.observedAt).sort();
    const result: UsageSubscriptionsResult = {
      subscriptions,
      observedAt: times[0] ?? null,
    };
    this.#last = { at: this.#now(), result };
    for (const listener of this.#listeners) listener();
    return result;
  }

  async #readMachine(
    machine: SubscriptionMachine,
  ): Promise<UsageSubscription[]> {
    let runtimes: AgentRuntimeInfo[];
    try {
      runtimes = await this.#sources.runtimes(machine);
    } catch (error) {
      this.#sources.warn?.(
        `[eta] could not list the runtimes of ${machine.name} for their usage: ${messageOf(error)}`,
      );
      return this.#lastSeen.get(machine.id) ?? [];
    }
    const asked = runtimes.filter(
      (runtime) =>
        (runtime.status === "available" ||
          runtime.status === "unauthenticated") &&
        !runtime.id.startsWith("acp.") &&
        !this.#noQuery.has(`${machine.id}:${runtime.id}`),
    );
    const cards = await Promise.all(
      asked.map(async (runtime): Promise<UsageSubscription | undefined> => {
        let usage: RuntimeUsage | null | undefined;
        try {
          usage = await this.#sources.usage(machine, runtime.id);
        } catch (error) {
          usage = { kind: "error", detail: messageOf(error) };
        }
        const observedAt = new Date(this.#now()).toISOString();
        if (usage === null) {
          this.#noQuery.add(`${machine.id}:${runtime.id}`);
          return undefined;
        }
        if (usage === undefined) return undefined;
        return subscriptionOf(machine, runtime, usage, observedAt);
      }),
    );
    return cards.filter((card) => card !== undefined);
  }
}
