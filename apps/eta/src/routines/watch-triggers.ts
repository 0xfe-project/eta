/**
 * Built-in 0-token ESM watch `TriggerProvider` (`provider = "watch"`).
 *
 * - Runs a user/agent-supplied ESM `check(ctx)` script inside the isolated `watch-realm` sandbox
 *   (`"eta:watch"` only, exporting read-only `{ board, github, http, ctx }` and NEVER `eta`) on a
 *   configurable `intervalMs` with `"repeat"` (default) or `"once"` mode and persisted `vars`
 *   (`<= 16 KiB`) in `SettingStore` (`watch.trigger.<routineId>`).
 * - Zero LLM tokens on 0-match ticks: when `check(ctx)` returns `{ trigger: false }`, no event is
 *   emitted to `TriggerHub` and Captain is never woken.
 * - Direct payload injection: when `check(ctx)` returns `{ trigger: true, payload }`, emits an
 *   event into `TriggerHub` so `PromptTriggerBatch` injects `payload` directly into the Routine's
 *   prompt context.
 * - Pre-save / pre-enable gate: `validate()` checks script syntax, `"eta:watch"` import allowlist,
 *   `vars` size, and executes one read-only dry-run probe before saving or enabling the trigger.
 */
import type {
  RoutineTrigger,
  TriggerCatalogItem,
  TriggerProviderStatus,
  WatchTriggerRepeatMode,
} from "@eta/client-contracts";
import type { SettingStore } from "../settings/store";
import type { WatchBoardAdapter } from "../tasks/watch-realm";
import type { WatchProbe } from "../tasks/watch-tree";
import type {
  TriggerProvider,
  TriggerProviderHost,
  TriggerProvisionResult,
} from "./triggers";
import { createHash } from "node:crypto";
import {
  WATCH_TRIGGER_PROVIDER,
  WATCH_TRIGGER_SLUG,
  WATCH_TRIGGER_SOURCE,
} from "@eta/client-contracts";
import pLimit from "p-limit";
import {
  dryRunRoutineWatch,
  runRoutineWatchRealm,
  validateWatchScript,
  validateWatchVars,
  WATCH_REALM_ASYNC_TIMEOUT_MS,
  WATCH_REALM_MAX_CALLS,
  WATCH_REALM_SYNC_TIMEOUT_MS,
} from "../tasks/watch-realm";
import { WATCH_MIN_INTERVAL_MS } from "../tasks/watch-tree";

const WATCH_SOURCE_NAME = "Watch Script (ESM)";
const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = WATCH_MIN_INTERVAL_MS;
const MAX_INTERVAL_MS = 7 * 24 * 60 * 60_000;
const MAX_WATCH_SCRIPT_BYTES = 32 * 1024;
const MAX_SLEEP_MS = 60_000;
const DEFAULT_BACKOFF_MAX_MS = 6 * 60 * 60_000;
const CHECK_CONCURRENCY = 4;
const SETTING_KEY_PREFIX = "watch.trigger.";

const ALLOWED_CONFIG_KEYS = new Set(["script", "intervalMs", "mode", "vars"]);

export interface WatchTriggerProviderOptions {
  settings: SettingStore;
  board: WatchBoardAdapter;
  probe: WatchProbe;
  now?: (() => number) | undefined;
  timer?: boolean | undefined;
  syncTimeoutMs?: number | undefined;
  asyncTimeoutMs?: number | undefined;
  maxCalls?: number | undefined;
  backoffBaseMs?: number | undefined;
  backoffMaxMs?: number | undefined;
  warn?: ((message: string) => void) | undefined;
}

export interface WatchPollSnapshot {
  nextPollAt: number;
  consecutiveFailures: number;
  lastError: string | null;
}

interface ParsedWatchConfig {
  script: string;
  intervalMs: number;
  mode: WatchTriggerRepeatMode;
  initialVars: Record<string, unknown>;
  persistedConfig: Record<string, unknown>;
  fingerprint: string;
}

interface PersistedWatchState {
  configFingerprint: string;
  seeded: boolean;
  vars: Record<string, unknown>;
  lastCheckedAt: number;
  lastTriggeredAt: number | null;
  firedCount: number;
  completedOnce: boolean;
}

