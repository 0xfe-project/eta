/**
 * A declarative watch (#1285, D3 Mode 1, and 3.2): a small state machine written as JSON, checked
 * before anything waits on it, and moved by what one read-only probe answers.
 *
 * The machine:
 *
 * ```json
 * {
 *   "mode": "declarative",
 *   "probe": { "adapter": "github_pr", "repo": "owner/name", "number": 7 },
 *   "initial": "ci",
 *   "states": {
 *     "ci": {
 *       "label": "CI running", "intervalMs": 60000,
 *       "on": [
 *         { "when": { "gt": [{ "path": "data.summary.fail" }, 0] }, "to": "red" },
 *         { "when": { "eq": [{ "path": "data.summary.pending" }, 0] }, "to": "green" }
 *       ]
 *     },
 *     "red": { "label": "CI failed", "wake": true },
 *     "green": { "label": "CI passed", "wake": true }
 *   },
 *   "handoff": "Fix what failed, or open the PR for review.",
 *   "timeoutMs": 7200000, "onTimeout": "wake", "maxProbeFailures": 3
 * }
 * ```
 *
 * A condition is a tree of the operators in {@link WATCH_OPERATORS} and nothing else. Its leaves are
 * JSON literals, `{ "path": "a.b.0" }` (a place in the probe's result), `{ "item": "a.b" }` (a place
 * in the element `some`, `every` or `count` is looking at) and `{ "count": [list, condition?] }`.
 * A path that leads nowhere is `null`. Nothing here throws on what a probe answers: a comparison of
 * things that do not compare is false.
 *
 * {@link validateWatchMachine} is the static check (shape, operators, no `to` to a state that is not
 * there, a wake state reachable from `initial`, `intervalMs >= 15 s`, `timeoutMs <= 24 h` by default).
 * {@link decideWatch} is one check: given where the watch is and what the probe said, where it goes.
 * {@link dryRunWatch} is both plus one probe, for `wait_external` to run before keeping a watch.
 */
import type {
  GithubPrInput,
  HttpInput,
  WatchAdapterDeps,
  WatchProbeResult,
} from "./adapters";
import { retryDelayMs } from "@eta/core";
import { probeGithubPr, probeHttp } from "./adapters";
import { validateWatchUrl } from "./link";

/** The only operators a condition may use. */
export const WATCH_OPERATORS = [
  "eq",
  "ne",
  "gt",
  "lt",
  "in",
  "contains",
  "some",
  "every",
  "count",
  "and",
  "or",
  "not",
] as const;

/** The shortest wait between two checks. */
export const WATCH_MIN_INTERVAL_MS = 15_000;
/** The longest a task watch may wait in all (24h). */
export const WATCH_MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;
/** The longest any persisted watch may wait in all (72h for Captain). */
export const WATCH_MAX_PERSISTED_TIMEOUT_MS = 72 * 60 * 60 * 1000;
/** A state's wait between checks when it does not say. */
const DEFAULT_INTERVAL_MS = 60_000;
/** Default ceiling for exponential backoff after explicit probe errors (15 min). */
export const WATCH_MAX_PROBE_BACKOFF_MS = 15 * 60_000;
/** Failed probes in a row before the watch fails, when the machine does not say. */
const DEFAULT_MAX_PROBE_FAILURES = 3;

/**
 * The limits a machine is checked against. They are exported because the schema `wait_external`
 * advertises ({@link ../watches/schema.ts}) is built from them: one definition, checked and shown.
 */
export const WATCH_MAX_STATES = 32;
export const WATCH_MAX_TRANSITIONS = 16;
/** Condition nodes in the whole machine. */
const WATCH_MAX_CONDITION_NODES = 512;
/** How deep a condition may nest. */
const WATCH_MAX_CONDITION_DEPTH = 16;
export const WATCH_MAX_LABEL = 200;
export const WATCH_MAX_HANDOFF = 4000;
export const WATCH_MAX_PROBE_FAILURES = 20;

/** What a state may be called. Case-explicit, so its source is usable as a JSON Schema pattern. */
// eslint-disable-next-line regexp/use-ignore-case -- a JSON Schema pattern has no flags, so the two cases are spelled out here and used by both.
export const WATCH_STATE_NAME = /^[A-Za-z][\w.-]{0,63}$/;
/** A dotted path into a probe's result (`data.summary.fail`, `data.checks.0.name`). */
const WATCH_PATH = /^(?:[\w$-]+(?:\.[\w$-]+)*)?$/;
/** `owner/name`. */
export const WATCH_REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;

