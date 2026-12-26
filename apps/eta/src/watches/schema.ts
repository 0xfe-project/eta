/**
 * The `watch` `wait_for` (conversations) and `wait_external` (tasks) advertise to whatever runtime calls it: MCP `tools/list` shows it
 * verbatim, and the harness compiles it to check a call before the tool body runs.
 *
 * The shape lives here, once, built from the very constants the validators check against
 * ({@link ./tree.ts}, {@link ./realm.ts}, {@link ./event.ts}, {@link ./timer.ts}): the limits, the
 * state-name and path patterns, the statuses. The field names are asserted against the validators'
 * own key lists by `test/watch-schema.test.ts`, which also drives a table of watches through both
 * this schema and the validators.
 *
 * Some rules are deliberately left to the validators, because JSON Schema cannot state them; they
 * are written into the descriptions, so a caller reads them before it is refused:
 *
 * - `initial` must name one of the states, and must not itself be a state with `wake: true`.
 * - A state with `wake: true` must be reachable from `initial` through `on`, and every `to` must
 *   name a state; an `esm` watch must have at least one state with `wake: true`.
 * - The sizes: a script's bytes of UTF-8, a handoff's and a label's characters, `vars` as stored
 *   JSON. A JSON Schema `maxLength` counts code points, the validators count UTF-16 units or bytes,
 *   so a cap written here would let through what the validator refuses (a script of CJK comments, a
 *   handoff of emoji). The caps are in the descriptions instead, and `test/watch-schema.test.ts`
 *   holds a row for each.
 * - That a probe `url` is one a URL parser accepts, that a script parses, that the conditions nest
 *   no deeper and have no more parts than the validator allows, and that an event's `task` and
 *   `from` name something that exists.
 */
import type { TProperties, TSchema } from "typebox";
import { Type } from "typebox";
import {
  EVENT_MAX_HANDOFF,
  EVENT_REPLY_CONDITION_KEYS,
  EVENT_SUBTASKS_DONE_CONDITION_KEYS,
  EVENT_TASK_STATUS_CONDITION_KEYS,
  EVENT_TASK_STATUSES,
  EVENT_WATCH_KEYS,
} from "./event";
import { ESM_MAX_SCRIPT_BYTES, ESM_STATE_KEYS, ESM_WATCH_KEYS } from "./realm";
import { WATCH_CHECKPOINT_CAP } from "./store";
import { TIMER_MAX_HANDOFF, TIMER_WATCH_KEYS } from "./timer";
import {
  WATCH_MACHINE_KEYS,
  WATCH_MAX_CONDITION_DEPTH,
  WATCH_MAX_CONDITION_NODES,
  WATCH_MAX_HANDOFF,
  WATCH_MAX_LABEL,
  WATCH_MAX_PERSISTED_TIMEOUT_MS,
  WATCH_MAX_PROBE_FAILURES,
  WATCH_MAX_STATES,
  WATCH_MAX_TIMEOUT_MS,
  WATCH_MAX_TRANSITIONS,
  WATCH_MIN_INTERVAL_MS,
  WATCH_OPERATORS,
  WATCH_PATH,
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

const ref = (name: string): Schema => ({ $ref: `#/$defs/${name}` });

const label: Schema = {
  type: "string",
  description: `What this is called in the watch's history and on the wait card; at most ${WATCH_MAX_LABEL} characters (an emoji counts as two), which the validator checks`,
};

const intervalMs: Schema = {
  type: "integer",
  minimum: WATCH_MIN_INTERVAL_MS,
  maximum: WATCH_MAX_PERSISTED_TIMEOUT_MS,
  description: `The wait before the next check while the watch is in this state: at least ${WATCH_MIN_INTERVAL_MS} ms, 60000 by default, and no longer than the watch itself may last. It belongs to the state, never to the watch itself.`,
};

const handoff = (max: number): Schema => ({
  type: "string",
  description: `What the woken run is told to do next; at most ${max} characters (an emoji counts as two), which the validator checks`,
});

const timeoutMs = (required: boolean): Schema => ({
  type: "integer",
  minimum: 1,
  maximum: WATCH_MAX_PERSISTED_TIMEOUT_MS,
  description: required
    ? `How long the watch may wait in all, in ms: required here, at most ${WATCH_MAX_TIMEOUT_MS} (24 h).`
    : `How long the watch may wait in all, in ms: at most ${WATCH_MAX_TIMEOUT_MS} (24 h; ${WATCH_MAX_PERSISTED_TIMEOUT_MS} for Captain); the owner's default applies when it is left out.`,
});

const onTimeout: Schema = {
  enum: ["wake", "block"],
  description:
    'What a timeout does: "wake" wakes the owner and says the watch ran out (the default), "block" parks the task for the user instead.',
};

const maxProbeFailures: Schema = {
  type: "integer",
  minimum: 1,
  maximum: WATCH_MAX_PROBE_FAILURES,
  description: `Failed probes in a row before the watch fails (default 3, at most ${WATCH_MAX_PROBE_FAILURES}).`,
};

const initial: Schema = {
  type: "string",
  description:
    "The name of the state the watch starts in. It must be one of the names in `states`, and that state must not have `wake: true` (a watch may not start awake).",
};

const states = (stateRef: string, what: string): Schema => ({
  type: "object",
  propertyNames: { pattern: WATCH_STATE_NAME.source },
  additionalProperties: ref(stateRef),
  minProperties: 1,
  maxProperties: WATCH_MAX_STATES,
  description: `The states, by name: ${what} At least one state must have \`wake: true\`, and it must be reachable from \`initial\`.`,
});

// ---- Conditions and their operands ----------------------------------------------------------

/** A list written out: it holds only literals (and lists of them), never `{ path }`-style values. */
const literalList: Schema = {
  type: "array",
  items: {
    anyOf: [
      { type: "null" },
      { type: "boolean" },
      { type: "string" },
      { type: "number" },
      ref("literalList"),
    ],
  },
};

const pathValue: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["path"],
  properties: {
    path: {
      type: "string",
      pattern: WATCH_PATH.source,
      description:
        'A place in the probe\'s result, as a dotted path: "data.summary.fail", "data.checks.0.name"',
    },
  },
};