interface ArmedWatchRoutine {
  routineId: string;
  instanceId: string;
  key: string;
  config: ParsedWatchConfig;
  intervalMs: number;
  nextPollAt: number;
  consecutiveFailures: number;
  lastError: string | null;
  generation: number;
}

const WATCH_CATALOG_ITEM: TriggerCatalogItem = {
  provider: WATCH_TRIGGER_PROVIDER,
  source: WATCH_TRIGGER_SOURCE,
  sourceName: WATCH_SOURCE_NAME,
  trigger: WATCH_TRIGGER_SLUG,
  name: "ESM watch condition met",
  description:
    "Runs a read-only ESM check(ctx) script on an interval with zero LLM tokens; triggers the routine with the matched payload only when check(ctx) returns { trigger: true }.",
  instructions:
    'Export check({ vars, now }) returning { trigger: false, vars? } (0 tokens) or { trigger: true, payload, vars?, eventId? }. Allowed import: "eta:watch" ({ board, github, http }).',
  modes: [],
  configSchema: {
    type: "object",
    required: ["script"],
    properties: {
      script: {
        type: "string",
        format: "textarea",
        title: "Check script (ESM)",
        description:
          'ESM source exporting check(ctx) using only "eta:watch" imports.',
        examples: [
          'import { board } from "eta:watch";\nexport default async function check({ now }) {\n  const tasks = await board.listTasks({ status: "in_review" });\n  const matched = tasks.filter((t) => now - t.updatedAt > 2 * 86_400_000);\n  return matched.length ? { trigger: true, payload: { tasks: matched } } : { trigger: false };\n}',
        ],
      },
      intervalMs: {
        type: "integer",
        title: "Check interval (ms)",
        description:
          "How often to run check(ctx) in milliseconds (15000 to 604800000, default 60000).",
        default: DEFAULT_INTERVAL_MS,
        minimum: MIN_INTERVAL_MS,
        maximum: MAX_INTERVAL_MS,
        examples: [60000],
      },
      mode: {
        type: "string",
        title: "Trigger mode",
        description:
          "Whether to keep checking on subsequent intervals or stop after the first match.",
        enum: ["repeat", "once"],
        enumNames: ["Repeat on every match", "Fire once then stop"],
        default: "repeat",
      },
      vars: {
        type: "object",
        title: "Initial vars (JSON)",
        description:
          "Optional initial JSON object passed as ctx.vars and persisted across checks (up to 16 KiB).",
      },
    },
  },
  payloadSchema: {
    type: "object",
    additionalProperties: true,
  },
  accounts: [],
};

export class WatchTriggerProvider implements TriggerProvider {
  readonly id = WATCH_TRIGGER_PROVIDER;

  readonly #settings: SettingStore;
  readonly #board: WatchBoardAdapter;
  readonly #probe: WatchProbe;
  readonly #now: () => number;
  readonly #timed: boolean;
  readonly #syncTimeoutMs: number;
  readonly #asyncTimeoutMs: number;
  readonly #maxCalls: number;
  readonly #backoffBaseMs: number | undefined;
  readonly #backoffMaxMs: number | undefined;
  readonly #warn: (message: string) => void;
  readonly #checkLimit = pLimit(CHECK_CONCURRENCY);

  #host: TriggerProviderHost | undefined;
  #started = false;
  #stopped = false;
  #stopController = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #generation = 0;

  readonly #armed = new Map<string, ArmedWatchRoutine>();
  readonly #inFlightRoutines = new Set<string>();
  readonly #inFlightPromises = new Set<Promise<void>>();

  constructor(options: WatchTriggerProviderOptions) {
    this.#settings = options.settings;
    this.#board = options.board;
    this.#probe = options.probe;
    this.#now = options.now ?? Date.now;
    this.#timed = options.timer ?? true;
    this.#syncTimeoutMs = options.syncTimeoutMs ?? WATCH_REALM_SYNC_TIMEOUT_MS;
    this.#asyncTimeoutMs =
      options.asyncTimeoutMs ?? WATCH_REALM_ASYNC_TIMEOUT_MS;
    this.#maxCalls = options.maxCalls ?? WATCH_REALM_MAX_CALLS;
    this.#backoffBaseMs = options.backoffBaseMs;
    this.#backoffMaxMs = options.backoffMaxMs;
    this.#warn = options.warn ?? ((message) => console.warn(message));
  }