/** The fields a declarative machine may have (what `persisted` adds is not what a caller sends). */
export const WATCH_MACHINE_KEYS = [
  "mode",
  "probe",
  "initial",
  "states",
  "handoff",
  "timeoutMs",
  "onTimeout",
  "maxProbeFailures",
] as const;
/** The fields a state may have. */
export const WATCH_STATE_KEYS = ["label", "intervalMs", "wake", "on"] as const;
/** The fields a transition may have. */
export const WATCH_TRANSITION_KEYS = ["when", "to", "label"] as const;

// ---- Types ----------------------------------------------------------------------------------

export interface WatchValidationOptions {
  defaultTimeoutMs?: number | undefined;
  maxTimeoutMs?: number | undefined;
  persisted?: boolean | undefined;
}

type WatchLiteral = null | boolean | number | string | WatchLiteral[];

type WatchOperand =
  | WatchLiteral
  | { path: string }
  | { item: string }
  | { count: [WatchOperand] | [WatchOperand, WatchCondition] };

export type WatchCondition =
  | { eq: [WatchOperand, WatchOperand] }
  | { ne: [WatchOperand, WatchOperand] }
  | { gt: [WatchOperand, WatchOperand] }
  | { lt: [WatchOperand, WatchOperand] }
  /** The first is an element of the second (a list) or a part of it (a string). */
  | { in: [WatchOperand, WatchOperand] }
  /** The second is an element of the first (a list) or a part of it (a string). */
  | { contains: [WatchOperand, WatchOperand] }
  | { some: [WatchOperand, WatchCondition] }
  | { every: [WatchOperand, WatchCondition] }
  | { and: WatchCondition[] }
  | { or: WatchCondition[] }
  | { not: WatchCondition };

export type WatchProbeSpec =
  | ({ adapter: "github_pr" } & GithubPrInput)
  | ({ adapter: "http" } & HttpInput);

interface WatchTransition {
  /** Absent: always. */
  when?: WatchCondition;
  to: string;
  /** What the move is called in the watch's history. */
  label?: string;
}

interface WatchState {
  label?: string;
  /** The wait before the next check while the watch is here. Default 60 s. */
  intervalMs: number;
  /** Reaching this state ends the watch and wakes the owner. */
  wake: boolean;
  /** Tried in order; the first whose `when` holds is taken. */
  on: WatchTransition[];
}

/** A declarative watch, checked, with its defaults filled in. */
export interface WatchMachine {
  mode: "declarative";
  probe: WatchProbeSpec;
  initial: string;
  states: Record<string, WatchState>;
  /** What the woken run is told to do next. */
  handoff: string;
  /** Optional explicit http(s) URL shown on the external wait card. */
  url?: string | undefined;
  timeoutMs: number;
  /** `wake`: the owner wakes and is told the watch ran out. `block`: the task waits for the user. */
  onTimeout: "wake" | "block";
  maxProbeFailures: number;
}

type WatchTreeIssueCode =
  /** Not the shape a machine has (a missing, unknown or mistyped field). */
  | "schema"
  /** A condition uses an operator not in {@link WATCH_OPERATORS}, or uses one wrongly. */
  | "operator"
  /** A transition goes to a state that is not there. */
  | "dangling_to"
  /** No wake state can be reached from `initial`. */
  | "unreachable_wake"
  | "interval_too_short"
  | "timeout_too_long"
  /** The dry run's probe got no answer. */
  | "probe_failed";

interface WatchTreeIssue {
  code: WatchTreeIssueCode;
  /** Where, as a JSON path into the machine (`states.ci.on.0.when.gt.1`). */
  path: string;
  message: string;
}

export type WatchValidation =
  | {
      ok: true;
      machine: WatchMachine;
      /** What is allowed but likely a mistake: states nothing reaches, states that never wake. */
      warnings: string[];
    }
  | { ok: false; errors: WatchTreeIssue[] };

// ---- Validation -----------------------------------------------------------------------------

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const at = (path: string, key: string | number): string =>
  path === "" ? String(key) : `${path}.${key}`;

