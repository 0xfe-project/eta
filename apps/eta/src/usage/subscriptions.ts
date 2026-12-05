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
 * Each read starts processes (Claude Code twice), so a read is kept for a few minutes; `fresh`
 * asks again. Reads that overlap share one.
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
    machineId: machine.id,
    machineName: machine.name,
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

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class Subscriptions {
  readonly #sources: SubscriptionSources;
  readonly #now: () => number;
  #last: { at: number; result: UsageSubscriptionsResult } | undefined;
  #reading: Promise<UsageSubscriptionsResult> | undefined;
  /** What each machine said last, to show its cards as offline while it is away. */
  readonly #lastSeen = new Map<string, UsageSubscription[]>();
  /** Runtimes found to have no usage query, by machine: not asked again. */
  readonly #noQuery = new Set<string>();

  constructor(sources: SubscriptionSources) {
    this.#sources = sources;
    this.#now = sources.now ?? Date.now;
  }

  async read(fresh = false): Promise<UsageSubscriptionsResult> {
    if (
      !fresh &&
      this.#last !== undefined &&
      this.#now() - this.#last.at < TTL_MS
    )
      return this.#last.result;
    this.#reading ??= this.#readAll().finally(() => {
      this.#reading = undefined;
    });
    return await this.#reading;
  }

  async #readAll(): Promise<UsageSubscriptionsResult> {
    const machines = this.#sources.machines();
    const perMachine = await Promise.all(
      machines.map(async (machine) => {
        if (!machine.online)
          return (this.#lastSeen.get(machine.id) ?? []).map(
            (card): UsageSubscription => ({
              ...card,
              machineName: machine.name,
              state: "offline",
              windows: [],
            }),
          );
        const cards = await this.#readMachine(machine);
        this.#lastSeen.set(machine.id, cards);
        return cards;
      }),
    );
    const subscriptions = perMachine.flat();
    const times = subscriptions.map((card) => card.observedAt).sort();
    const result: UsageSubscriptionsResult = {
      subscriptions,
      observedAt: times[0] ?? null,
    };
    this.#last = { at: this.#now(), result };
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