  status(): TriggerProviderStatus {
    return { provider: this.id, status: "ready" };
  }

  /** Current in-memory poll schedule and error state for one routine (for diagnostics/tests). */
  pollState(routineId: string): WatchPollSnapshot | undefined {
    const armed = this.#armed.get(routineId);
    if (armed === undefined) return undefined;
    return {
      nextPollAt: armed.nextPollAt,
      consecutiveFailures: armed.consecutiveFailures,
      lastError: armed.lastError,
    };
  }

  async listTriggers(filter?: {
    source?: string;
    query?: string;
    refresh?: boolean;
  }): Promise<TriggerCatalogItem[]> {
    const sourceFilter = filter?.source?.trim();
    if (
      sourceFilter !== undefined &&
      sourceFilter !== "" &&
      sourceFilter !== WATCH_TRIGGER_SOURCE
    ) {
      return [];
    }
    const query = filter?.query?.trim().toLowerCase();
    if (query !== undefined && query !== "") {
      const haystack = [
        WATCH_CATALOG_ITEM.provider,
        WATCH_CATALOG_ITEM.source,
        WATCH_CATALOG_ITEM.sourceName,
        WATCH_CATALOG_ITEM.trigger,
        WATCH_CATALOG_ITEM.name,
        WATCH_CATALOG_ITEM.description,
      ]
        .join("\n")
        .toLowerCase();
      if (!haystack.includes(query)) return [];
    }
    return [WATCH_CATALOG_ITEM];
  }

  /**
   * Validates script syntax, `"eta:watch"` import allowlist, `vars` cap, and runs one read-only
   * dry-run probe without mutating persisted state or emitting events.
   */
  async validate(input: {
    trigger: RoutineTrigger;
    routineId?: string | undefined;
    enabled: boolean;
  }): Promise<void> {
    const config = parseWatchTriggerConfig(input.trigger);
    const existing =
      input.routineId === undefined
        ? undefined
        : this.#readState(input.routineId);
    const startVars =
      existing !== undefined &&
      existing.seeded &&
      existing.configFingerprint === config.fingerprint
        ? existing.vars
        : config.initialVars;
    await this.#dryRunOrThrow(config, startVars, input.routineId);
  }