class Checker {
  readonly errors: WatchTreeIssue[] = [];
  nodes = 0;

  fail(code: WatchTreeIssueCode, path: string, message: string): void {
    this.errors.push({ code, path, message });
  }

  /** `value`'s keys are among `allowed`; says which are not. */
  keys(value: Json, allowed: readonly string[], path: string): void {
    for (const key of Object.keys(value))
      if (!allowed.includes(key))
        this.fail(
          "schema",
          at(path, key),
          `unknown field "${key}"; expected one of ${allowed.join(", ")}`,
        );
  }

  text(value: unknown, path: string, max: number): string | undefined {
    if (typeof value !== "string") {
      this.fail("schema", path, "must be a string");
      return undefined;
    }
    if (value.length > max) {
      this.fail("schema", path, `must be at most ${max} characters`);
      return undefined;
    }
    return value;
  }

  integer(value: unknown, path: string): number | undefined {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      this.fail("schema", path, "must be a whole number");
      return undefined;
    }
    return value;
  }

  probe(value: unknown, path: string): WatchProbeSpec | undefined {
    if (!isObject(value)) {
      this.fail(
        "schema",
        path,
        'must be { "adapter": "github_pr", "repo", "number" } or { "adapter": "http", "url" }',
      );
      return undefined;
    }
    if (value.adapter === "github_pr") {
      this.keys(value, ["adapter", "repo", "number"], path);
      const before = this.errors.length;
      if (typeof value.repo !== "string" || !WATCH_REPO.test(value.repo))
        this.fail("schema", at(path, "repo"), "must be owner/name");
      if (
        typeof value.number !== "number" ||
        !Number.isSafeInteger(value.number) ||
        value.number < 1
      )
        this.fail(
          "schema",
          at(path, "number"),
          "must be a pull request number",
        );
      return this.errors.length === before
        ? {
            adapter: "github_pr",
            repo: value.repo as string,
            number: value.number as number,
          }
        : undefined;
    }
    if (value.adapter === "http") {
      this.keys(value, ["adapter", "url"], path);
      let ok = false;
      if (typeof value.url === "string")
        try {
          const url = new URL(value.url);
          ok = url.protocol === "http:" || url.protocol === "https:";
        } catch {
          // Said below.
        }
      if (!ok) {
        this.fail("schema", at(path, "url"), "must be an http(s) address");
        return undefined;
      }
      return { adapter: "http", url: value.url as string };
    }
    this.fail("schema", at(path, "adapter"), 'must be "github_pr" or "http"');
    return undefined;
  }

  /** `inItem`: inside the condition of a `some`, `every` or `count`, where `item` means something. */
  operand(value: unknown, path: string, depth: number, inItem: boolean): void {
    this.nodes += 1;
    if (depth > WATCH_MAX_CONDITION_DEPTH) {
      this.fail(
        "schema",
        path,
        `nested deeper than ${WATCH_MAX_CONDITION_DEPTH}`,
      );
      return;
    }
    if (
      value === null ||
      typeof value === "boolean" ||
      typeof value === "string"
    )
      return;
    if (typeof value === "number") {
      if (!Number.isFinite(value))
        this.fail("schema", path, "must be a finite number");
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (isObject(item))
          this.fail(
            "schema",
            at(path, index),
            "a list written out may hold only literals",
          );
        else this.operand(item, at(path, index), depth + 1, inItem);
      });
      return;
    }
    if (!isObject(value)) {
      this.fail("schema", path, "is not JSON");
      return;
    }
    const keys = Object.keys(value);
    if (keys.length !== 1) {
      this.fail(
        "schema",
        path,
        'a value is a literal, { "path" }, { "item" } or { "count" }',
      );
      return;
    }
    const [key] = keys as [string];
    const inner = value[key];
    if (key === "path" || key === "item") {
      if (typeof inner !== "string" || !WATCH_PATH.test(inner))
        this.fail(
          "schema",
          at(path, key),
          'must be a dotted path such as "data.summary.fail" or "data.checks.0.name"',
        );
      else if (key === "item" && !inItem)
        this.fail(
          "operator",
          path,
          '"item" means something only inside the condition of some, every or count',
        );
      return;
    }
    if (key === "count") {
      if (!Array.isArray(inner) || inner.length < 1 || inner.length > 2) {
        this.fail(
          "operator",
          at(path, key),
          "count takes [list] or [list, condition]",
        );
        return;
      }
      this.operand(inner[0], at(at(path, key), 0), depth + 1, inItem);
      if (inner.length === 2)
        this.condition(inner[1], at(at(path, key), 1), depth + 1, true);
      return;
    }
    this.fail(
      (WATCH_OPERATORS as readonly string[]).includes(key)
        ? "operator"
        : "schema",
      path,
      (WATCH_OPERATORS as readonly string[]).includes(key)
        ? `${key} is a condition, not a value`
        : `unknown value "${key}"; a value is a literal, { "path" }, { "item" } or { "count" }`,
    );
  }

  condition(
    value: unknown,
    path: string,
    depth: number,
    inItem: boolean,
  ): void {
    this.nodes += 1;
    if (depth > WATCH_MAX_CONDITION_DEPTH) {
      this.fail(
        "schema",
        path,
        `nested deeper than ${WATCH_MAX_CONDITION_DEPTH}`,
      );
      return;
    }
    if (!isObject(value) || Object.keys(value).length !== 1) {
      this.fail(
        "schema",
        path,
        `a condition is one operator: { "<op>": arguments }, op one of ${WATCH_OPERATORS.join(" ")}`,
      );
      return;
    }
    const [op] = Object.keys(value) as [string];
    const args = value[op];
    const here = at(path, op);
    switch (op) {
      case "eq":
      case "ne":
      case "gt":
      case "lt":
      case "in":
      case "contains":
        if (!Array.isArray(args) || args.length !== 2) {
          this.fail("operator", here, `${op} takes two values: [a, b]`);
          return;
        }
        this.operand(args[0], at(here, 0), depth + 1, inItem);
        this.operand(args[1], at(here, 1), depth + 1, inItem);
        if (
          (op === "gt" || op === "lt") &&
          [args[0], args[1]].some(
            (arg) =>
              arg === null || typeof arg === "boolean" || Array.isArray(arg),
          )
        )
          this.fail(
            "operator",
            here,
            `${op} compares numbers, or strings; not null, true/false or lists`,
          );
        return;
      case "some":
      case "every":
        if (!Array.isArray(args) || args.length !== 2) {
          this.fail(
            "operator",
            here,
            `${op} takes [list, condition]; the condition reads each element with { "item" }`,
          );
          return;
        }
        this.operand(args[0], at(here, 0), depth + 1, inItem);
        this.condition(args[1], at(here, 1), depth + 1, true);
        return;
      case "and":
      case "or":
        if (!Array.isArray(args) || args.length === 0) {
          this.fail("operator", here, `${op} takes a list of conditions`);
          return;
        }
        args.forEach((arg, index) =>
          this.condition(arg, at(here, index), depth + 1, inItem),
        );
        return;
      case "not":
        this.condition(args, here, depth + 1, inItem);
        return;
      case "count":
        this.fail(
          "operator",
          path,
          'count is a number, not a condition: compare it, as in { "gt": [{ "count": [...] }, 0] }',
        );
        return;
      default:
        this.fail(
          "operator",
          path,
          `"${op}" is not an operator; use one of ${WATCH_OPERATORS.join(" ")}`,
        );
    }
  }
}

