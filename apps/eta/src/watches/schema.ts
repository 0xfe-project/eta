/**
 * Compact advertised JSON Schema for `wait_for` (conversations) and `wait_external` (tasks).
 *
 * The advertised schema intentionally stays small (~2–3 KB) with zero `$defs` / recursive ASTs:
 * it gives models the 4-mode top-level shape and required keys while delegating deep condition
 * expressions, graph reachability, UTF-8/UTF-16 size caps, URL/script parsing, and board lookups
 * to the runtime validators ({@link ./tree.ts}, {@link ./realm.ts}, {@link ./event.ts},
 * {@link ./timer.ts}). When a call fails validation, {@link watchFormatHint} returns concise
 * mode-specific syntax guidance on demand.
 */
import type { TSchema } from "typebox";
import { Type } from "typebox";
import { EVENT_TASK_STATUSES, EVENT_WATCH_KEYS } from "./event";
import { ESM_STATE_KEYS, ESM_WATCH_KEYS } from "./realm";
import { TIMER_WATCH_KEYS } from "./timer";
import {
  WATCH_MACHINE_KEYS,
  WATCH_MAX_PERSISTED_TIMEOUT_MS,
  WATCH_MAX_PROBE_FAILURES,
  WATCH_MAX_STATES,
  WATCH_MAX_TRANSITIONS,
  WATCH_MIN_INTERVAL_MS,
  WATCH_REPO,
  WATCH_STATE_KEYS,
  WATCH_STATE_NAME,
  WATCH_TRANSITION_KEYS,
} from "./tree";

/** What a caller sends as `watch`; the validators decide what it means, this only types it. */
type WatchInput = Record<string, unknown>;

type Schema = Record<string, unknown>;

interface WatchSchemaOptions {
  /**
   * Whether a machine must say how long it may wait. A task's must (it has no default to fall back
   * on); a conversation's may leave it out (2 h in a group, 6 h for Captain).
   */
  timeoutRequired: boolean;
  /** Whether a timer may say what a timeout does: a task's may, a conversation's may not. */
  timerOnTimeout: boolean;
}

const label: Schema = { type: "string" };

const intervalMs: Schema = {
  type: "integer",
  minimum: WATCH_MIN_INTERVAL_MS,
  maximum: WATCH_MAX_PERSISTED_TIMEOUT_MS,
};

const handoff: Schema = { type: "string" };

const timeoutMs = (_required: boolean): Schema => ({
  type: "integer",
  minimum: 1,
  maximum: WATCH_MAX_PERSISTED_TIMEOUT_MS,
});

const onTimeout: Schema = { enum: ["wake", "block"] };

const maxProbeFailures: Schema = {
  type: "integer",
  minimum: 1,
  maximum: WATCH_MAX_PROBE_FAILURES,
};

const initial: Schema = { type: "string" };

const probe: Schema = {
  description:
    "github_pr data: state, mergeable, summary.{pass,fail,pending,total}, checks[]; http data: status, body",
  oneOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["adapter", "repo", "number"],
      properties: {
        adapter: { const: "github_pr" },
        repo: { type: "string", pattern: WATCH_REPO.source },
        number: {
          type: "integer",
          minimum: 1,
          maximum: Number.MAX_SAFE_INTEGER,
        },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["adapter", "url"],
      properties: {
        adapter: { const: "http" },
        url: { type: "string", minLength: 1 },
      },
    },
  ],
};

const transition: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["to"],
  properties: {
    when: {
      type: "object",
      additionalProperties: true,
      description:
        'One op: {eq|ne|in|contains:[op,op]}, {gt|lt:[cmp,cmp]}, {some|every:[list,cond]}, {and|or:[cond...]}, {not:cond}; op=literal|{path:"data..."}|{item:"..."}|{count:[list,cond?]}',
    },
    to: { type: "string" },
    label,
  },
};

