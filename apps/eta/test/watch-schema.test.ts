/**
 * The `watch` `wait_external` advertises, and the validators that check it (#1262).
 *
 * Three things are pinned here:
 *
 * 1. The advertised schema is built from the validators' own limits and key lists, so the two
 *    cannot drift: every mode's properties are the keys its validator allows.
 * 2. A table of watches goes through both the schema and the validators. The schema may never be
 *    more permissive than the validators, except for the rules JSON Schema cannot state, which are
 *    named on the row (`semantic`). Where the schema is deliberately stricter (`stricter`) it says
 *    why, and the validator's own answer is asserted so the row cannot rot.
 * 3. No tool may advertise a free-form object parameter again: an object-typed parameter with no
 *    `properties` (and no union of them) fails the suite.
 */
import type { ProvidersView } from "@eta/client-contracts";
import type { Server } from "node:http";
import type { TSchema } from "typebox";
import { createServer } from "node:http";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { createOarRuntimes } from "@eta/runtime-oar";
import { Compile } from "typebox/compile";
import { afterEach, describe, expect, it } from "vitest";
import { validateEventWatch } from "../src/watches/event";
import { validateEsmWatchMachine } from "../src/watches/realm";
import {
  conversationWatchSchema,
  taskWatchSchema,
  WATCH_SCHEMA_KEYS,
} from "../src/watches/schema";
import { validateTimerWatch } from "../src/watches/timer";
import { validateWatchMachine } from "../src/watches/tree";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

// ---- The two schemas, as the harness compiles them -------------------------------------------

const conversation = Compile(conversationWatchSchema);
const task = Compile(taskWatchSchema);

const asRecord = (value: unknown): Record<string, unknown> =>
  value as Record<string, unknown>;

const rootOf = (schema: TSchema) =>
  asRecord(schema) as {
    oneOf: Record<string, unknown>[];
    $defs: Record<string, Record<string, unknown>>;
  };

const variantOf = (schema: TSchema, mode: string): Record<string, unknown> => {
  const found = rootOf(schema).oneOf.find((variant) => {
    const properties = asRecord(asRecord(variant).properties);
    const modeOf = (value: unknown): unknown =>
      value === undefined ? undefined : asRecord(value).const;
    return modeOf(properties.mode) === mode || modeOf(properties.kind) === mode;
  });
  if (found === undefined) throw new Error(`no ${mode} variant`);
  return found;
};

const propertiesOf = (schema: unknown): string[] =>
  Object.keys(asRecord(asRecord(schema).properties)).sort();

/** Local JSON Schema references are resolved from the complete serialized parameters document. */
function unresolvedLocalReferences(schema: unknown): string[] {
  const root = JSON.parse(JSON.stringify(schema)) as unknown;
  const unresolved: string[] = [];
  const resolves = (reference: string): boolean => {
    let value = root;
    for (const encoded of reference.slice(2).split("/")) {
      const key = encoded.replaceAll("~1", "/").replaceAll("~0", "~");
      if (typeof value !== "object" || value === null || !(key in value))
        return false;
      value = asRecord(value)[key];
    }
    return true;
  };
  const walk = (node: unknown, at: string): void => {
    if (Array.isArray(node))
      return node.forEach((item, index) => walk(item, `${at}[${index}]`));
    if (typeof node !== "object" || node === null) return;
    const record = asRecord(node);
    if (
      typeof record.$ref === "string" &&
      record.$ref.startsWith("#/") &&
      !resolves(record.$ref)
    )
      unresolved.push(`${at}: ${record.$ref}`);
    for (const [key, value] of Object.entries(record))
      walk(value, `${at}.${key}`);
  };
  walk(root, "$parameters");
  return unresolved;
}

// ---- What the validators say -----------------------------------------------------------------

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const MAX = 24 * HOUR;

/**
 * The board as production answers it: an agent only when it is there, a task only by a whole
 * number (`board.find` takes an id or `#?\d+`), and the waiting task itself under the name `self`.
 */
const board = (subtasks: number) => {
  const agent = (name: string) =>
    name === "Ada" || name === "a1" ? { id: "a1", name: "Ada" } : undefined;
  const byNumber = (ref: string) =>
    /^\d+$/.test(ref) ? { id: `t${ref}`, number: Number(ref) } : undefined;
  return {
    conversation: {
      taskId: null as string | null,
      agent,
      task: byNumber,
      subtasks: () => subtasks,
    },
    task: {
      taskId: "t-self",
      agent,
      task: (ref: string) =>
        ref === "self" ? { id: "t-self", number: 7 } : byNumber(ref),
      subtasks: () => subtasks,
    },
  };
};

/** What `wait_external` does with a watch before anything waits on it, for each owner. */
function validatorAccepts(
  watch: unknown,
  owner: "conversation" | "task",
  subtasks = 1,
) {
  if (typeof watch !== "object" || watch === null || Array.isArray(watch))
    return false;
  const raw = watch as Record<string, unknown>;
  if (raw.mode === "timer" || raw.kind === "timer")
    return validateTimerWatch(watch, {
      now: NOW,
      maxTimeoutMs: MAX,
      allowOnTimeout: owner === "task",
    }).ok;
  if (raw.mode === "event")
    return validateEventWatch(
      watch,
      board(subtasks)[owner],
      owner === "task"
        ? {}
        : {
            ownerKind: "conversation",
            conversationId: "c1",
            defaultTimeoutMs: 2 * HOUR,
            maxTimeoutMs: MAX,
          },
    ).ok;
  if (raw.mode === "esm")
    return validateEsmWatchMachine(
      watch,
      owner === "task" ? {} : { defaultTimeoutMs: 2 * HOUR, maxTimeoutMs: MAX },
    ).ok;
  return validateWatchMachine(
    watch,
    owner === "task" ? {} : { defaultTimeoutMs: 2 * HOUR, maxTimeoutMs: MAX },
  ).ok;
}

// ---- The table -------------------------------------------------------------------------------