/** Every state `from` leads to, itself included. */
function reach(states: Record<string, WatchState>, from: string): Set<string> {
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length > 0) {
    const name = queue.shift()!;
    for (const { to } of states[name]?.on ?? [])
      if (!seen.has(to) && states[to] !== undefined) {
        seen.add(to);
        queue.push(to);
      }
  }
  return seen;
}

/** Checks a declarative watch and fills in its defaults. Every problem is said, not only the first. */
export function validateWatchMachine(
  input: unknown,
  options: WatchValidationOptions = {},
): WatchValidation {
  const check = new Checker();
  if (!isObject(input))
    return {
      ok: false,
      errors: [
        { code: "schema", path: "", message: "a watch is a JSON object" },
      ],
    };
  const persisted = options.persisted === true;
  check.keys(input, [...WATCH_MACHINE_KEYS, ...(persisted ? ["url"] : [])], "");
  if (input.mode !== undefined && input.mode !== "declarative")
    check.fail(
      "schema",
      "mode",
      input.mode === "esm"
        ? "an esm watch is not checked here"
        : 'must be "declarative"',
    );

  const probe = check.probe(input.probe, "probe");

  let handoff = "";
  if (input.handoff !== undefined)
    handoff = check.text(input.handoff, "handoff", WATCH_MAX_HANDOFF) ?? "";

  let url: string | undefined;
  if (persisted && input.url !== undefined) {
    const checkedUrl = validateWatchUrl(input.url);
    if (!checkedUrl.ok) check.fail("schema", "url", checkedUrl.message);
    else url = checkedUrl.url;
  }

  const maxTimeoutMs = options.maxTimeoutMs ?? WATCH_MAX_TIMEOUT_MS;
  let timeoutMs = 0;
  const rawTimeout =
    input.timeoutMs === undefined ? options.defaultTimeoutMs : input.timeoutMs;
  const timeout = check.integer(rawTimeout, "timeoutMs");
  if (timeout !== undefined) {
    if (timeout <= 0) check.fail("schema", "timeoutMs", "must be above 0");
    else if (timeout > maxTimeoutMs)
      check.fail(
        "timeout_too_long",
        "timeoutMs",
        `${timeout} ms is over ${Math.round(maxTimeoutMs / 3_600_000)} hours (${maxTimeoutMs} ms)`,
      );
    else timeoutMs = timeout;
  }

  let onTimeout: WatchMachine["onTimeout"] = "wake";
  if (input.onTimeout !== undefined) {
    if (input.onTimeout === "wake" || input.onTimeout === "block")
      onTimeout = input.onTimeout;
    else check.fail("schema", "onTimeout", 'must be "wake" or "block"');
  }

  let maxProbeFailures = DEFAULT_MAX_PROBE_FAILURES;
  if (input.maxProbeFailures !== undefined) {
    const value = check.integer(input.maxProbeFailures, "maxProbeFailures");
    if (value !== undefined && (value < 1 || value > WATCH_MAX_PROBE_FAILURES))
      check.fail(
        "schema",
        "maxProbeFailures",
        `must be from 1 to ${WATCH_MAX_PROBE_FAILURES}`,
      );
    else if (value !== undefined) maxProbeFailures = value;
  }

  const states: Record<string, WatchState> = {};
  if (!isObject(input.states) || Object.keys(input.states).length === 0)
    check.fail("schema", "states", "must be an object of named states");
  else if (Object.keys(input.states).length > WATCH_MAX_STATES)
    check.fail("schema", "states", `at most ${WATCH_MAX_STATES} states`);
  else
    for (const [name, raw] of Object.entries(input.states)) {
      const path = at("states", name);
      if (!WATCH_STATE_NAME.test(name))
        check.fail(
          "schema",
          path,
          "a state's name starts with a letter and has at most 64 letters, digits, _ . -",
        );
      if (!isObject(raw)) {
        check.fail("schema", path, "a state is an object");
        continue;
      }
      check.keys(raw, WATCH_STATE_KEYS, path);
      const state: WatchState = {
        intervalMs: DEFAULT_INTERVAL_MS,
        wake: false,
        on: [],
      };
      if (raw.label !== undefined) {
        const label = check.text(raw.label, at(path, "label"), WATCH_MAX_LABEL);
        if (label !== undefined) state.label = label;
      }
      if (raw.wake !== undefined) {
        if (typeof raw.wake !== "boolean")
          check.fail("schema", at(path, "wake"), "must be true or false");
        else state.wake = raw.wake;
      }
      if (raw.intervalMs !== undefined) {
        const interval = check.integer(raw.intervalMs, at(path, "intervalMs"));
        if (interval !== undefined && interval < WATCH_MIN_INTERVAL_MS)
          check.fail(
            "interval_too_short",
            at(path, "intervalMs"),
            `${interval} ms is under the shortest wait, ${WATCH_MIN_INTERVAL_MS} ms`,
          );
        else if (interval !== undefined && interval > maxTimeoutMs)
          check.fail(
            "schema",
            at(path, "intervalMs"),
            "is longer than a watch may last",
          );
        else if (interval !== undefined) state.intervalMs = interval;
      }
      if (raw.on !== undefined) {
        const onPath = at(path, "on");
        if (!Array.isArray(raw.on))
          check.fail("schema", onPath, "must be a list of transitions");
        else if (state.wake && raw.on.length > 0)
          check.fail(
            "schema",
            onPath,
            "a wake state ends the watch: it has no transitions",
          );
        else if (raw.on.length > WATCH_MAX_TRANSITIONS)
          check.fail(
            "schema",
            onPath,
            `at most ${WATCH_MAX_TRANSITIONS} transitions a state`,
          );
        else
          raw.on.forEach((rawMove: unknown, index) => {
            const movePath = at(onPath, index);
            if (!isObject(rawMove)) {
              check.fail(
                "schema",
                movePath,
                'a transition is { "when"?, "to", "label"? }',
              );
              return;
            }
            check.keys(rawMove, WATCH_TRANSITION_KEYS, movePath);
            if (typeof rawMove.to !== "string") {
              check.fail(
                "schema",
                at(movePath, "to"),
                "must be a state's name",
              );
              return;
            }
            const move: WatchTransition = { to: rawMove.to };
            if (rawMove.when !== undefined) {
              check.condition(rawMove.when, at(movePath, "when"), 0, false);
              move.when = rawMove.when as WatchCondition;
            }
            if (rawMove.label !== undefined) {
              const label = check.text(
                rawMove.label,
                at(movePath, "label"),
                WATCH_MAX_LABEL,
              );
              if (label !== undefined) move.label = label;
            }
            state.on.push(move);
          });
      }
      states[name] = state;
    }
  if (check.nodes > WATCH_MAX_CONDITION_NODES)
    check.fail(
      "schema",
      "states",
      `the conditions have ${check.nodes} parts; at most ${WATCH_MAX_CONDITION_NODES}`,
    );

  // The graph: every `to` names a state, and a wake state is reachable from `initial`.
  const names = Object.keys(states);
  for (const [name, state] of Object.entries(states))
    state.on.forEach(({ to }, index) => {
      if (states[to] === undefined)
        check.fail(
          "dangling_to",
          at(at(at(at("states", name), "on"), index), "to"),
          `"${to}" is not a state; the states are ${names.join(", ")}`,
        );
    });
  const warnings: string[] = [];
  if (typeof input.initial !== "string")
    check.fail("schema", "initial", "must be the name of a state");
  else if (names.length > 0 && states[input.initial] === undefined)
    check.fail(
      "dangling_to",
      "initial",
      `"${input.initial}" is not a state; the states are ${names.join(", ")}`,
    );
  else if (states[input.initial]?.wake === true)
    check.fail(
      "unreachable_wake",
      "initial",
      "the watch would start awake: initial must be a state that waits",
    );
  else if (states[input.initial] !== undefined) {
    const reached = reach(states, input.initial);
    if (![...reached].some((name) => states[name]!.wake))
      check.fail(
        "unreachable_wake",
        "initial",
        `no state with "wake": true can be reached from "${input.initial}" (it reaches ${[...reached].join(", ")}); the watch could only time out`,
      );
    for (const name of names)
      if (!reached.has(name))
        warnings.push(`"${name}" cannot be reached from "${input.initial}"`);
      else if (
        !states[name]!.wake &&
        ![...reach(states, name)].some((other) => states[other]!.wake)
      )
        warnings.push(
          `from "${name}" no wake state can be reached: a watch there only times out`,
        );
  }

  if (check.errors.length > 0 || probe === undefined)
    return { ok: false, errors: check.errors };
  return {
    ok: true,
    machine: {
      mode: "declarative",
      probe,
      initial: input.initial as string,
      states,
      handoff,
      ...(url === undefined ? {} : { url }),
      timeoutMs,
      onTimeout,
      maxProbeFailures,
    },
    warnings,
  };
}