const declarativeState: Schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    label,
    intervalMs,
    wake: { type: "boolean" },
    on: {
      type: "array",
      maxItems: WATCH_MAX_TRANSITIONS,
      items: transition,
    },
  },
  oneOf: [
    {
      required: ["wake"],
      properties: { wake: { const: true }, on: { maxItems: 0 } },
    },
    { properties: { wake: { const: false } } },
  ],
};

const esmState: Schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    label,
    intervalMs,
    wake: { type: "boolean" },
  },
};

const states = (stateSchema: Schema): Schema => ({
  type: "object",
  propertyNames: { pattern: WATCH_STATE_NAME.source },
  additionalProperties: stateSchema,
  minProperties: 1,
  maxProperties: WATCH_MAX_STATES,
});

// ---- The four modes -------------------------------------------------------------------------

const timerVariant = (options: WatchSchemaOptions): Schema => ({
  type: "object",
  additionalProperties: false,
  properties: {
    mode: { const: "timer" },
    kind: { const: "timer" },
    delaySeconds: {
      type: "number",
      exclusiveMinimum: 0,
      maximum: WATCH_MAX_PERSISTED_TIMEOUT_MS / 1000,
    },
    wakeAt: { type: ["number", "string"] },
    handoff,
    ...(options.timerOnTimeout ? { onTimeout } : {}),
  },
  anyOf: [{ required: ["mode"] }, { required: ["kind"] }],
  oneOf: [{ required: ["delaySeconds"] }, { required: ["wakeAt"] }],
});

const declarativeVariant = (options: WatchSchemaOptions): Schema => ({
  type: "object",
  additionalProperties: false,
  required: [
    "mode",
    "probe",
    "initial",
    "states",
    ...(options.timeoutRequired ? ["timeoutMs"] : []),
  ],
  properties: {
    mode: { const: "declarative" },
    probe,
    initial,
    states: states(declarativeState),
    handoff,
    timeoutMs: timeoutMs(options.timeoutRequired),
    onTimeout,
    maxProbeFailures,
  },
});

const esmVariant = (options: WatchSchemaOptions): Schema => ({
  type: "object",
  additionalProperties: false,
  required: [
    "mode",
    "script",
    "initial",
    "states",
    ...(options.timeoutRequired ? ["timeoutMs"] : []),
  ],
  properties: {
    mode: { const: "esm" },
    script: {
      type: "string",
      pattern: "\\S",
      description:
        'ESM: export default async function check({state,vars,now}) -> {to,label?,vars?}; import "eta:watch" (github.pr, http.get, board)',
    },
    initial,
    states: states(esmState),
    vars: { type: "object", additionalProperties: true },
    handoff,
    timeoutMs: timeoutMs(options.timeoutRequired),
    onTimeout,
    maxProbeFailures,
  },
});

const eventVariant = (options: WatchSchemaOptions): Schema => ({
  type: "object",
  additionalProperties: false,
  required: [
    "mode",
    "condition",
    ...(options.timeoutRequired ? ["timeoutMs"] : []),
  ],
  properties: {
    mode: { const: "event" },
    condition: {
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["kind"],
          properties: {
            kind: { const: "reply" },
            from: { type: ["string", "null"], pattern: "\\S" },
            since: { type: ["number", "string", "null"] },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "task", "status"],
          properties: {
            kind: { const: "task_status" },
            task: {
              type: ["string", "integer"],
              pattern: "\\S",
              maximum: Number.MAX_SAFE_INTEGER,
            },
            status: { enum: [...EVENT_TASK_STATUSES] },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind"],
          properties: { kind: { const: "subtasks_done" } },
        },
      ],
    },
    handoff,
    timeoutMs: timeoutMs(options.timeoutRequired),
    onTimeout,
  },
});

