import type { Effect } from "@eta/harness";
import type { WatchProbeResult } from "./adapters";
import type { EventCheck } from "./event";
/**
 * The host-level watch scheduler (#1285 stage 2, #1079 Phase 2): it checks the watches that are due
 * and ends the ones that are over. Nothing here runs a model; a check is one read-only probe and
 * one step of the watch's machine (`tree.ts` / `realm.ts` / `event.ts`), and what it decides is
 * written to the watch's row.
 *
 * - **Due scans.** One timer, armed for the soonest active watch (its next check or its expiry),
 *   and re-armed after every change; `poke` re-arms it when a watch is made. A check that finds the
 *   watch no longer due does nothing.
 * - **A probe pool per machine.** At most {@link WATCH_PROBES_PER_MACHINE} checks run at once for
 *   the watches of one machine (the one whose `gh` a GitHub check falls back to); the others stay
 *   due and are taken as checks end. A watch is never checked twice at once.
 * - **Failures.** A probe that gets no answer is counted and rescheduled with bounded exponential
 *   backoff (capped at {@link WATCH_MAX_PROBE_BACKOFF_MS} and `expiresAt`); the count and interval
 *   reset immediately to the state's fixed `intervalMs` on the next healthy answer. When the
 *   machine's `maxProbeFailures` is reached the watch ends `failed` and the owner handler decides
 *   whether to wake or stay silent. A failed check moves nothing (state, vars and transitions stay
 *   as the last answer left them).
 * - **Hard timeouts.** Each probe has a deadline of its own ({@link WATCH_PROBE_TIMEOUT_MS}); a
 *   watch past its `expiresAt` ends `timed_out` without probing again.
 * - **Liveness guard.** Before probing or expiring a watch, `isAlive` can cancel watches whose owner
 *   (e.g. an archived/deleted conversation or removed participant) is gone without waking anyone.
 * - **Restarts.** Everything a watch is lives in its row, so `start` after a restart is the whole of
 *   recovery: the active rows are scanned and checked again from where they were.
 * - **Ends are a compare-and-set.** Ending a watch goes through `WatchStore.finish`, which only one
 *   finisher wins. The owner handler (`handlers[watch.ownerKind] ?? ended`) is called once per watch,
 *   by the winner.
 */
import type { EsmWatchMachine, WatchBoardAdapter } from "./realm";
import type {
  WatchEnd,
  WatchOwnerKind,
  WatchRecord,
  WatchStore,
  WatchTransition,
} from "./store";
import type { WatchMachine, WatchProbeSpec } from "./tree";
import { eventWatchOf, metPatch } from "./event";
import {
  fitWatchExtract,
  runWatchRealm,
  validateEsmWatchMachine,
} from "./realm";
import { timerFiredPatch } from "./timer";
import {
  decideWatch,
  validateWatchMachine,
  WATCH_MAX_PERSISTED_TIMEOUT_MS,
  watchProbeBackoffMs,
} from "./tree";

/** Checks of one machine's watches that may run at once. */
const WATCH_PROBES_PER_MACHINE = 4;
/** The longest one probe may take, whatever the adapter's own deadlines say. */
const WATCH_PROBE_TIMEOUT_MS = 15_000;
/** The longest the timer sleeps, so a clock that jumps is caught up with. */
const MAX_SLEEP_MS = 5 * 60_000;
/** Transitions kept on a watch: the newest. */
const HISTORY_KEPT = 50;

/** A probe of a watch, from the machine the watch checks from (null: the host itself). */
export type WatchSchedulerProbe = (
  spec: WatchProbeSpec,
  machineId: string | null,
  options: { signal: AbortSignal },
) => Promise<WatchProbeResult>;

/** How a watch ended, as the one who ended it tells the owner handler. */
export interface WatchEnding {
  watch: WatchRecord;
  end: Extract<WatchEnd, "woken" | "timed_out" | "failed">;
}