const itemValue: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["item"],
  properties: {
    item: {
      type: "string",
      pattern: WATCH_PATH.source,
      description:
        "A place in the element some, every or count is looking at; only meaningful inside their condition",
    },
  },
};

const countValue = (operandRef: string): Schema => ({
  type: "object",
  additionalProperties: false,
  required: ["count"],
  properties: {
    count: {
      type: "array",
      minItems: 1,
      maxItems: 2,
      prefixItems: [ref(operandRef), ref("conditionInItem")],
      items: false,
      description:
        "[list] is how many elements there are; [list, condition] is how many elements match it",
    },
  },
});

const operand = (inItem: boolean): Schema => ({
  anyOf: [
    { type: "null" },
    { type: "boolean" },
    { type: "string" },
    { type: "number" },
    ref("literalList"),
    pathValue,
    ...(inItem ? [itemValue] : []),
    countValue(inItem ? "operandInItem" : "operand"),
  ],
});

/** What `gt` and `lt` may compare: numbers or strings, never null, true/false or lists. */
const comparable = (inItem: boolean): Schema => ({
  anyOf: [
    { type: "number" },
    { type: "string" },
    pathValue,
    ...(inItem ? [itemValue] : []),
    countValue(inItem ? "operandInItem" : "operand"),
  ],
});

const oneOperator = (name: string, value: Schema): Schema => ({
  type: "object",
  additionalProperties: false,
  required: [name],
  properties: { [name]: value },
});

const condition = (inItem: boolean): Schema => {
  const value = ref(inItem ? "operandInItem" : "operand");
  const order = ref(inItem ? "comparableInItem" : "comparable");
  const where = ref(inItem ? "conditionInItem" : "condition");
  const two = (items: Schema): Schema => ({
    type: "array",
    minItems: 2,
    maxItems: 2,
    items,
  });
  return {
    oneOf: [
      ...["eq", "ne", "in", "contains"].map((name) =>
        oneOperator(name, two(value)),
      ),
      ...["gt", "lt"].map((name) => oneOperator(name, two(order))),
      ...["some", "every"].map((name) =>
        oneOperator(name, {
          type: "array",
          minItems: 2,
          maxItems: 2,
          prefixItems: [value, ref("conditionInItem")],
          items: false,
          description:
            '[list, condition]; the condition reads each element with { "item": path }',
        }),
      ),
      ...["and", "or"].map((name) =>
        oneOperator(name, { type: "array", minItems: 1, items: where }),
      ),
      oneOperator("not", where),
    ],
    description: `A condition is exactly one operator: { "<op>": arguments }, op one of ${WATCH_OPERATORS.filter((name) => name !== "count").join(" ")}. An operand is a literal, { "path": "data.summary.fail" }, { "item": path } (inside some, every or count) or { "count": [list, condition?] }. It nests no deeper than ${WATCH_MAX_CONDITION_DEPTH}, and a machine's conditions have at most ${WATCH_MAX_CONDITION_NODES} parts in all (the validator checks).`,
  };
};