// ---- Evaluation -----------------------------------------------------------------------------

interface Scope {
  root: unknown;
  item: unknown;
  /** Paths that led nowhere, for a dry run to point at. */
  missing: Set<string>;
}

function follow(
  value: unknown,
  path: string,
): { found: boolean; value: unknown } {
  if (path === "") return { found: true, value };
  let here = value;
  for (const key of path.split(".")) {
    if (Array.isArray(here) && /^\d+$/.test(key) && Number(key) < here.length)
      here = here[Number(key)];
    else if (isObject(here) && Object.hasOwn(here, key)) here = here[key];
    else return { found: false, value: null };
  }
  return { found: true, value: here === undefined ? null : here };
}

function read(operand: WatchOperand, scope: Scope): unknown {
  if (Array.isArray(operand)) return operand;
  if (!isObject(operand)) return operand;
  if ("path" in operand) {
    const { found, value } = follow(scope.root, operand.path);
    if (!found) scope.missing.add(operand.path);
    return value;
  }
  if ("item" in operand) {
    const { found, value } = follow(scope.item, operand.item);
    if (!found) scope.missing.add(`item.${operand.item}`);
    return value;
  }
  const [list, where] = operand.count;
  const items = read(list, scope);
  if (!Array.isArray(items)) return 0;
  if (where === undefined) return items.length;
  return items.filter((item) => holds(where, { ...scope, item })).length;
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return (
      a.length === b.length && a.every((item, index) => same(item, b[index]))
    );
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
    );
  }
  return false;
}