const machine = (extra: Record<string, unknown> = {}) => ({
  mode: "declarative",
  probe: { adapter: "http", url: "https://example.test/status" },
  initial: "pending",
  states: {
    pending: {
      label: "Deploy queued",
      intervalMs: 15_000,
      on: [
        { when: { contains: [{ path: "data.body" }, "READY"] }, to: "ready" },
      ],
    },
    ready: { label: "Deploy ready", wake: true },
  },
  handoff: "Check the deploy.",
  timeoutMs: 3_600_000,
  ...extra,
});

const withStates = (states: Record<string, unknown>, extra = {}) =>
  machine({ states, ...extra });

/** A watch script that moves to `done`; the rows below pad it to a size. */
const SCRIPT =
  "export default async function check() { return { to: 'done' } }";
const encoder = new TextEncoder();

/** A script of exactly `bytes` bytes of UTF-8: the module, then a comment padded with `pad`. */
function scriptOfBytes(bytes: number, pad = "a"): string {
  const room = bytes - encoder.encode(SCRIPT).byteLength - 3;
  const script = `${SCRIPT}\n//${pad.repeat(Math.floor(room / encoder.encode(pad).byteLength))}`;
  const size = encoder.encode(script).byteLength;
  if (size !== bytes)
    throw new Error(`a script of ${bytes} bytes came out at ${size}`);
  return script;
}

/** 30064 characters that are 90064 bytes of UTF-8: under a character cap, over the byte one. */
const CJK_SCRIPT = `// ${"\u4E2D".repeat(30_000)}\n${SCRIPT}`;

/** A condition nested `depth` deep. */
function nested(depth: number): unknown {
  let node: unknown = { eq: [1, 1] };
  for (let i = 0; i < depth; i += 1) node = { not: node };
  return node;
}

interface Row {
  name: string;
  watch: unknown;
  /** A rule only the validator can check: the schema accepts it and the validator refuses. */
  semantic?: string;
  /** The schema refuses what the validator would take; the reason is asserted with it. */
  stricter?: string;
  /** Only meaningful for one owner. */
  owner?: "conversation" | "task";
  /** How many subtasks the waiting task has, for a row about that (1 unless it says). */
  subtasks?: number;
}