const probe: Schema = {
  oneOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["adapter", "repo", "number"],
      properties: {
        adapter: { const: "github_pr" },
        repo: {
          type: "string",
          pattern: WATCH_REPO.source,
          description: '"owner/name"',
        },
        number: {
          type: "integer",
          minimum: 1,
          maximum: Number.MAX_SAFE_INTEGER,
          description: "The pull request number: a whole number",
        },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["adapter", "url"],
      properties: {
        adapter: { const: "http" },
        url: {
          type: "string",
          minLength: 1,
          description:
            "The http(s) address one GET reads; it must be one a URL parser accepts (http: or https:), which the validator checks",
        },
      },
    },
  ],
  description:
    'The one read-only check the watch makes: { "adapter": "github_pr", "repo": "owner/name", "number": 12 } or { "adapter": "http", "url": "https://…" }',
};

const transition: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["to"],
  properties: {
    when: {
      ...ref("condition"),
      description: "When this move is taken; absent means always",
    },
    to: {
      type: "string",
      description:
        "The state this moves to; it must be one of the names in `states`",
    },
    label,
  },
  description: "Tried in order; the first whose `when` holds is taken",
};

const declarativeState: Schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    label,
    intervalMs,
    wake: {
      type: "boolean",
      description:
        "Reaching this state ends the watch and wakes the owner. A wake state has no transitions.",
    },
    on: {
      type: "array",
      maxItems: WATCH_MAX_TRANSITIONS,
      items: ref("transition"),
    },
  },
  // A wake state ends the watch, so it has no transitions.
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
    wake: {
      type: "boolean",
      description: "Reaching this state ends the watch and wakes the owner.",
    },
  },
};

// ---- The four modes -------------------------------------------------------------------------

const timerVariant = (options: WatchSchemaOptions): Schema => ({
  type: "object",
  additionalProperties: false,
  properties: {
    mode: { const: "timer" },
    kind: {
      const: "timer",
      description: 'The same as `mode: "timer"`; either one is enough',
    },
    delaySeconds: {
      type: "number",
      exclusiveMinimum: 0,
      maximum: WATCH_MAX_PERSISTED_TIMEOUT_MS / 1000,
      description: `How many seconds from now to wake (at most ${WATCH_MAX_TIMEOUT_MS / 1000}, the owner's cap); exactly one of delaySeconds or wakeAt`,
    },
    wakeAt: {
      type: ["number", "string"],
      description:
        "When to wake, as epoch ms or an ISO-8601 timestamp in the future; exactly one of delaySeconds or wakeAt",
    },
    handoff: handoff(TIMER_MAX_HANDOFF),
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
    states: states(
      "state",
      "each has `label`, `intervalMs`, `wake` and `on` (its transitions).",
    ),
    handoff: handoff(WATCH_MAX_HANDOFF),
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
      description: `ESM source exporting \`default async function check({ state, vars, now })\`; it may import only "eta:watch" (github.pr, http.get, board). It must parse, and take at most ${ESM_MAX_SCRIPT_BYTES} bytes of UTF-8 (fewer characters when they are not ASCII): the validator checks both.`,
    },
    initial,
    states: states(
      "esmState",
      "each has `label`, `intervalMs` and `wake` (the script moves the watch itself).",
    ),
    vars: {
      type: "object",
      additionalProperties: true,
      description: `The vars the first check starts with: any plain JSON object, kept across ticks; at most ${WATCH_CHECKPOINT_CAP} bytes as JSON, which the validator checks`,
    },
    handoff: handoff(WATCH_MAX_HANDOFF),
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
            from: {
              type: ["string", "null"],
              pattern: "\\S",
              description:
                '"user" or the name of an agent; left out, anyone but you',
            },
            since: {
              type: ["number", "string", "null"],
              description:
                "Only replies at or after this time (epoch ms or ISO-8601)",
            },
          },
          description: `Keys: ${EVENT_REPLY_CONDITION_KEYS.join(", ")}`,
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
              description:
                'The task\'s number (12 or "#12") or id; it must name a task on the board, and a task cannot wait on its own status (the validator checks)',
            },
            status: { enum: [...EVENT_TASK_STATUSES] },
          },
          description: `Keys: ${EVENT_TASK_STATUS_CONDITION_KEYS.join(", ")}`,
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind"],
          properties: { kind: { const: "subtasks_done" } },
          description: `Keys: ${EVENT_SUBTASKS_DONE_CONDITION_KEYS.join(", ")}; only inside a task session`,
        },
      ],
      description:
        'What on eta\'s own board ends the wait: { "kind": "reply", "from"? }, { "kind": "task_status", "task", "status" } or { "kind": "subtasks_done" }',
    },
    handoff: handoff(EVENT_MAX_HANDOFF),
    timeoutMs: timeoutMs(options.timeoutRequired),
    onTimeout,
  },
});