function order(a: unknown, b: unknown): number | undefined {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string")
    return a < b ? -1 : a > b ? 1 : 0;
  return undefined;
}

function within(haystack: unknown, needle: unknown): boolean {
  if (typeof haystack === "string")
    return typeof needle === "string" && haystack.includes(needle);
  if (Array.isArray(haystack))
    return haystack.some((item) => same(item, needle));
  return false;
}

/** Whether `condition` holds of the probe's result. Never throws. */
function holds(condition: WatchCondition, scope: Scope): boolean {
  const [op] = Object.keys(condition) as [keyof WatchCondition];
  const args = (condition as Record<string, unknown>)[op];
  switch (op) {
    case "eq":
    case "ne":
    case "gt":
    case "lt":
    case "in":
    case "contains": {
      const [a, b] = (args as [WatchOperand, WatchOperand]).map((arg) =>
        read(arg, scope),
      );
      if (op === "eq") return same(a, b);
      if (op === "ne") return !same(a, b);
      if (op === "in") return within(b, a);
      if (op === "contains") return within(a, b);
      const cmp = order(a, b);
      return cmp !== undefined && (op === "gt" ? cmp > 0 : cmp < 0);
    }
    case "some":
    case "every": {
      const [list, where] = args as [WatchOperand, WatchCondition];
      const items = read(list, scope);
      if (!Array.isArray(items)) return false;
      const test = (item: unknown): boolean => holds(where, { ...scope, item });
      return op === "some" ? items.some(test) : items.every(test);
    }
    case "and":
      return (args as WatchCondition[]).every((arg) => holds(arg, scope));
    case "or":
      return (args as WatchCondition[]).some((arg) => holds(arg, scope));
    case "not":
      return !holds(args as WatchCondition, scope);
    default:
      return false;
  }
}