  async provision(input: {
    routineId: string;
    trigger: RoutineTrigger;
    enabled: boolean;
    existingInstanceId: string | null;
    prevalidated?: boolean | undefined;
  }): Promise<TriggerProvisionResult> {
    const config = parseWatchTriggerConfig(input.trigger);
    const existing = this.#readState(input.routineId);
    const sameConfig =
      input.existingInstanceId !== null &&
      existing !== undefined &&
      existing.seeded &&
      existing.configFingerprint === config.fingerprint;
    const startVars = sameConfig ? existing.vars : config.initialVars;

    if (!input.prevalidated) {
      try {
        await this.#dryRunOrThrow(config, startVars, input.routineId);
      } catch (error) {
        this.#host?.onTriggerChecked?.(input.routineId, this.#now());
        throw error;
      }
    }

    const checkedAt = this.#now();
    this.#writeState(input.routineId, {
      configFingerprint: config.fingerprint,
      seeded: true,
      vars: startVars,
      lastCheckedAt: checkedAt,
      lastTriggeredAt: sameConfig ? existing.lastTriggeredAt : null,
      firedCount: sameConfig ? existing.firedCount : 0,
      completedOnce: false,
    });

    const instanceId = instanceIdOf(input.routineId);
    this.#armed.delete(input.routineId);
    this.syncBindings();
    return {
      instanceId,
      accountId: null,
      mode: input.trigger.mode ?? null,
      pollingIntervalMinutes: input.trigger.pollingIntervalMinutes ?? null,
      fallbackReason: null,
      active: input.enabled,
      config: config.persistedConfig,
      lastCheckedAt: checkedAt,
    };
  }

  async setEnabled(instanceId: string, enabled: boolean): Promise<void> {
    const routineId = routineIdOf(instanceId);
    if (routineId === null) return;
    if (!enabled) {
      this.#armed.delete(routineId);
      this.#scheduleTimer();
      return;
    }
    const state = this.#readState(routineId);
    if (state === undefined || !state.seeded) {
      throw new Error("Watch trigger state is missing; re-provisioning");
    }
    if (state.completedOnce) {
      this.#writeState(routineId, { ...state, completedOnce: false });
    }
    const armed = this.#armed.get(routineId);
    if (armed !== undefined) {
      armed.consecutiveFailures = 0;
      armed.lastError = null;
      armed.nextPollAt = nextPollTime(
        state.lastCheckedAt,
        armed.intervalMs,
        this.#now(),
      );
    }
    this.syncBindings();
  }

  async deleteInstance(instanceId: string): Promise<void> {
    const routineId = routineIdOf(instanceId);
    if (routineId === null) return;
    this.#settings.delete(settingKey(routineId));
    this.#armed.delete(routineId);
    this.#inFlightRoutines.delete(routineId);
    this.#scheduleTimer();
  }

  start(host: TriggerProviderHost): void {
    this.#host = host;
    this.#stopped = false;
    this.#started = true;
    this.#stopController = new AbortController();
    this.syncBindings();
  }

  syncBindings(): void {
    if (!this.#started || this.#stopped) return;
    const now = this.#now();
    const bindings = this.#host?.bindings() ?? [];
    const live = new Set<string>();

    for (const binding of bindings) {
      if (
        binding.trigger.provider !== this.id ||
        !binding.enabled ||
        binding.instanceId === null
      ) {
        continue;
      }
      let config: ParsedWatchConfig;
      try {
        config = parseWatchTriggerConfig(binding.trigger);
      } catch (error) {
        this.#warn(
          `[eta] watch binding ${binding.routineId} has invalid config: ${errorMessage(error)}`,
        );
        continue;
      }

      const persisted = this.#readState(binding.routineId);
      const sameConfig =
        persisted !== undefined &&
        persisted.seeded &&
        persisted.configFingerprint === config.fingerprint;
      if (sameConfig && config.mode === "once" && persisted.completedOnce) {
        continue;
      }

      live.add(binding.routineId);
      const key = JSON.stringify([
        binding.instanceId,
        config.fingerprint,
        config.intervalMs,
      ]);
      const existing = this.#armed.get(binding.routineId);
      if (existing !== undefined && existing.key === key) continue;

      const lastCheckedAt = sameConfig ? persisted.lastCheckedAt : undefined;
      this.#armed.set(binding.routineId, {
        routineId: binding.routineId,
        instanceId: binding.instanceId,
        key,
        config,
        intervalMs: config.intervalMs,
        nextPollAt: nextPollTime(lastCheckedAt, config.intervalMs, now),
        consecutiveFailures: 0,
        lastError: null,
        generation: ++this.#generation,
      });
    }

    for (const routineId of this.#armed.keys()) {
      if (!live.has(routineId)) this.#armed.delete(routineId);
    }
    this.#scheduleTimer(now);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#started = false;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#stopController.abort(new Error("Watch trigger provider stopped"));
    await Promise.allSettled([...this.#inFlightPromises]);
    this.#armed.clear();
    this.#inFlightRoutines.clear();
  }

  /** Evaluates any due watch triggers once and re-arms the timer. */
  async tick(): Promise<void> {
    if (!this.#started || this.#stopped) return;
    const now = this.#now();
    const due: ArmedWatchRoutine[] = [];
    for (const armed of this.#armed.values()) {
      if (
        armed.nextPollAt <= now &&
        !this.#inFlightRoutines.has(armed.routineId)
      ) {
        due.push(armed);
      }
    }
    if (due.length > 0) {
      await Promise.allSettled(
        due.map((entry) => {
          this.#inFlightRoutines.add(entry.routineId);
          const task = this.#checkLimit(() => this.#checkOne(entry)).finally(
            () => {
              this.#inFlightRoutines.delete(entry.routineId);
              this.#inFlightPromises.delete(task);
            },
          );
          this.#inFlightPromises.add(task);
          return task;
        }),
      );
    }
    if (!this.#stopped && this.#started) this.#scheduleTimer();
  }

  async #dryRunOrThrow(
    config: ParsedWatchConfig,
    vars: Record<string, unknown>,
    routineId?: string,
  ): Promise<void> {
    const dryRun = await dryRunRoutineWatch(
      {
        script: config.script,
        vars,
        maxScriptBytes: MAX_WATCH_SCRIPT_BYTES,
      },
      this.#probe,
      {
        board: this.#board,
        now: this.#now(),
        ...(routineId === undefined ? {} : { routineId }),
        syncTimeoutMs: this.#syncTimeoutMs,
        asyncTimeoutMs: this.#asyncTimeoutMs,
        maxCalls: this.#maxCalls,
        signal: this.#stopController.signal,
      },
    );
    if (!dryRun.ok) {
      throw new Error(dryRun.errors.map((item) => item.message).join("; "));
    }
  }

  async #checkOne(entry: ArmedWatchRoutine): Promise<void> {
    const { routineId, generation, config, intervalMs } = entry;
    if (this.#stopped || !this.#isCurrent(routineId, generation)) return;

    const persisted = this.#readState(routineId);
    const sameConfig =
      persisted !== undefined &&
      persisted.seeded &&
      persisted.configFingerprint === config.fingerprint;
    const startVars = sameConfig ? persisted.vars : config.initialVars;

    try {
      const tick = await runRoutineWatchRealm(
        config.script,
        startVars,
        this.#probe,
        {
          board: this.#board,
          now: this.#now(),
          routineId,
          dryRun: false,
          syncTimeoutMs: this.#syncTimeoutMs,
          asyncTimeoutMs: this.#asyncTimeoutMs,
          maxCalls: this.#maxCalls,
          signal: this.#stopController.signal,
        },
      );
      if (this.#stopped || this.#stopController.signal.aborted) return;
      if (!this.#isCurrent(routineId, generation)) return;

      const at = this.#now();
      if (!tick.ok) {
        entry.consecutiveFailures += 1;
        entry.lastError = tick.error;
        entry.nextPollAt =
          at +
          backoffDelayMs(
            entry.consecutiveFailures,
            intervalMs,
            this.#backoffBaseMs,
            this.#backoffMaxMs,
          );
        this.#warn(
          `[eta] watch check failed for routine ${routineId}: ${tick.error}`,
        );
        this.#host?.onTriggerChecked?.(routineId, at);
        this.#host?.onTriggerError?.(routineId, tick.error);
        return;
      }

      entry.consecutiveFailures = 0;
      entry.lastError = null;
      this.#host?.onTriggerRecovered?.(routineId);
      this.#host?.onTriggerChecked?.(routineId, at);

      if (!tick.trigger) {
        this.#writeState(routineId, {
          configFingerprint: config.fingerprint,
          seeded: true,
          vars: tick.vars,
          lastCheckedAt: at,
          lastTriggeredAt: sameConfig ? persisted.lastTriggeredAt : null,
          firedCount: sameConfig ? persisted.firedCount : 0,
          completedOnce: false,
        });
        entry.nextPollAt = at + intervalMs;
        return;
      }

      const nextFiredCount = (sameConfig ? persisted.firedCount : 0) + 1;
      const eventId =
        tick.eventId ??
        defaultWatchEventId(routineId, at, tick.payload, nextFiredCount);
      const isOnce = config.mode === "once";

      this.#writeState(routineId, {
        configFingerprint: config.fingerprint,
        seeded: true,
        vars: tick.vars,
        lastCheckedAt: at,
        lastTriggeredAt: at,
        firedCount: nextFiredCount,
        completedOnce: isOnce,
      });

      if (isOnce) {
        this.#armed.delete(routineId);
      } else {
        entry.nextPollAt = at + intervalMs;
      }

      this.#host?.onEvent({
        provider: WATCH_TRIGGER_PROVIDER,
        instanceId: entry.instanceId,
        routineId,
        triggerSlug: WATCH_TRIGGER_SLUG,
        source: WATCH_TRIGGER_SOURCE,
        accountId: null,
        eventId,
        occurredAt: at,
        payload: tick.payload ?? {},
      });
    } catch (error) {
      if (this.#stopped || this.#stopController.signal.aborted) return;
      if (!this.#isCurrent(routineId, generation)) return;
      const at = this.#now();
      const message = errorMessage(error);
      entry.consecutiveFailures += 1;
      entry.lastError = message;
      entry.nextPollAt =
        at +
        backoffDelayMs(
          entry.consecutiveFailures,
          intervalMs,
          this.#backoffBaseMs,
          this.#backoffMaxMs,
        );
      this.#warn(
        `[eta] watch check failed for routine ${routineId}: ${message}`,
      );
      this.#host?.onTriggerChecked?.(routineId, at);
      this.#host?.onTriggerError?.(routineId, message);
    }
  }

  #isCurrent(routineId: string, generation: number): boolean {
    return this.#armed.get(routineId)?.generation === generation;
  }

  #scheduleTimer(now = this.#now()): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (!this.#started || this.#stopped || !this.#timed) return;

    let soonest = Infinity;
    for (const armed of this.#armed.values()) {
      if (this.#inFlightRoutines.has(armed.routineId)) continue;
      if (armed.nextPollAt < soonest) soonest = armed.nextPollAt;
    }
    if (!Number.isFinite(soonest)) return;

    const wait = Math.min(MAX_SLEEP_MS, Math.max(1, soonest - now));
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.tick().catch((error: unknown) => {
        this.#warn(`[eta] watch polling loop failed: ${errorMessage(error)}`);
        this.#scheduleTimer();
      });
    }, wait);
    this.#timer.unref?.();
  }

  #readState(routineId: string): PersistedWatchState | undefined {
    const raw = this.#settings.get(settingKey(routineId));
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return undefined;
    }
    const parsed = raw as Partial<PersistedWatchState>;
    if (
      typeof parsed.configFingerprint !== "string" ||
      typeof parsed.seeded !== "boolean" ||
      typeof parsed.vars !== "object" ||
      parsed.vars === null ||
      Array.isArray(parsed.vars) ||
      typeof parsed.lastCheckedAt !== "number"
    ) {
      return undefined;
    }
    return {
      configFingerprint: parsed.configFingerprint,
      seeded: parsed.seeded,
      vars: parsed.vars,
      lastCheckedAt: parsed.lastCheckedAt,
      lastTriggeredAt:
        typeof parsed.lastTriggeredAt === "number"
          ? parsed.lastTriggeredAt
          : null,
      firedCount:
        typeof parsed.firedCount === "number" &&
        Number.isSafeInteger(parsed.firedCount)
          ? parsed.firedCount
          : 0,
      completedOnce: parsed.completedOnce === true,
    };
  }

  #writeState(routineId: string, state: PersistedWatchState): void {
    this.#settings.set(settingKey(routineId), state);
  }
}