/** The advertised `watch`: a union on `mode`, built from the validators' own limits. */
function watchSchemaFor(options: WatchSchemaOptions): TSchema {
  const schema: Schema = {
    $defs: {
      literalList,
      operand: operand(false),
      operandInItem: operand(true),
      comparable: comparable(false),
      comparableInItem: comparable(true),
      condition: condition(false),
      conditionInItem: condition(true),
      transition,
      state: declarativeState,
      esmState,
    },
    oneOf: [
      timerVariant(options),
      declarativeVariant(options),
      esmVariant(options),
      eventVariant(options),
    ],
    description:
      "The watch: exactly one of " +
      '{ mode: "timer", kind?: "timer", delaySeconds | wakeAt, handoff? }, ' +
      '{ mode: "declarative", probe, initial, states, handoff?, timeoutMs?, onTimeout?, maxProbeFailures? }, ' +
      '{ mode: "esm", script, initial, states, vars?, handoff?, timeoutMs?, onTimeout?, maxProbeFailures? } or ' +
      '{ mode: "event", condition, handoff?, timeoutMs?, onTimeout? }. ' +
      "The rules this schema cannot check: `initial` must name one of the states and must not be a state with " +
      "`wake: true`; and a state with `wake: true` must be reachable from `initial` through `on` (every `to` " +
      "must name a state; an esm watch must have at least one `wake: true` state). " +
      `What else only the validator can check: the sizes (a script of at most ${ESM_MAX_SCRIPT_BYTES} bytes of UTF-8, a handoff of ${WATCH_MAX_HANDOFF} characters, a label of ${WATCH_MAX_LABEL}, vars of ${WATCH_CHECKPOINT_CAP} bytes as JSON), ` +
      `that a probe \`url\` parses as http(s) and a script parses, that the conditions nest no deeper than ${WATCH_MAX_CONDITION_DEPTH} or have more than ${WATCH_MAX_CONDITION_NODES} parts, ` +
      "and that an event's `task` and `from` name something that exists. " +
      `\`intervalMs\` (at least ${WATCH_MIN_INTERVAL_MS}) belongs to a state, not to the watch.`,
  };
  return Type.Unsafe<WatchInput>(schema as never);
}

/**
 * Put a watch inside a complete tool-parameters document.
 *
 * Local `$ref`s are resolved from the document root, not from the object that contains them. Keep
 * the strict watch union inline for callers, but move its definitions beside the tool's top-level
 * `properties` so providers receive valid JSON Schema after serialization.
 */
export function watchToolParameters<Properties extends TProperties>(
  properties: Properties,
  watch: TSchema,
) {
  const { $defs, ...inlineWatch } = watch as Schema;
  if ($defs === undefined) throw new Error("watch schema has no definitions");
  return Type.Object(
    { ...properties, watch: Type.Unsafe<WatchInput>(inlineWatch as never) },
    { $defs },
  );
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