/** The advertised `watch`: a compact union on `mode`, keeping tool schemas small. */
function watchSchemaFor(options: WatchSchemaOptions): TSchema {
  const schema: Schema = {
    oneOf: [
      timerVariant(options),
      declarativeVariant(options),
      esmVariant(options),
      eventVariant(options),
    ],
    description:
      'Watch object: mode "timer" | "declarative" | "esm" | "event".',
  };
  return Type.Unsafe<WatchInput>(schema as never);
}

/**
 * Concise mode-specific syntax guidance appended only when a watch call fails validation,
 * so models do not pay thousands of tokens of grammar prose on every turn.
 */
export function watchFormatHint(watch: unknown): string {
  const raw =
    typeof watch === "object" && watch !== null && !Array.isArray(watch)
      ? (watch as Record<string, unknown>)
      : undefined;
  const mode =
    typeof raw?.mode === "string"
      ? raw.mode
      : raw?.kind === "timer"
        ? "timer"
        : undefined;

  switch (mode) {
    case "timer":
      return (
        "Expected timer shape: " +
        '{ mode: "timer", delaySeconds: 600, handoff?: "..." } or { mode: "timer", wakeAt: "2026-01-01T00:00:00Z", handoff?: "..." } ' +
        "(pass exactly one of positive delaySeconds or future wakeAt)."
      );
    case "declarative":
      return (
        "Expected declarative shape: " +
        '{ mode: "declarative", probe: { adapter: "github_pr", repo: "o/r", number: 12 } | { adapter: "http", url: "https://..." }, ' +
        'initial: "running", states: { running: { label?: "...", intervalMs?: 60000, on: [{ when?: <cond>, to: "done" }] }, done: { wake: true } }, handoff?: "..." }.\n' +
        "Condition ops: eq/ne/in/contains ([op, op]), gt/lt ([num|str|path, ...]), some/every ([list, condOnItem]), and/or ([cond...]), not (cond). " +
        'Operands: literal | { path: "data.summary.fail" } | { item: "bucket" } (inside some/every/count) | { count: [list, cond?] }.'
      );
    case "esm":
      return (
        "Expected esm shape: " +
        '{ mode: "esm", script: "import { http } from \\"eta:watch\\"; export default async function check({ state, vars, now }) { return { to: \\"done\\" }; }", ' +
        'initial: "running", states: { running: { intervalMs?: 60000 }, done: { wake: true } }, vars?: {}, handoff?: "..." } ' +
        '(only "eta:watch" imports allowed: github.pr, http.get, board; <=65536 UTF-8 bytes; at least one wake:true state).'
      );
    case "event":
      return (
        "Expected event shape: " +
        '{ mode: "event", condition: { kind: "reply", from?: "user" | "<agent>" } | { kind: "task_status", task: 12, status: "done"|"in_review"|"blocked"|"ended" } | { kind: "subtasks_done" }, handoff?: "..." }.'
      );
    default:
      return (
        'Watch modes: "timer" ({ delaySeconds | wakeAt }), ' +
        '"declarative" ({ probe, initial, states }), ' +
        '"esm" ({ script, initial, states, vars? }), or ' +
        '"event" ({ condition }).'
      );
  }
}

/** What a conversation's `wait_for` takes: timeouts and probe failures have defaults there. */
export const conversationWatchSchema = watchSchemaFor({
  timeoutRequired: false,
  timerOnTimeout: false,
});

/** What a task's `wait_external` takes: it must say how long it waits, and its timer may say what a timeout does. */
export const taskWatchSchema = watchSchemaFor({
  timeoutRequired: true,
  timerOnTimeout: true,
});

/** The field names each mode may carry, as the validators list them (what the tests compare to). */
export const WATCH_SCHEMA_KEYS = {
  declarative: WATCH_MACHINE_KEYS,
  declarativeState: WATCH_STATE_KEYS,
  transition: WATCH_TRANSITION_KEYS,
  esm: ESM_WATCH_KEYS,
  esmState: ESM_STATE_KEYS,
  event: EVENT_WATCH_KEYS,
  timer: TIMER_WATCH_KEYS,
} as const;