/** Whether `condition` holds of `result`, and which paths in it led nowhere. */
export function evaluateCondition(
  condition: WatchCondition,
  result: unknown,
): { holds: boolean; missing: string[] } {
  const scope: Scope = { root: result, item: null, missing: new Set() };
  return { holds: holds(condition, scope), missing: [...scope.missing] };
}

interface WatchMove {
  from: string;
  to: string;
  /** The transition's label, else the state's. */
  label: string | null;
}

export type WatchDecision =
  /** The probe answered. `moves` is empty when nothing held; `state` is where the watch is now. */
  | {
      kind: "checked";
      state: string;
      phaseLabel: string | null;
      moves: WatchMove[];
      /** The watch ends here and the owner wakes. */
      wake: boolean;
      /** The wait before the next check, when it does not wake. */
      intervalMs: number;
      /** Paths the conditions read that the answer does not have (a likely typo). */
      missing: string[];
    }
  /** The probe got no answer. `exhausted`: that was one too many in a row; the watch fails. */
  | {
      kind: "probe_failed";
      state: string;
      error: string;
      failures: number;
      exhausted: boolean;
      intervalMs: number;
    };

/**
 * Bounded exponential backoff applied ONLY after consecutive probe errors (`failures >= 1`).
 * Healthy checks (`failures <= 0`) keep the state's fixed `baseIntervalMs`.
 */