/**
 * Something in eta moved (#1285 H): the event watches it concerns are checked now. `task` is a task
 * whose status or subtasks changed (its parent, when it has one, is named too); `group_message` is a
 * message in a conversation (`ask_group` or conversation reply watch).
 */
export type EtaEvent =
  | { kind: "task"; taskId: string; parentId: string | null }
  | { kind: "group_message"; conversationId: string };

/** Something outside said it moved: the watches it concerns are checked now. */
export type ExternalEvent =
  | { source: "github_pr"; repo: string; number: number }
  | { source: "http"; url: string };

export interface WatchSchedulerDeps {
  store: WatchStore;
  probe: WatchSchedulerProbe;
  board?: WatchBoardAdapter | undefined;
  /** Default handler when `handlers[watch.ownerKind]` is not set. */
  ended?: ((ending: WatchEnding) => void) | undefined;
  /** Per-owner-kind dispatch for watches ended by checks/timeouts. */
  handlers?:
    | Partial<Record<WatchOwnerKind, (ending: WatchEnding) => void>>
    | undefined;
  /**
   * Optional pre-check liveness guard. Returning a non-empty string cancels the watch silently
   * before probing or firing `ended`.
   */
  isAlive?: ((watch: WatchRecord) => string | undefined) | undefined;
  warn: (message: string) => void;
  /**
   * One check of an event watch (`mode: "event"`), from what the board says now. Absent: this host
   * keeps no event watches, and one found ends `failed`.
   */
  checkEvent?: ((watch: WatchRecord) => EventCheck) | undefined;
  now?: () => number;
  probesPerMachine?: number;
  probeTimeoutMs?: number;
  backoffMaxMs?: number | undefined;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The effect row a probe leaves on its watch, in the realm's shape. */
function effectOf(result: WatchProbeResult): Effect {
  const detail =
    result.data !== null
      ? result.adapter === "http"
        ? `${result.data.status} ${result.data.url}`
        : `${result.data.state} ${result.data.url}`
      : (result.error ?? "no answer");
  return {
    name: `probe.${result.adapter}`,
    at: { identifier: "watch", line: 0, column: 0 },
    status:
      result.data !== null ? "ok" : result.timedOut ? "aborted" : "failed",
    ms: result.elapsedMs,
    detail: detail.length > 200 ? `${detail.slice(0, 199)}…` : detail,
  };
}

/** The machine a watch was kept with; it was checked when it was made, so this only reads it. */
export function machineOfWatch(
  watch: WatchRecord,
): WatchMachine | EsmWatchMachine {
  const validationOptions = {
    maxTimeoutMs: WATCH_MAX_PERSISTED_TIMEOUT_MS,
    persisted: true,
  };
  const checked =
    watch.mode === "esm"
      ? validateEsmWatchMachine(watch.spec, validationOptions)
      : validateWatchMachine(watch.spec, validationOptions);
  if (!checked.ok)
    throw new Error(
      `the watch's machine no longer reads: ${checked.errors.map((e) => e.message).join("; ")}`,
    );
  return checked.machine;
}

export class WatchScheduler {
  readonly #deps: WatchSchedulerDeps;
  readonly #now: () => number;
  /** Watches being checked now, by id, with the machine each takes a slot of. */
  readonly #checking = new Map<string, string>();
  readonly #inFlight = new Set<Promise<void>>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running = false;

