/**
 * First-class one-shot `timer` watches (#1213, Automations PR 5/6): wake an owner once after
 * `delaySeconds` or at `wakeAt` without inventing a dummy HTTP/ESM poll.
 *
 * Timers reuse `task_watch` with `mode = "timer"`, `next_check_at = wakeAt`, and
 * `expires_at = wakeAt`. The scheduler handles `mode === "timer"` before the `expiresAt` timeout
 * branch so a due timer always finishes as `woken` (never silently `timed_out`).
 */
import type { WatchTransition } from "./store";

export const TIMER_WAITING = "waiting";
const TIMER_FIRED = "fired";
/** The most a timer watch's handoff may take. */
export const TIMER_MAX_HANDOFF = 4000;
const MAX_HANDOFF = TIMER_MAX_HANDOFF;

/** The fields a timer watch may have; a task's timer may also say what a timeout does. */
export const TIMER_WATCH_KEYS = [
  "mode",
  "kind",
  "delaySeconds",
  "wakeAt",
  "handoff",
] as const;

export interface TimerWatch {
  mode: "timer";
  kind: "timer";
  delaySeconds?: number;
  wakeAt: number;
  delayMs: number;
  handoff: string;
}

export interface TimerWatchIssue {
  path: string;
  message: string;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `input` requests a one-shot timer watch. */
export const isTimerWatchInput = (input: unknown): boolean =>
  isObject(input) && (input.mode === "timer" || input.kind === "timer");

/** Static validation for `{ mode: "timer", kind?: "timer", delaySeconds?, wakeAt?, handoff? }`. */
export function validateTimerWatch(
  input: unknown,
  options: { now: number; maxTimeoutMs: number; allowOnTimeout?: boolean },
): { ok: true; watch: TimerWatch } | { ok: false; errors: TimerWatchIssue[] } {
  const errors: TimerWatchIssue[] = [];
  const fail = (path: string, message: string) =>
    errors.push({ path, message });
  if (!isObject(input)) {
    return {
      ok: false,
      errors: [{ path: "", message: "a watch is a JSON object" }],
    };
  }
  const allowed: readonly string[] =
    options.allowOnTimeout === true
      ? [...TIMER_WATCH_KEYS, "onTimeout"]
      : TIMER_WATCH_KEYS;
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) {
      fail(
        key,
        `unknown field "${key}"; expected one of ${allowed.join(", ")}`,
      );
    }
  }
  if (input.mode !== undefined && input.mode !== "timer") {
    fail("mode", 'must be "timer"');
  }
  if (input.kind !== undefined && input.kind !== "timer") {
    fail("kind", 'must be "timer"');
  }
  if (input.mode !== "timer" && input.kind !== "timer") {
    fail("mode", 'must be "timer"');
  }

  let handoff = "";
  if (input.handoff !== undefined) {
    if (typeof input.handoff !== "string") {
      fail("handoff", "must be a string");
    } else if (input.handoff.length > MAX_HANDOFF) {
      fail("handoff", `must be at most ${MAX_HANDOFF} characters`);
    } else {
      handoff = input.handoff;
    }
  }

  if (
    options.allowOnTimeout === true &&
    input.onTimeout !== undefined &&
    input.onTimeout !== "wake" &&
    input.onTimeout !== "block"
  ) {
    fail("onTimeout", 'must be "wake" or "block"');
  }

  const hasDelay = input.delaySeconds !== undefined;
  const hasWakeAt = input.wakeAt !== undefined;
  const maxHours = Math.round(options.maxTimeoutMs / 3_600_000);
  const maxSeconds = Math.round(options.maxTimeoutMs / 1000);

  let delaySeconds: number | undefined;
  let wakeAt = 0;
  let delayMs = 0;

  if (hasDelay && hasWakeAt) {
    fail("", "specify exactly one of delaySeconds or wakeAt, not both");
  } else if (!hasDelay && !hasWakeAt) {
    fail("", "specify either delaySeconds or wakeAt");
  } else if (hasDelay) {
    if (
      typeof input.delaySeconds !== "number" ||
      !Number.isFinite(input.delaySeconds)
    ) {
      fail("delaySeconds", "must be a finite number of seconds");
    } else if (input.delaySeconds <= 0) {
      fail("delaySeconds", "must be above 0");
    } else {
      const computed = Math.max(1, Math.round(input.delaySeconds * 1000));
      if (computed > options.maxTimeoutMs) {
        fail(
          "delaySeconds",
          `${input.delaySeconds}s (${computed} ms) exceeds maximum of ${maxHours} hours (${maxSeconds}s)`,
        );
      } else {
        delaySeconds = input.delaySeconds;
        delayMs = computed;
        wakeAt = options.now + delayMs;
      }
    }
  } else {
    const raw = input.wakeAt;
    const parsed =
      typeof raw === "number"
        ? raw
        : typeof raw === "string" && raw.trim() !== ""
          ? Date.parse(raw.trim())
          : Number.NaN;
    if (!Number.isFinite(parsed)) {
      fail("wakeAt", "must be an epoch-ms number or ISO-8601 timestamp string");
    } else if (parsed <= options.now) {
      fail("wakeAt", "must be in the future");
    } else {
      const computed = Math.round(parsed - options.now);
      if (computed > options.maxTimeoutMs) {
        fail(
          "wakeAt",
          `is more than ${maxHours} hours (${maxSeconds}s) in the future`,
        );
      } else {
        wakeAt = Math.round(parsed);
        delayMs = computed;
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    watch: {
      mode: "timer",
      kind: "timer",
      ...(delaySeconds === undefined ? {} : { delaySeconds }),
      wakeAt,
      delayMs,
      handoff,
    },
  };
}

/** Checkpoint patch recorded when a due timer finishes as `woken`. */
export function timerFiredPatch(
  watch: {
    currentState: string;
    nextCheckAt: number;
    history: WatchTransition[];
  },
  at: number,
  kept = 50,
): {
  currentState: string;
  phaseLabel: string;
  history: WatchTransition[];
  lastResult: Json;
  lastError: null;
} {
  return {
    currentState: TIMER_FIRED,
    phaseLabel: "timer elapsed",
    history: [
      ...watch.history,
      { from: watch.currentState, to: TIMER_FIRED, label: "timer elapsed", at },
    ].slice(-kept),
    lastResult: {
      data: { kind: "timer", wakeAt: watch.nextCheckAt, firedAt: at },
    },
    lastError: null,
  };
}