function parseWatchTriggerConfig(trigger: RoutineTrigger): ParsedWatchConfig {
  const triggerSlug = trigger.trigger.trim();
  if (triggerSlug !== WATCH_TRIGGER_SLUG) {
    throw new Error(
      `Unsupported watch trigger "${trigger.trigger}" (expected "${WATCH_TRIGGER_SLUG}")`,
    );
  }
  const source = trigger.source.trim();
  if (source !== WATCH_TRIGGER_SOURCE) {
    throw new Error(
      `Unsupported source "${trigger.source}" for watch trigger (expected "${WATCH_TRIGGER_SOURCE}")`,
    );
  }
  if (trigger.mode === "webhook") {
    throw new Error("watch triggers do not support webhook delivery mode");
  }
  if (
    trigger.accountId !== undefined &&
    trigger.accountId !== null &&
    trigger.accountId.trim() !== ""
  ) {
    throw new Error("watch triggers do not use connected accounts");
  }

  const rawConfig = trigger.config;
  if (
    typeof rawConfig !== "object" ||
    rawConfig === null ||
    Array.isArray(rawConfig)
  ) {
    throw new Error("watch trigger config must be an object");
  }

  for (const key of Object.keys(rawConfig)) {
    if (!ALLOWED_CONFIG_KEYS.has(key)) {
      throw new Error(`Unknown config field "${key}" for watch trigger`);
    }
  }

  const scriptCheck = validateWatchScript(rawConfig.script, {
    maxBytes: MAX_WATCH_SCRIPT_BYTES,
  });
  if (!scriptCheck.ok) {
    throw new Error(scriptCheck.message);
  }

  let intervalMs = DEFAULT_INTERVAL_MS;
  if (rawConfig.intervalMs !== undefined && rawConfig.intervalMs !== null) {
    if (
      typeof rawConfig.intervalMs !== "number" ||
      !Number.isSafeInteger(rawConfig.intervalMs) ||
      rawConfig.intervalMs < MIN_INTERVAL_MS ||
      rawConfig.intervalMs > MAX_INTERVAL_MS
    ) {
      throw new Error(
        `watch trigger intervalMs must be an integer between ${MIN_INTERVAL_MS} and ${MAX_INTERVAL_MS}`,
      );
    }
    intervalMs = rawConfig.intervalMs;
  } else if (
    trigger.pollingIntervalMinutes !== undefined &&
    trigger.pollingIntervalMinutes !== null
  ) {
    const fromMinutes = trigger.pollingIntervalMinutes * 60_000;
    if (
      !Number.isSafeInteger(fromMinutes) ||
      fromMinutes < MIN_INTERVAL_MS ||
      fromMinutes > MAX_INTERVAL_MS
    ) {
      throw new Error(
        `watch trigger pollingIntervalMinutes must resolve to ${MIN_INTERVAL_MS}..${MAX_INTERVAL_MS} ms`,
      );
    }
    intervalMs = fromMinutes;
  }

  let mode: WatchTriggerRepeatMode = "repeat";
  if (rawConfig.mode !== undefined && rawConfig.mode !== null) {
    if (rawConfig.mode !== "repeat" && rawConfig.mode !== "once") {
      throw new Error('watch trigger config.mode must be "repeat" or "once"');
    }
    mode = rawConfig.mode;
  }

  let initialVars: Record<string, unknown> = {};
  let hasInitialVars = false;
  if (rawConfig.vars !== undefined && rawConfig.vars !== null) {
    const checkedVars = validateWatchVars(rawConfig.vars);
    if (!checkedVars.ok) {
      throw new Error(checkedVars.message);
    }
    initialVars = checkedVars.vars;
    hasInitialVars = true;
  }

  const persistedConfig: Record<string, unknown> = {
    script: scriptCheck.script,
    intervalMs,
    mode,
    ...(hasInitialVars ? { vars: initialVars } : {}),
  };
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        script: scriptCheck.script,
        mode,
        initialVars,
      }),
    )
    .digest("hex");

  return {
    script: scriptCheck.script,
    intervalMs,
    mode,
    initialVars,
    persistedConfig,
    fingerprint,
  };
}