  constructor(deps: WatchSchedulerDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  /**
   * Begin: the watches the last process left active are picked up where their rows say, and the
   * due ones are checked now. Returns how many were active.
   */
  start(): number {
    this.#running = true;
    const active = this.#deps.store.recover();
    // An event watch is only told of events while the host is up: what happened while it was down
    // (or before the watch was kept) is read again now, and a condition already met wakes.
    const now = this.#now();
    for (const watch of active)
      if (watch.mode === "event") this.#deps.store.dueNow(watch.id, now);
    void this.tick();
    return active.length;
  }

  /** Stop checking. Checks under way are let finish (their probes have deadlines). */
  async stop(): Promise<void> {
    this.#running = false;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    await Promise.allSettled([...this.#inFlight]);
  }

  /** Something changed (a watch was made or ended): look at when the next one is due. */
  poke(): void {
    if (!this.#running) return;
    this.#arm();
  }

  /** How many checks run now for a machine's watches. */
  checking(machineId: string | null): number {
    const key = machineId ?? "";
    let count = 0;
    for (const machine of this.#checking.values()) if (machine === key) count++;
    return count;
  }

  /**
   * Start the checks of every due watch a slot is free for. Resolves when the checks it started
   * have ended (and the ones they made room for, in turn).
   */
  async tick(): Promise<void> {
    if (!this.#running) return;
    const started: Promise<void>[] = [];
    const limit = this.#deps.probesPerMachine ?? WATCH_PROBES_PER_MACHINE;
    for (const watch of this.#deps.store.due(this.#now(), 500)) {
      if (this.#checking.has(watch.id)) continue;
      const key = watch.machineId ?? "";
      if (this.checking(watch.machineId) >= limit) continue;
      this.#checking.set(watch.id, key);
      const check = this.#check(watch)
        .catch((error: unknown) =>
          this.#deps.warn(
            `[eta] watch ${watch.id} could not be checked: ${messageOf(error)}`,
          ),
        )
        .finally(() => {
          this.#checking.delete(watch.id);
          this.#inFlight.delete(check);
        });
      this.#inFlight.add(check);
      // A slot freed is a due watch of that machine taken.
      started.push(check.then(() => this.tick()));
    }
    this.#arm();
    await Promise.all(started);
  }

  /**
   * A future push (a webhook, a trigger) says the outside world moved: the watches it concerns
   * are checked now instead of at their next check. Returns how many it concerns. It decides
   * nothing itself: the check reads the outside world as it always does.
   */
  ingestExternalEvent(event: ExternalEvent): number {
    const now = this.#now();
    let concerned = 0;
    for (const watch of this.#deps.store.recover()) {
      if (watch.mode !== "declarative") continue;
      let spec: WatchProbeSpec;
      try {
        const machine = machineOfWatch(watch);
        if (machine.mode !== "declarative") continue;
        spec = machine.probe;
      } catch {
        continue;
      }
      const matches =
        event.source === "github_pr"
          ? spec.adapter === "github_pr" &&
            spec.repo.toLowerCase() === event.repo.toLowerCase() &&
            spec.number === event.number
          : spec.adapter === "http" && spec.url === event.url;
      if (matches && this.#deps.store.dueNow(watch.id, now)) concerned++;
    }
    if (concerned > 0) void this.tick();
    return concerned;
  }

  /**
   * Something in eta moved: the event watches it may concern are checked now (in a microtask, so
   * whoever said so has finished its own write first). Returns how many it concerns.
   */
  ingestEvent(event: EtaEvent): number {
    const now = this.#now();
    let concerned = 0;
    for (const watch of this.#deps.store.recover()) {
      if (watch.mode !== "event") continue;
      let condition;
      try {
        condition = eventWatchOf(watch.spec).condition;
      } catch {
        continue;
      }
      const matches =
        event.kind === "group_message"
          ? condition.kind === "reply" &&
            condition.group?.conversationId === event.conversationId
          : (condition.kind === "task_status" &&
              condition.taskId === event.taskId) ||
            (condition.kind === "subtasks_done" &&
              watch.ownerKind === "task" &&
              (watch.taskId === event.parentId ||
                watch.taskId === event.taskId));
      if (matches && this.#deps.store.dueNow(watch.id, now)) concerned++;
    }
    if (concerned > 0) queueMicrotask(() => void this.tick());
    return concerned;
  }

  #arm(): void {
    if (!this.#running) return;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    const next = this.#deps.store.nextDueAt();
    if (next === undefined) return;
    const delay = Math.min(MAX_SLEEP_MS, Math.max(0, next - this.#now()));
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.tick();
    }, delay);
    this.#timer.unref?.();
  }

  /** End a watch; the winner of the compare-and-set tells the owner handler. */
  #end(
    watch: WatchRecord,
    end: WatchEnding["end"],
    patch: Parameters<WatchStore["finish"]>[2],
  ): void {
    const done = this.#deps.store.finish(watch.id, end, patch);
    if (done === undefined) return;
    const handler = this.#deps.handlers?.[done.ownerKind] ?? this.#deps.ended;
    if (handler === undefined) return;
    try {
      handler({ watch: done, end });
    } catch (error) {
      this.#deps.warn(
        `[eta] watch ${watch.id} ended, but its ${done.ownerKind} owner could not be told: ${messageOf(error)}`,
      );
    }
  }

  /** One check of one watch. */
  async #check(due: WatchRecord): Promise<void> {
    const { store } = this.#deps;
    // Read again: what `due` read may have ended or moved since.
    const watch = store.get(due.id);
    if (watch === undefined || watch.status !== "active") return;
    const deadReason = this.#deps.isAlive?.(watch);
    if (deadReason !== undefined) {
      store.finish(watch.id, "cancelled", { lastError: deadReason });
      return;
    }
    const now = this.#now();
    if (watch.mode === "timer") {
      if (watch.nextCheckAt > now && watch.expiresAt > now) return;
      this.#end(watch, "woken", timerFiredPatch(watch, now, HISTORY_KEPT));
      return;
    }
    if (watch.expiresAt <= now) {
      this.#end(watch, "timed_out", {});
      return;
    }
    if (watch.nextCheckAt > now) return;
    if (watch.mode === "event") {
      this.#checkEvent(watch);
      return;
    }
    let machine: WatchMachine | EsmWatchMachine;
    try {
      machine = machineOfWatch(watch);
    } catch (error) {
      this.#end(watch, "failed", { lastError: messageOf(error) });
      return;
    }
    if (machine.mode === "esm") {
      const tick = await runWatchRealm(
        machine,
        watch.currentState,
        watch.vars,
        (spec, options) =>
          this.#deps.probe(spec, watch.machineId, {
            signal: options.signal ?? new AbortController().signal,
          }),
        {
          now,
          asyncTimeoutMs: this.#deps.probeTimeoutMs,
          ...(this.#deps.board === undefined
            ? {}
            : { board: this.#deps.board }),
        },
      );
      const at = this.#now();
      const next = (interval: number) =>
        Math.min(at + interval, watch.expiresAt);
      if (!tick.ok) {
        const failures = watch.consecutiveFailures + 1;
        const here = machine.states[watch.currentState];
        const backoffMs = watchProbeBackoffMs(
          here?.intervalMs ?? 60_000,
          failures,
          this.#deps.backoffMaxMs,
        );
        const patch = {
          consecutiveFailures: failures,
          lastError: tick.error,
          lastEffects: tick.effects,
          nextCheckAt: next(backoffMs),
        };
        if (failures >= machine.maxProbeFailures)
          this.#end(watch, "failed", patch);
        else store.checkpoint(watch.id, patch);
        return;
      }
      const history: WatchTransition[] = [
        ...watch.history,
        ...tick.moves.map((move) => ({ ...move, at })),
      ].slice(-HISTORY_KEPT);
      const nextSpec =
        machine.url === undefined &&
        tick.probedLink !== undefined &&
        (machine.probedLink?.url !== tick.probedLink.url ||
          machine.probedLink?.label !== tick.probedLink.label)
          ? { ...machine, probedLink: tick.probedLink }
          : undefined;
      const patch = {
        ...(nextSpec === undefined ? {} : { spec: nextSpec }),
        currentState: tick.state,
        phaseLabel: tick.phaseLabel,
        vars: tick.vars,
        history,
        lastEffects: tick.effects,
        ...(Object.hasOwn(tick, "extract")
          ? { lastResult: fitWatchExtract(tick.extract) }
          : {}),
        lastError: null,
        consecutiveFailures: 0,
        nextCheckAt: next(tick.intervalMs),
      };
      if (tick.wake) this.#end(watch, "woken", patch);
      else store.checkpoint(watch.id, patch);
      return;
    }
    const result = await this.#probe(machine.probe, watch.machineId);
    const at = this.#now();
    const decision = decideWatch(
      machine,
      watch.currentState,
      result,
      watch.consecutiveFailures,
      this.#deps.backoffMaxMs,
    );
    const lastEffects = [effectOf(result)];
    const next = (interval: number) => Math.min(at + interval, watch.expiresAt);
    if (decision.kind === "probe_failed") {
      const patch = {
        consecutiveFailures: decision.failures,
        lastError: decision.error,
        lastEffects,
        nextCheckAt: next(decision.intervalMs),
      };
      if (decision.exhausted) this.#end(watch, "failed", patch);
      else store.checkpoint(watch.id, patch);
      return;
    }
    const history: WatchTransition[] = [
      ...watch.history,
      ...decision.moves.map((move) => ({ ...move, at })),
    ].slice(-HISTORY_KEPT);
    const patch = {
      currentState: decision.state,
      phaseLabel: decision.phaseLabel,
      history,
      lastEffects,
      lastResult: result as unknown as Record<string, unknown>,
      lastError: null,
      consecutiveFailures: 0,
      nextCheckAt: next(decision.intervalMs),
    };
    if (decision.wake) this.#end(watch, "woken", patch);
    else store.checkpoint(watch.id, patch);
  }

  /**
   * One check of an event watch: read the board, wake when met. Nothing polls it: until an event
   * brings it due again, its next check is its expiry.
   */
  #checkEvent(watch: WatchRecord): void {
    const at = this.#now();
    let check: EventCheck;
    try {
      if (this.#deps.checkEvent === undefined)
        throw new Error("this host does not keep event watches");
      check = this.#deps.checkEvent(watch);
    } catch (error) {
      this.#end(watch, "failed", { lastError: messageOf(error) });
      return;
    }
    if (check.kind === "gone") {
      this.#end(watch, "failed", { lastError: check.error });
      return;
    }
    const lastResult = { data: check.seen };
    if (!check.holds) {
      this.#deps.store.checkpoint(watch.id, {
        phaseLabel: check.label,
        lastResult,
        nextCheckAt: watch.expiresAt,
      });
      return;
    }
    this.#end(watch, "woken", metPatch(watch, check, at, HISTORY_KEPT));
  }

  /** One probe, with a deadline of its own; it never throws. */
  async #probe(
    spec: WatchProbeSpec,
    machineId: string | null,
  ): Promise<WatchProbeResult> {
    const limit = this.#deps.probeTimeoutMs ?? WATCH_PROBE_TIMEOUT_MS;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<WatchProbeResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort(new Error("the probe ran out of time"));
        resolve(
          failed(spec, `the probe did not answer within ${limit} ms`, true),
        );
      }, limit);
    });
    try {
      return await Promise.race([
        this.#deps
          .probe(spec, machineId, { signal: controller.signal })
          .catch((error: unknown) => failed(spec, messageOf(error), false)),
        deadline,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** A probe that got no answer, in the adapters' shape. */
function failed(
  spec: WatchProbeSpec,
  error: string,
  timedOut: boolean,
): WatchProbeResult {
  const base = { ok: false, truncated: false, elapsedMs: 0, error, timedOut };
  return spec.adapter === "github_pr"
    ? { ...base, adapter: "github_pr", via: "api", data: null }
    : { ...base, adapter: "http", data: null };
}