export function watchProbeBackoffMs(
  baseIntervalMs: number,
  failures: number,
  capMs = WATCH_MAX_PROBE_BACKOFF_MS,
): number {
  if (failures <= 0) return baseIntervalMs;
  const cap = Math.max(baseIntervalMs, capMs);
  return Math.max(
    baseIntervalMs,
    retryDelayMs(
      { baseDelayMs: baseIntervalMs, maxAgentDelayMs: cap },
      failures + 1,
    ),
  );
}

/**
 * One check: from `state`, given what the probe answered, where the watch goes.
 *
 * A probe with no data is a failure and moves nothing (an HTTP 503 has data and is evaluated),
 * applying bounded exponential backoff until the next healthy answer resets to the state's fixed
 * `intervalMs`. With data, the first transition of the state whose condition holds is taken, then
 * the next state's, all on the same answer, until none holds, a wake state is reached, or a state
 * comes round again.
 */
export function decideWatch(
  machine: WatchMachine,
  state: string,
  result: WatchProbeResult,
  consecutiveFailures = 0,
  backoffCapMs?: number,
): WatchDecision {
  const here = machine.states[state];
  if (here === undefined)
    throw new Error(`"${state}" is not a state of this watch`);
  if (result.data === null) {
    const failures = consecutiveFailures + 1;
    return {
      kind: "probe_failed",
      state,
      error: result.error ?? "the probe got no answer",
      failures,
      exhausted: failures >= machine.maxProbeFailures,
      intervalMs: watchProbeBackoffMs(here.intervalMs, failures, backoffCapMs),
    };
  }
  const scope: Scope = { root: result, item: null, missing: new Set() };
  const moves: WatchMove[] = [];
  const seen = new Set([state]);
  let current = state;
  for (;;) {
    const from = machine.states[current]!;
    if (from.wake) break;
    const move = from.on.find(
      (move) => move.when === undefined || holds(move.when, scope),
    );
    if (move === undefined) break;
    const to = machine.states[move.to]!;
    moves.push({
      from: current,
      to: move.to,
      label: move.label ?? to.label ?? null,
    });
    current = move.to;
    if (seen.has(current)) break;
    seen.add(current);
  }
  const now = machine.states[current]!;
  return {
    kind: "checked",
    state: current,
    phaseLabel: now.label ?? null,
    moves,
    wake: now.wake,
    intervalMs: now.intervalMs,
    missing: [...scope.missing],
  };
}

// ---- Dry run --------------------------------------------------------------------------------

export type WatchProbe = (
  spec: WatchProbeSpec,
  options: { signal?: AbortSignal | undefined },
) => Promise<WatchProbeResult>;

/** The probe a machine names, through the read-only adapters. */
export function adapterProbe(deps: WatchAdapterDeps): WatchProbe {
  return (spec, options) =>
    spec.adapter === "github_pr"
      ? probeGithubPr(deps, { repo: spec.repo, number: spec.number }, options)
      : probeHttp(deps, { url: spec.url }, options);
}

export type WatchDryRun =
  | {
      ok: true;
      machine: WatchMachine;
      warnings: string[];
      result: WatchProbeResult;
      decision: Extract<WatchDecision, { kind: "checked" }>;
    }
  | { ok: false; errors: WatchTreeIssue[]; result?: WatchProbeResult };

/**
 * What `wait_external` runs while its run is still alive: the static check, one probe, and the
 * check from `initial` on its answer. A failure is said so the agent can fix the machine now; a
 * decision that wakes means there is nothing to wait for.
 */
export async function dryRunWatch(
  input: unknown,
  probe: WatchProbe,
  options: { signal?: AbortSignal | undefined } & WatchValidationOptions = {},
): Promise<WatchDryRun> {
  const validation = validateWatchMachine(input, {
    defaultTimeoutMs: options.defaultTimeoutMs,
    maxTimeoutMs: options.maxTimeoutMs,
  });
  if (!validation.ok) return validation;
  const { machine, warnings } = validation;
  const result = await probe(machine.probe, options);
  const decision = decideWatch(machine, machine.initial, result);
  if (decision.kind === "probe_failed")
    return {
      ok: false,
      errors: [
        {
          code: "probe_failed",
          path: "probe",
          message: `the first probe got no answer: ${decision.error}`,
        },
      ],
      result,
    };
  return { ok: true, machine, warnings, result, decision };
}