function defaultWatchEventId(
  routineId: string,
  checkedAt: number,
  payload: unknown,
  firedCount: number,
): string {
  const digest = createHash("sha256")
    .update(
      JSON.stringify({
        routineId,
        checkedAt,
        firedCount,
        payload: payload ?? null,
      }),
    )
    .digest("hex")
    .slice(0, 24);
  return `watch:${routineId}:${firedCount}:${digest}`;
}

function nextPollTime(
  lastCheckedAt: number | undefined,
  intervalMs: number,
  now: number,
): number {
  if (lastCheckedAt === undefined || !Number.isFinite(lastCheckedAt)) {
    return now + intervalMs;
  }
  const clamped = Math.min(lastCheckedAt, now);
  return Math.max(now, clamped + intervalMs);
}

function backoffDelayMs(
  failures: number,
  intervalMs: number,
  baseOverride?: number,
  maxOverride?: number,
): number {
  const base = baseOverride ?? intervalMs * 2;
  const max = maxOverride ?? Math.max(intervalMs, DEFAULT_BACKOFF_MAX_MS);
  const scaled = base * 2 ** Math.max(0, failures - 1);
  return Math.min(max, Math.max(1, scaled));
}

function settingKey(routineId: string): string {
  return `${SETTING_KEY_PREFIX}${routineId}`;
}

function instanceIdOf(routineId: string): string {
  return `${WATCH_TRIGGER_PROVIDER}:${routineId}`;
}

function routineIdOf(instanceId: string): string | null {
  const prefix = `${WATCH_TRIGGER_PROVIDER}:`;
  if (!instanceId.startsWith(prefix)) return null;
  const id = instanceId.slice(prefix.length).trim();
  return id === "" ? null : id;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