const ROWS: Row[] = [
  // -- declarative, accepted
  { name: "a declarative machine", watch: machine() },
  {
    name: "a github_pr probe",
    watch: machine({
      probe: { adapter: "github_pr", repo: "o/r", number: 12 },
    }),
  },
  {
    name: "every operator, used rightly",
    watch: withStates({
      pending: {
        on: [
          { when: { eq: [{ path: "data.state" }, "open"] }, to: "ready" },
          { when: { ne: [{ path: "data.state" }, "open"] }, to: "ready" },
          { when: { gt: [{ path: "data.summary.fail" }, 0] }, to: "ready" },
          { when: { lt: [{ path: "data.summary.pending" }, 1] }, to: "ready" },
          {
            when: { in: ["fail", [{ path: "data.checks.0.bucket" }]] },
            to: "ready",
          },
          {
            when: { contains: [{ path: "data.body" }, "READY"] },
            to: "ready",
          },
          {
            when: {
              some: [
                { path: "data.checks" },
                { eq: [{ item: "bucket" }, "fail"] },
              ],
            },
            to: "ready",
          },
          {
            when: {
              every: [
                { path: "data.checks" },
                { ne: [{ item: "bucket" }, "pending"] },
              ],
            },
            to: "ready",
          },
          {
            when: {
              and: [
                { eq: [1, 1] },
                { or: [{ eq: [1, 1] }, { not: { eq: [1, 2] } }] },
              ],
            },
            to: "ready",
          },
          {
            when: { gt: [{ count: [{ path: "data.checks" }] }, 0] },
            to: "ready",
          },
          {
            when: {
              gt: [
                {
                  count: [
                    { path: "data.checks" },
                    { eq: [{ item: "bucket" }, "fail"] },
                  ],
                },
                0,
              ],
            },
            to: "ready",
          },
        ],
      },
      ready: { wake: true },
    }),
  },
  {
    name: "a transition without `when`",
    watch: withStates({
      pending: { on: [{ to: "ready" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "a state that has no `on` of its own",
    watch: withStates({
      pending: { on: [{ to: "middle" }, { to: "ready" }] },
      middle: {},
      ready: { wake: true },
    }),
  },
  {
    name: "a transition label",
    watch: withStates({
      pending: { on: [{ to: "ready", label: "moved" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "a label of 101 emoji",
    watch: withStates({
      pending: { label: "\u{1F600}".repeat(101), on: [{ to: "ready" }] },
      ready: { wake: true },
    }),
    semantic:
      "a label is at most 200 characters as JavaScript counts them, so 101 emoji (202) is too many",
  },
  { name: "onTimeout block", watch: machine({ onTimeout: "block" }) },
  { name: "maxProbeFailures", watch: machine({ maxProbeFailures: 20 }) },
  {
    name: "the smallest interval",
    watch: withStates({
      pending: { intervalMs: 15_000, on: [{ to: "ready" }] },
      ready: { wake: true },
    }),
  },

  // -- declarative, refused by both
  { name: "a top-level intervalMs", watch: machine({ intervalMs: 15_000 }) },
  { name: "an unknown top-level field", watch: machine({ nope: 1 }) },
  {
    name: "an unknown state field",
    watch: withStates({ pending: { on: [], nope: 1 }, ready: { wake: true } }),
  },
  {
    name: "an unknown transition field",
    watch: withStates({
      pending: { on: [{ to: "ready", nope: 1 }] },
      ready: { wake: true },
    }),
  },
  { name: "states as a list", watch: machine({ states: [{ wake: true }] }) },
  { name: "states as a string", watch: machine({ states: "ready" }) },
  { name: "no states", watch: machine({ states: {} }) },
  {
    name: "a state that is not an object",
    watch: machine({ states: { pending: "wait", ready: { wake: true } } }),
  },
  {
    name: "a state name that is not a name",
    watch: machine({
      states: { "1bad": { on: [{ to: "ready" }] }, ready: { wake: true } },
    }),
  },
  {
    name: "an interval under 15 s",
    watch: withStates({
      pending: { intervalMs: 14_999, on: [{ to: "ready" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "an interval that is not a whole number",
    watch: withStates({
      pending: { intervalMs: 15_000.5, on: [{ to: "ready" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "wake that is not a boolean",
    watch: withStates({
      pending: { on: [{ to: "ready" }] },
      ready: { wake: "yes" },
    }),
  },
  {
    name: "a wake state with transitions",
    watch: withStates({
      pending: { on: [{ to: "ready" }] },
      ready: { wake: true, on: [{ to: "pending" }] },
    }),
  },
  {
    name: "too many transitions",
    watch: withStates({
      pending: { on: Array.from({ length: 17 }, () => ({ to: "ready" })) },
      ready: { wake: true },
    }),
  },
  {
    name: "a probe without an adapter",
    watch: machine({ probe: { url: "https://example.test" } }),
  },
  {
    name: "a probe adapter that is not one",
    watch: machine({ probe: { adapter: "ftp", url: "https://example.test" } }),
  },
  {
    name: "a repo that is not owner/name",
    watch: machine({ probe: { adapter: "github_pr", repo: "o r", number: 1 } }),
  },
  {
    name: "a pull request number under 1",
    watch: machine({ probe: { adapter: "github_pr", repo: "o/r", number: 0 } }),
  },
  {
    name: "a pull request number that is not whole",
    watch: machine({
      probe: { adapter: "github_pr", repo: "o/r", number: 1.5 },
    }),
  },
  {
    name: "a pull request number beyond a safe integer",
    watch: machine({
      probe: { adapter: "github_pr", repo: "o/r", number: 2 ** 53 },
    }),
  },
  {
    name: "a probe url with an uppercase scheme",
    watch: machine({ probe: { adapter: "http", url: "HTTPS://example.test" } }),
  },
  {
    name: "a probe url that is not http(s)",
    watch: machine({ probe: { adapter: "http", url: "ftp://example.test" } }),
    semantic: "a probe url must be one a URL parser accepts as http(s)",
  },
  {
    name: "a probe url with no host",
    watch: machine({ probe: { adapter: "http", url: "https://" } }),
    semantic: "a probe url must be one a URL parser accepts as http(s)",
  },
  {
    name: "a probe url the parser refuses",
    watch: machine({
      probe: { adapter: "http", url: "https://example.test:99999/" },
    }),
    semantic: "a probe url must be one a URL parser accepts as http(s)",
  },
  {
    name: "a condition with two operators",
    watch: withStates({
      pending: { on: [{ when: { eq: [1, 1], ne: [1, 2] }, to: "ready" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "a condition that is not an operator",
    watch: withStates({
      pending: { on: [{ when: { nope: [1, 1] }, to: "ready" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "count used as a condition",
    watch: withStates({
      pending: {
        on: [{ when: { count: [{ path: "data.checks" }] }, to: "ready" }],
      },
      ready: { wake: true },
    }),
  },
  {
    name: "an operand that is not a value",
    watch: withStates({
      pending: { on: [{ when: { eq: [{ nope: "x" }, 1] }, to: "ready" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "a path that is not a path",
    watch: withStates({
      pending: {
        on: [{ when: { eq: [{ path: "data..x" }, 1] }, to: "ready" }],
      },
      ready: { wake: true },
    }),
  },
  {
    name: "`item` outside some/every/count",
    watch: withStates({
      pending: {
        on: [{ when: { eq: [{ item: "bucket" }, "fail"] }, to: "ready" }],
      },
      ready: { wake: true },
    }),
  },
  {
    name: "gt comparing a list",
    watch: withStates({
      pending: { on: [{ when: { gt: [[1], 2] }, to: "ready" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "gt comparing null",
    watch: withStates({
      pending: { on: [{ when: { gt: [null, 2] }, to: "ready" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "eq with one operand",
    watch: withStates({
      pending: { on: [{ when: { eq: [1] }, to: "ready" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "and with no conditions",
    watch: withStates({
      pending: { on: [{ when: { and: [] }, to: "ready" }] },
      ready: { wake: true },
    }),
  },
  {
    name: "a condition nested deeper than 16",
    watch: withStates({
      pending: { on: [{ when: nested(20), to: "ready" }] },
      ready: { wake: true },
    }),
    semantic: "a condition nests no deeper than 16",
  },
  {
    name: "conditions with more than 512 parts",
    watch: withStates({
      pending: {
        on: [
          {
            when: { and: Array.from({ length: 600 }, () => ({ eq: [1, 1] })) },
            to: "ready",
          },
        ],
      },
      ready: { wake: true },
    }),
    semantic: "a machine's conditions have at most 512 parts in all",
  },
  {
    name: "count with three parts",
    watch: withStates({
      pending: {
        on: [
          {
            when: {
              gt: [{ count: [{ path: "data.checks" }, { eq: [1, 1] }, 3] }, 0],
            },
            to: "ready",
          },
        ],
      },
      ready: { wake: true },
    }),
  },
  {
    name: "a list written out holding a path",
    watch: withStates({
      pending: {
        on: [{ when: { in: [[{ path: "data.body" }], "x"] }, to: "ready" }],
      },
      ready: { wake: true },
    }),
  },
  {
    name: "a transition without `to`",
    watch: withStates({
      pending: { on: [{ when: { eq: [1, 1] } }] },
      ready: { wake: true },
    }),
  },
  {
    name: "a handoff over 4000 characters",
    watch: machine({ handoff: "x".repeat(4001) }),
    semantic:
      "a handoff is at most 4000 characters, which only the validator counts",
  },
  {
    name: "a handoff of 2001 emoji",
    watch: machine({ handoff: "\u{1F600}".repeat(2001) }),
    semantic:
      "a handoff is at most 4000 characters as JavaScript counts them, so 2001 emoji (4002) is too many",
  },
  { name: "maxProbeFailures of 21", watch: machine({ maxProbeFailures: 21 }) },
  { name: "maxProbeFailures of 0", watch: machine({ maxProbeFailures: 0 }) },
  { name: "onTimeout that is neither", watch: machine({ onTimeout: "shout" }) },
  { name: "timeoutMs of 0", watch: machine({ timeoutMs: 0 }) },
  {
    name: "timeoutMs over the owner's cap",
    watch: machine({ timeoutMs: 24 * HOUR + 1 }),
    semantic:
      "the owner's own cap: 24 h for a task or a group, 72 h for Captain",
  },
  { name: "timeoutMs over 72 h", watch: machine({ timeoutMs: 72 * HOUR + 1 }) },
  {
    name: "timeoutMs that is not a whole number",
    watch: machine({ timeoutMs: 1.5 }),
  },
  {
    name: "an interval longer than a watch may last",
    watch: withStates({
      pending: { intervalMs: 24 * HOUR + 1, on: [{ to: "ready" }] },
      ready: { wake: true },
    }),
    semantic:
      "the owner's own cap: 24 h for a task or a group, 72 h for Captain",
  },
  {
    name: "an interval over 72 h",
    watch: withStates({
      pending: { intervalMs: 72 * HOUR + 1, on: [{ to: "ready" }] },
      ready: { wake: true },
    }),
  },
  { name: "a watch that is a string", watch: "not an object" },
  { name: "a watch that is a list", watch: [] },
  { name: "a watch that is null", watch: null },

  // -- declarative: what the schema cannot check, and where it is stricter
  {
    name: "`initial` names no state",
    watch: machine({ initial: "nope" }),
    semantic: "`initial` must name one of the states",
  },
  {
    name: "`initial` is a wake state",
    watch: machine({ initial: "ready" }),
    semantic: "`initial` must not be a state with `wake: true`",
  },
  {
    name: "no wake state can be reached",
    watch: withStates({
      pending: { on: [{ to: "pending" }] },
      ready: { wake: true },
    }),
    semantic: "a `wake: true` state must be reachable from `initial`",
  },
  {
    name: "a transition to a state that is not there",
    watch: withStates({
      pending: { on: [{ to: "gone" }] },
      ready: { wake: true },
    }),
    semantic: "every `to` must name a state",
  },
  {
    name: "`initial` is not a string",
    watch: machine({ initial: 1 }),
  },
  {
    name: "a declarative machine without `mode`",
    watch: (() => {
      const { mode: _mode, ...rest } = machine();
      return rest;
    })(),
    stricter:
      "the union is on `mode`; a machine that leaves it out is still checked, but not advertised",
  },
  {
    name: "an esm watch without `mode`",
    watch: {
      script: SCRIPT,
      initial: "start",
      states: { start: {}, done: { wake: true } },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "an event watch without `mode`",
    watch: { condition: { kind: "reply" }, timeoutMs: 3_600_000 },
  },

  // -- esm
  {
    name: "an esm watch",
    watch: {
      mode: "esm",
      script: "export default async function check() { return { to: 'done' } }",
      initial: "start",
      states: { start: { intervalMs: 15_000 }, done: { wake: true } },
      handoff: "Look at it.",
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "an esm watch with vars",
    watch: {
      mode: "esm",
      script: "export default async function check() { return { to: 'done' } }",
      initial: "start",
      states: { start: {}, done: { wake: true } },
      vars: { seen: 1 },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "an esm state with transitions",
    watch: {
      mode: "esm",
      script: "export default async function check() {}",
      initial: "start",
      states: { start: { on: [] }, done: { wake: true } },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "an esm watch with no script",
    watch: {
      mode: "esm",
      initial: "start",
      states: { start: {}, done: { wake: true } },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "an esm watch with a blank script",
    watch: {
      mode: "esm",
      script: "   ",
      initial: "start",
      states: { start: {}, done: { wake: true } },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "an esm watch with vars that are not an object",
    watch: {
      mode: "esm",
      script: "export default async function check() {}",
      initial: "start",
      states: { start: {}, done: { wake: true } },
      vars: [1, 2],
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "an esm watch with no wake state",
    watch: {
      mode: "esm",
      script: "export default async function check() {}",
      initial: "start",
      states: { start: {} },
      timeoutMs: 3_600_000,
    },
    semantic: "an esm watch must have at least one state with `wake: true`",
  },
  {
    name: "an esm script of exactly 65536 bytes",
    watch: {
      mode: "esm",
      script: scriptOfBytes(65_536),
      initial: "start",
      states: { start: {}, done: { wake: true } },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "an esm script over 65536 bytes of ASCII",
    watch: {
      mode: "esm",
      script: scriptOfBytes(65_537),
      initial: "start",
      states: { start: {}, done: { wake: true } },
      timeoutMs: 3_600_000,
    },
    semantic:
      "a script takes at most 65536 bytes of UTF-8, which only the validator measures",
  },
  {
    name: "an esm script over 65536 bytes of UTF-8 in fewer characters",
    watch: {
      mode: "esm",
      script: CJK_SCRIPT,
      initial: "start",
      states: { start: {}, done: { wake: true } },
      timeoutMs: 3_600_000,
    },
    semantic:
      "a script takes at most 65536 bytes of UTF-8: 30064 characters are 90064 bytes",
  },
  {
    name: "an esm script that does not parse",
    watch: {
      mode: "esm",
      script: "export default async function check( {",
      initial: "start",
      states: { start: {}, done: { wake: true } },
      timeoutMs: 3_600_000,
    },
    semantic: "a script must parse as an ES module",
  },
  {
    name: "an esm watch with vars over 16 KiB",
    watch: {
      mode: "esm",
      script: SCRIPT,
      initial: "start",
      states: { start: {}, done: { wake: true } },
      vars: { blob: "x".repeat(20_000) },
      timeoutMs: 3_600_000,
    },
    semantic: "vars take at most 16 KiB as JSON",
  },
  {
    name: "an esm `initial` that names no state",
    watch: {
      mode: "esm",
      script: SCRIPT,
      initial: "nope",
      states: { start: {}, done: { wake: true } },
      timeoutMs: 3_600_000,
    },
    semantic: "`initial` must name one of the states",
  },
  {
    name: "an esm `initial` that is a wake state",
    watch: {
      mode: "esm",
      script: SCRIPT,
      initial: "done",
      states: { start: {}, done: { wake: true } },
      timeoutMs: 3_600_000,
    },
    semantic: "`initial` must not be a state with `wake: true`",
  },

  // -- timer
  {
    name: "a timer by delaySeconds",
    watch: { mode: "timer", kind: "timer", delaySeconds: 60, handoff: "Go." },
  },
  {
    name: "a timer by `kind` alone",
    watch: { kind: "timer", delaySeconds: 60 },
  },
  { name: "a timer by wakeAt", watch: { mode: "timer", wakeAt: NOW + 60_000 } },
  {
    name: "a timer by an ISO wakeAt",
    watch: { mode: "timer", wakeAt: new Date(NOW + 60_000).toISOString() },
  },
  {
    name: "a timer with both delaySeconds and wakeAt",
    watch: { mode: "timer", delaySeconds: 60, wakeAt: NOW + 60_000 },
  },
  { name: "a timer with neither", watch: { mode: "timer" } },
  { name: "a timer with no mode and no kind", watch: { delaySeconds: 60 } },
  {
    name: "a timer with delaySeconds of 0",
    watch: { mode: "timer", delaySeconds: 0 },
  },
  {
    name: "a timer with a negative delaySeconds",
    watch: { mode: "timer", delaySeconds: -1 },
  },
  {
    name: "a timer over the owner's cap",
    watch: { mode: "timer", delaySeconds: 24 * 3600 + 1 },
    semantic:
      "the owner's own cap: 24 h for a task or a group, 72 h for Captain",
  },
  {
    name: "a timer over 72 h",
    watch: { mode: "timer", delaySeconds: 72 * 3600 + 1 },
  },
  {
    name: "a timer with delaySeconds as a string",
    watch: { mode: "timer", delaySeconds: "60" },
  },
  {
    name: "a timer with an unknown field",
    watch: { mode: "timer", delaySeconds: 60, states: {} },
  },
  {
    name: "a task timer saying what a timeout does",
    watch: { mode: "timer", delaySeconds: 60, onTimeout: "block" },
    owner: "task",
  },
  {
    name: "a conversation timer saying what a timeout does",
    watch: { mode: "timer", delaySeconds: 60, onTimeout: "block" },
    owner: "conversation",
  },
  {
    name: "a timer whose wakeAt is in the past",
    watch: { mode: "timer", wakeAt: NOW - 60_000 },
    semantic: "`wakeAt` must be in the future",
  },
  {
    name: "a timer whose wakeAt is not a time",
    watch: { mode: "timer", wakeAt: "soon" },
    semantic: "`wakeAt` must be an epoch-ms number or an ISO-8601 timestamp",
  },
  {
    name: "a timer whose wakeAt is blank",
    watch: { mode: "timer", wakeAt: "  " },
    semantic: "`wakeAt` must be an epoch-ms number or an ISO-8601 timestamp",
  },
  {
    name: "a timer whose wakeAt is beyond the owner's cap",
    watch: { mode: "timer", wakeAt: NOW + 100 * HOUR },
    semantic:
      "the owner's own cap: 24 h for a task or a group, 72 h for Captain",
  },

  // -- event
  {
    name: "a reply event",
    watch: {
      mode: "event",
      condition: { kind: "reply" },
      handoff: "Read it.",
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a reply event from the user",
    watch: {
      mode: "event",
      condition: { kind: "reply", from: "user" },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a reply event with a null from",
    watch: {
      mode: "event",
      condition: { kind: "reply", from: null },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a reply event from an agent",
    watch: {
      mode: "event",
      condition: { kind: "reply", from: "Ada" },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a reply event from an agent that is not there",
    watch: {
      mode: "event",
      condition: { kind: "reply", from: "Nobody" },
      timeoutMs: 3_600_000,
    },
    semantic: '`from` must name an agent that exists, or be "user"',
  },
  {
    name: "a reply event with a since that is not a time",
    watch: {
      mode: "event",
      condition: { kind: "reply", since: "not a time" },
      timeoutMs: 3_600_000,
    },
    semantic: "`since` must be a time (epoch ms or ISO-8601)",
  },
  {
    name: "a reply event with a blank since",
    watch: {
      mode: "event",
      condition: { kind: "reply", since: "" },
      timeoutMs: 3_600_000,
    },
    semantic: "`since` must be a time (epoch ms or ISO-8601)",
  },
  {
    name: "a reply event naming a group",
    watch: {
      mode: "event",
      condition: { kind: "reply", group: { conversationId: "c1" } },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a task_status event",
    watch: {
      mode: "event",
      condition: { kind: "task_status", task: 12, status: "done" },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a task_status event by #number",
    watch: {
      mode: "event",
      condition: { kind: "task_status", task: "#12", status: "in_review" },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a task_status with a status that is not one",
    watch: {
      mode: "event",
      condition: { kind: "task_status", task: 12, status: "nope" },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a task_status without a task",
    watch: {
      mode: "event",
      condition: { kind: "task_status", status: "done" },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a task_status with a blank task",
    watch: {
      mode: "event",
      condition: { kind: "task_status", task: "   ", status: "done" },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a task_status with a task number that is not whole",
    watch: {
      mode: "event",
      condition: { kind: "task_status", task: 12.5, status: "done" },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a task_status with a task number beyond a safe integer",
    watch: {
      mode: "event",
      condition: { kind: "task_status", task: 1e300, status: "done" },
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "a task_status naming a task that is not there",
    watch: {
      mode: "event",
      condition: { kind: "task_status", task: "t-missing", status: "done" },
      timeoutMs: 3_600_000,
    },
    semantic: "`task` must name a task on the board",
  },
  {
    name: "a task_status naming only a #",
    watch: {
      mode: "event",
      condition: { kind: "task_status", task: "#", status: "done" },
      timeoutMs: 3_600_000,
    },
    semantic: "`task` must name a task on the board",
  },
  {
    name: "a task waiting on its own status",
    watch: {
      mode: "event",
      condition: { kind: "task_status", task: "self", status: "done" },
      timeoutMs: 3_600_000,
    },
    owner: "task",
    semantic: "a task cannot wait on its own status",
  },
  {
    name: "an event condition that is not one",
    watch: { mode: "event", condition: { kind: "nope" }, timeoutMs: 3_600_000 },
  },
  {
    name: "an event with no condition",
    watch: { mode: "event", timeoutMs: 3_600_000 },
  },
  {
    name: "an event with an unknown field",
    watch: {
      mode: "event",
      condition: { kind: "reply" },
      states: {},
      timeoutMs: 3_600_000,
    },
  },
  {
    name: "subtasks_done in a conversation",
    watch: {
      mode: "event",
      condition: { kind: "subtasks_done" },
      timeoutMs: 3_600_000,
    },
    owner: "conversation",
    semantic: "`subtasks_done` is only available inside a task session",
  },
  {
    name: "subtasks_done in a task",
    watch: {
      mode: "event",
      condition: { kind: "subtasks_done" },
      timeoutMs: 3_600_000,
    },
    owner: "task",
  },
  {
    name: "subtasks_done with no subtasks",
    watch: {
      mode: "event",
      condition: { kind: "subtasks_done" },
      timeoutMs: 3_600_000,
    },
    owner: "task",
    subtasks: 0,
    semantic: "the waiting task must have subtasks to wait for",
  },

  // -- the owner's own defaults
  {
    name: "a machine that leaves timeoutMs out",
    watch: (() => {
      const { timeoutMs: _timeoutMs, ...rest } = machine();
      return rest;
    })(),
    owner: "conversation",
  },
  {
    name: "a machine that leaves timeoutMs out of a task",
    watch: (() => {
      const { timeoutMs: _timeoutMs, ...rest } = machine();
      return rest;
    })(),
    owner: "task",
  },
];

// ---- Outside world, for the end-to-end call --------------------------------------------------

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

async function outsideWorld(body: string) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end(body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return `http://127.0.0.1:${port}/status`;
}

// ---- Tests -----------------------------------------------------------------------------------

describe("the watch wait_external advertises", () => {
  it("is built from the validators' own key lists, mode by mode", () => {
    for (const [schema, timerKeys] of [
      [conversationWatchSchema, WATCH_SCHEMA_KEYS.timer],
      [taskWatchSchema, [...WATCH_SCHEMA_KEYS.timer, "onTimeout"]],
    ] as const) {
      expect(propertiesOf(variantOf(schema, "declarative"))).toEqual(
        [...WATCH_SCHEMA_KEYS.declarative].sort(),
      );
      expect(propertiesOf(variantOf(schema, "esm"))).toEqual(
        [...WATCH_SCHEMA_KEYS.esm].sort(),
      );
      expect(propertiesOf(variantOf(schema, "event"))).toEqual(
        [...WATCH_SCHEMA_KEYS.event].sort(),
      );
      expect(propertiesOf(variantOf(schema, "timer"))).toEqual(
        [...timerKeys].sort(),
      );
      expect(propertiesOf(rootOf(schema).$defs.state)).toEqual(
        [...WATCH_SCHEMA_KEYS.declarativeState].sort(),
      );
      expect(propertiesOf(rootOf(schema).$defs.esmState)).toEqual(
        [...WATCH_SCHEMA_KEYS.esmState].sort(),
      );
      expect(propertiesOf(rootOf(schema).$defs.transition)).toEqual(
        [...WATCH_SCHEMA_KEYS.transition].sort(),
      );
    }
  });

  it("is a union on mode, with no free-form object in it", () => {
    for (const schema of [conversationWatchSchema, taskWatchSchema]) {
      const root = rootOf(schema);
      expect(root.oneOf).toHaveLength(4);
      for (const variant of root.oneOf) {
        expect(asRecord(variant).additionalProperties).toBe(false);
        expect(asRecord(variant).patternProperties).toBeUndefined();
        expect(asRecord(variant).properties).toBeDefined();
      }
      // Nothing anywhere in it is an object with no shape.
      const untyped: string[] = [];
      const walk = (node: unknown, at: string): void => {
        if (Array.isArray(node))
          return node.forEach((item, i) => walk(item, `${at}[${i}]`));
        if (typeof node !== "object" || node === null) return;
        const record = node as Record<string, unknown>;
        const types = Array.isArray(record.type) ? record.type : [record.type];
        if (
          types.includes("object") &&
          record.properties === undefined &&
          record.additionalProperties === undefined &&
          record.$ref === undefined
        )
          untyped.push(at);
        for (const [key, value] of Object.entries(record))
          walk(value, `${at}.${key}`);
      };
      walk(schema, "watch");
      expect(untyped).toEqual([]);
    }
  });

  it("says what it cannot check, and where intervalMs belongs", () => {
    const description = String(asRecord(conversationWatchSchema).description);
    expect(description).toContain("`initial` must name one of the states");
    expect(description).toContain(
      "`wake: true` must be reachable from `initial`",
    );
    expect(description).toContain("belongs to a state, not to the watch");
    expect(description).toContain("What else only the validator can check");
    const properties = asRecord(
      asRecord(variantOf(conversationWatchSchema, "declarative")).properties,
    );
    const states = String(asRecord(properties.states).description);
    expect(states).toContain("reachable from `initial`");
    const initial = String(asRecord(properties.initial).description);
    expect(initial).toContain("must be one of the names in `states`");
    expect(String(asRecord(properties.handoff).description)).toContain(
      "which the validator checks",
    );
    const esm = asRecord(
      asRecord(variantOf(conversationWatchSchema, "esm")).properties,
    );
    expect(String(asRecord(esm.script).description)).toContain(
      "bytes of UTF-8",
    );
    expect(String(asRecord(esm.vars).description)).toContain("bytes as JSON");
  });

  it("advertises no size cap, because only the validator can measure one", () => {
    // A JSON Schema `maxLength` counts code points; the validators count UTF-16 units (a handoff, a
    // label) or bytes (a script, vars). A cap written here would let through what they refuse.
    for (const schema of [conversationWatchSchema, taskWatchSchema]) {
      const caps: string[] = [];
      const walk = (node: unknown, at: string): void => {
        if (Array.isArray(node))
          return node.forEach((item, i) => walk(item, `${at}[${i}]`));
        if (typeof node !== "object" || node === null) return;
        const record = node as Record<string, unknown>;
        if (record.maxLength !== undefined) caps.push(`${at}.maxLength`);
        for (const [key, value] of Object.entries(record))
          walk(value, `${at}.${key}`);
      };
      walk(schema, "watch");
      expect(caps).toEqual([]);
    }
  });

  it("agrees with the validators on every watch in the table", () => {
    const problems: string[] = [];
    for (const row of ROWS) {
      for (const owner of ["conversation", "task"] as const) {
        if (row.owner !== undefined && row.owner !== owner) continue;
        const schemaOk = (owner === "task" ? task : conversation).Check(
          row.watch,
        );
        const validatorOk = validatorAccepts(row.watch, owner, row.subtasks);
        const where = `${row.name} (${owner})`;
        const said = `the schema ${schemaOk ? "accepts" : "refuses"} it and the validator ${validatorOk ? "accepts" : "refuses"} it`;
        if (schemaOk && !validatorOk && row.semantic === undefined)
          problems.push(
            `${where}: the schema accepts what the validator refuses`,
          );
        if (!schemaOk && validatorOk && row.stricter === undefined)
          problems.push(
            `${where}: the schema refuses what the validator accepts`,
          );
        // A label must be true of the row it is on, or the table says nothing.
        if (row.semantic !== undefined && !(schemaOk && !validatorOk))
          problems.push(`${where}: named a validator-only rule, but ${said}`);
        if (row.stricter !== undefined && !(!schemaOk && validatorOk))
          problems.push(`${where}: named a stricter schema, but ${said}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("has a row for every mode and every rule the validators enforce", () => {
    const names = ROWS.map((row) => row.name).join(" | ");
    for (const mode of ["declarative", "esm", "timer", "event"])
      expect(names).toContain(mode === "declarative" ? "declarative" : mode);
    expect(
      ROWS.filter((row) => row.semantic !== undefined).length,
    ).toBeGreaterThanOrEqual(25);
    expect(ROWS.length).toBeGreaterThanOrEqual(100);
  });
});

describe("no tool advertises a free-form object parameter", () => {
  /** Parameter schemas that are an object with nothing in it. */
  function freeFormObjects(schema: unknown, at: string): string[] {
    const found: string[] = [];
    if (typeof schema !== "object" || schema === null || Array.isArray(schema))
      return found;
    const record = schema as Record<string, unknown>;
    const types = Array.isArray(record.type) ? record.type : [record.type];
    const isObject =
      types.includes("object") || record.patternProperties !== undefined;
    const shaped =
      record.properties !== undefined ||
      record.oneOf !== undefined ||
      record.anyOf !== undefined ||
      record.allOf !== undefined ||
      record.$ref !== undefined;
    if (isObject && !shaped) found.push(at);
    for (const [name, property] of Object.entries(
      (record.properties ?? {}) as Record<string, unknown>,
    ))
      found.push(...freeFormObjects(property, `${at}.${name}`));
    return found;
  }

  it("flags the shape this replaced", () => {
    expect(
      freeFormObjects(
        { type: "object", patternProperties: { "^.*$": {} } },
        "watch",
      ),
    ).toEqual(["watch"]);
  });

  it("holds for every tool a session is offered", async () => {
    const offered = new Map<string, unknown>();
    const { models, requests } = scriptedModels((request) =>
      request.system.includes("In this task you are")
        ? call("finish_task", { summary: "done" })
        : say("ok"),
    );
    const stream = models.streamSimple.bind(models);
    models.streamSimple = (model, context, options) => {
      for (const tool of context.tools ?? [])
        offered.set(tool.name, tool.parameters);
      return stream(model, context, options);
    };

    const w = await world({ models, captain: true });
    const captain = (await w.client.call("captain", "direct", {})) as {
      conversationId: string;
    };
    await w.watch(captain.conversationId);
    await w.settled(
      captain.conversationId,
      (await w.send(captain.conversationId, "hello")).replies[0]!.id,
    );

    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "deploys");
    await w.watch(group.id);
    await w.settled(group.id, (await w.send(group.id, "hello")).replies[0]!.id);

    // A task run: the executor's own tools, wait_external among them.
    const task = w.host.product.board.create(
      {
        title: "Check the deploy",
        description: "Wait for it",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    await until(() =>
      requests.some((request) =>
        request.system.includes("In this task you are"),
      ),
    );
    expect(task.number).toBeGreaterThan(0);

    const names = [...offered.keys()];
    expect(names).toContain("wait_for");
    expect(names).toContain("wait_external");
    const problems: string[] = [];
    for (const [name, parameters] of offered) {
      const record = parameters as { properties?: Record<string, unknown> };
      for (const [field, property] of Object.entries(record.properties ?? {}))
        problems.push(...freeFormObjects(property, `${name}.${field}`));
    }
    expect(problems).toEqual([]);
    for (const name of ["wait_for", "wait_external"]) {
      const parameters = JSON.parse(
        JSON.stringify(offered.get(name)),
      ) as Record<string, unknown>;
      expect(asRecord(parameters.$defs).operand).toBeDefined();
      expect(JSON.stringify(parameters)).toContain('"$ref":"#/$defs/operand"');
      expect(
        asRecord(asRecord(parameters.properties).watch).$defs,
      ).toBeUndefined();
      expect(unresolvedLocalReferences(parameters)).toEqual([]);
    }
  }, 60_000);
});

it("resolves watch references in outgoing Chat Completions requests", async () => {
  // Capture what the provider receives after the adapter serializes each tool (#1831).
  interface ChatTool {
    name: string;
    parameters: unknown;
  }
  const watches: ChatTool[] = [];
  const endpoint = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname !== "/v1/chat/completions")
        return new Response(null, { status: 404 });
      const { tools = [] } = (await request.json()) as {
        tools?: { function: ChatTool }[];
      };
      for (const { function: fn } of tools) {
        if (fn.name === "wait_for" || fn.name === "wait_external")
          watches.push(fn);
      }
      const task = tools.some((tool) => tool.function.name === "finish_task");
      const finish = {
        index: 0,
        id: "call_finish",
        type: "function",
        function: { name: "finish_task", arguments: '{"summary":"Done"}' },
      };
      const delta = task ? { tool_calls: [finish] } : { content: "OK" };
      const choices = [
        { index: 0, delta, finish_reason: task ? "tool_calls" : "stop" },
      ];
      return new Response(
        `data: ${JSON.stringify({ choices })}\n\ndata: [DONE]\n\n`,
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  try {
    const w = await world({ models: undefined, captain: false });
    await w.client.call("providers", "save", {
      revision: w.client.section<ProvidersView>("providers", "config")!
        .revision,
      provider: {
        id: "relay",
        kind: "openai-compatible",
        baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
        models: [{ id: "alias" }],
      },
    });
    const ada = await w.agent("Ada", { model: "relay:alias" });
    const project = await w.project();
    const group = await w.group(project.id, [ada.id]);
    await w.watch(group.id);
    const sent = await w.send(group.id, "Hello");
    await w.settled(group.id, sent.replies[0]!.id);
    const task = w.host.product.board.create(
      {
        title: "Check the deploy",
        description: "Wait for it",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    await until(
      () => w.host.product.board.detail(task.id)?.status === "in_review",
    );
    expect(new Set(watches.map((tool) => tool.name))).toEqual(
      new Set(["wait_for", "wait_external"]),
    );
    for (const { name, parameters } of watches) {
      expect.soft(unresolvedLocalReferences(parameters), name).toEqual([]);
      expect.soft(parameters, name).toHaveProperty("$defs.operand");
      expect.soft(parameters, name).toHaveProperty("properties.watch.oneOf");
      expect
        .soft(JSON.stringify(parameters), name)
        .toContain('"$ref":"#/$defs/operand"');
    }
  } finally {
    await endpoint.stop(true);
  }
}, 60_000);

describe("what an MCP client is shown", () => {
  it("lists wait_for with the union, over the host's own MCP server", async () => {
    let served: { name: string; inputSchema: unknown }[] = [];
    const { models } = scriptedModels(() => {
      throw new Error("an eta model was asked");
    });
    const w = await world({
      models,
      runtimes: createOarRuntimes({
        registry: createRuntimeRegistry([
          scriptedRuntime({
            id: "claude",
            turn: async (turn) => {
              const server = turn.options.mcpServers?.find(
                (entry) => entry.name === "eta",
              );
              if (server === undefined || !("url" in server))
                throw new Error("the session was not given eta's tools");
              const response = await fetch(server.url, {
                method: "POST",
                headers: {
                  ...server.headers,
                  "content-type": "application/json",
                  accept: "application/json, text/event-stream",
                },
                body: JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  method: "tools/list",
                }),
              });
              const reply = (await response.json()) as {
                result: {
                  tools: { name: string; inputSchema: unknown }[];
                };
              };
              served = reply.result.tools;
              turn.say("ok");
            },
          }),
        ]),
      }),
    });
    const cody = await w.agent("Cody", {
      runtime: "claude",
      model: "claude:sonnet",
    });
    const chat = await w.group(cody.homeProjectId, [cody.id], cody.name);
    await w.watch(chat.id);
    await w.settled(chat.id, (await w.send(chat.id, "hello")).replies[0]!.id);

    const wait = served.find((tool) => tool.name === "wait_for");
    expect(wait).toBeDefined();
    expect(
      served.find((tool) => tool.name === "wait_external"),
    ).toBeUndefined();
    const watch = asRecord(
      asRecord(asRecord(wait!.inputSchema).properties).watch,
    ) as { oneOf: Record<string, unknown>[]; patternProperties?: unknown };
    expect(watch.patternProperties).toBeUndefined();
    expect(watch.oneOf).toHaveLength(4);
    const modes = watch.oneOf.map(
      (variant) => asRecord(asRecord(variant.properties).mode).const,
    );
    expect(modes).toEqual(["timer", "declarative", "esm", "event"]);
    for (const variant of watch.oneOf)
      expect(asRecord(variant).additionalProperties).toBe(false);
    expect(unresolvedLocalReferences(wait!.inputSchema)).toEqual([]);
  }, 60_000);
});

describe("wait_for, end to end", () => {
  it("keeps a valid declarative watch and refuses an invalid one at the schema", async () => {
    const url = await outsideWorld("PENDING");
    const results: string[] = [];
    let turn = 0;
    const { models } = scriptedModels((request) => {
      if (request.agent !== "Captain") return say("ok");
      if (request.lastRole === "toolResult") {
        results.push(request.last);
        return say("Noted.");
      }
      turn += 1;
      return call("wait_for", {
        summary: "the staging deploy",
        watch:
          turn === 1
            ? machine({ probe: { adapter: "http", url } })
            : machine({ probe: { adapter: "http", url }, intervalMs: 15_000 }),
      });
    });
    const w = await world({ models, captain: true, tasks: { runs: false } });
    const { conversationId } = (await w.client.call(
      "captain",
      "direct",
      {},
    )) as {
      conversationId: string;
    };
    await w.watch(conversationId);

    await w.settled(
      conversationId,
      (await w.send(conversationId, "watch the deploy")).replies[0]!.id,
    );
    expect(results[0]).toContain('Watching "the staging deploy"');

    await w.settled(
      conversationId,
      (await w.send(conversationId, "watch it again")).replies[0]!.id,
    );
    expect(results[1]).toContain("invalid arguments for wait_for");
    expect(results[1]).not.toContain("Watching");
  }, 60_000);
});
