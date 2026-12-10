/**
 * A scripted watch (#1285, D3 Mode 2, 3.1 and 3.2): a single-step `check(ctx)` run in a fresh
 * `Realm` per tick.
 *
 * The outer machine declares `initial`, `states` (with `label`, `intervalMs`, `wake`), `handoff`,
 * `timeoutMs`, `onTimeout`, and `maxProbeFailures`, plus `script` (ESM source exporting a default
 * `check({ state, vars, now })` function) and optional initial `vars`.
 *
 * Each tick:
 * - Creates a fresh `Realm` whose `mounts` resolve only `"eta:watch"` (wrapped `github` / `http`
 *   read-only adapters plus a deeply-frozen read-only `ctx`) and `"eta:watch-user"` (the user
 *   script). No `node:fs`, shell, passthrough builtins, or LLM are mounted; any other import fails
 *   with `not mounted`.
 * - Evaluates a tiny driver module that imports `check` from `"eta:watch-user"` and `ctx` from
 *   `"eta:watch"`, keeping `AsyncLocalStorage<EffectScope>` and the synchronous `timeoutMs` active
 *   throughout `check(ctx)`.
 * - Enforces a 2 s synchronous timeout (`module.evaluate({ timeout })`), a 15 s asynchronous
 *   `AbortController` deadline that seals the effect scope and calls `realm.kill()`, and at most 5
 *   adapter calls per tick via `RealmOptions.authorize`.
 * - Copies returned `vars` via `realm.own()` and checks that it serializes to a JSON object within
 *   {@link WATCH_CHECKPOINT_CAP} (16 KiB) for SQLite persistence.
 * - Always calls `realm.kill()` when the tick ends so 0 VMs remain resident between ticks.
 */
import type { Effect } from "@eta/harness";
import type { WatchProbe } from "./watch-tree";
import { Buffer } from "node:buffer";
import * as vm from "node:vm";
import { Realm } from "@eta/harness";
import { WATCH_CHECKPOINT_CAP } from "./watch-store";
import { WATCH_MAX_TIMEOUT_MS, WATCH_MIN_INTERVAL_MS } from "./watch-tree";

/** Wall clock for the synchronous part of a tick (catches CPU loops). */
export const WATCH_REALM_SYNC_TIMEOUT_MS = 2_000;
/** Total wall clock for a tick including async adapter calls. */
export const WATCH_REALM_ASYNC_TIMEOUT_MS = 15_000;
/** Maximum read-only adapter calls allowed in one tick. */
export const WATCH_REALM_MAX_CALLS = 5;
/** Maximum UTF-8 bytes for persisted `vars` (16 KiB). */
export const WATCH_REALM_VARS_CAP = WATCH_CHECKPOINT_CAP;

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_MAX_PROBE_FAILURES = 3;
const MAX_STATES = 32;
const MAX_LABEL = 200;
const MAX_HANDOFF = 4000;
const MAX_PROBE_FAILURES = 20;
const MAX_SCRIPT_BYTES = 64 * 1024;
const STATE_NAME = /^[a-z][\w.-]{0,63}$/i;

const encoder = new TextEncoder();

const DRIVER_SOURCE = [
  'import check from "eta:watch-user";',
  'import { ctx } from "eta:watch";',
  'if (typeof check !== "function") throw new TypeError("watch script must export a default check(ctx) function");',
  "export default await check(ctx);",
].join("\n");

// ---- Types ----------------------------------------------------------------------------------

interface EsmWatchState {
  label?: string;
  /** The wait before the next check while the watch is here. Default 60 s. */
  intervalMs: number;
  /** Reaching this state ends the watch and wakes the task. */
  wake: boolean;
}

/** A scripted watch, checked, with its defaults filled in. */
export interface EsmWatchMachine {
  mode: "esm";
  /** ESM module source exporting `default async function check({ state, vars, now })`. */
  script: string;
  initial: string;
  states: Record<string, EsmWatchState>;
  /** Initial vars (plain JSON object, <= 16 KiB). */
  vars: Record<string, unknown>;
  /** What the woken run is told to do next. */
  handoff: string;
  timeoutMs: number;
  /** `wake`: the task wakes and is told the watch ran out. `block`: the task waits for the user. */
  onTimeout: "wake" | "block";
  maxProbeFailures: number;
}

type EsmWatchIssueCode =
  | "schema"
  | "syntax"
  | "dangling_to"
  | "unreachable_wake"
  | "interval_too_short"
  | "timeout_too_long"
  | "vars_too_large"
  | "runtime_error"
  | "timeout"
  | "invalid_return";

interface EsmWatchIssue {
  code: EsmWatchIssueCode;
  path: string;
  message: string;
}

export type EsmWatchValidation =
  | {
      ok: true;
      machine: EsmWatchMachine;
      warnings: string[];
    }
  | { ok: false; errors: EsmWatchIssue[] };

interface EsmWatchMove {
  from: string;
  to: string;
  label: string | null;
}

export type EsmWatchTickResult =
  | {
      ok: true;
      state: string;
      phaseLabel: string | null;
      moves: EsmWatchMove[];
      wake: boolean;
      intervalMs: number;
      vars: Record<string, unknown>;
      extract?: unknown;
      effects: Effect[];
    }
  | {
      ok: false;
      code: "runtime_error" | "timeout" | "invalid_return" | "vars_too_large";
      error: string;
      timedOut: boolean;
      effects: Effect[];
    };

export type EsmWatchDryRun =
  | {
      ok: true;
      machine: EsmWatchMachine;
      warnings: string[];
      decision: {
        state: string;
        phaseLabel: string | null;
        moves: EsmWatchMove[];
        wake: boolean;
        intervalMs: number;
      };
      vars: Record<string, unknown>;
      extract?: unknown;
      effects: Effect[];
    }
  | {
      ok: false;
      errors: EsmWatchIssue[];
      effects?: Effect[];
    };

export interface WatchRealmOptions {
  signal?: AbortSignal | undefined;
  now?: number | undefined;
  syncTimeoutMs?: number | undefined;
  asyncTimeoutMs?: number | undefined;
  maxCalls?: number | undefined;
  onConsole?: ((level: string, line: string) => void) | undefined;
}

// ---- Helpers --------------------------------------------------------------------------------

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const at = (path: string, key: string | number): string =>
  path === "" ? String(key) : `${path}.${key}`;

const byteLength = (text: string): number => encoder.encode(text).byteLength;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function validateVarsObject(
  value: unknown,
):
  | { ok: true; vars: Record<string, unknown> }
  | { ok: false; code: "schema" | "vars_too_large"; message: string } {
  if (!isObject(value)) {
    return {
      ok: false,
      code: "schema",
      message: "vars must be a JSON object",
    };
  }
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch (error) {
    return {
      ok: false,
      code: "schema",
      message: `vars is not JSON-serializable: ${errorMessage(error)}`,
    };
  }
  const size = byteLength(json);
  if (size > WATCH_REALM_VARS_CAP) {
    return {
      ok: false,
      code: "vars_too_large",
      message: `vars takes ${size} bytes; at most ${WATCH_REALM_VARS_CAP} bytes are kept`,
    };
  }
  return { ok: true, vars: JSON.parse(json) as Record<string, unknown> };
}

/** Fit an extracted value into a `{ data }` object within `WATCH_CHECKPOINT_CAP`. */
export function fitWatchExtract(extract: unknown): Record<string, unknown> {
  const wrapped = { data: extract };
  let json: string;
  try {
    json = JSON.stringify(wrapped);
  } catch {
    return { data: String(extract) };
  }
  if (byteLength(json) <= WATCH_CHECKPOINT_CAP) {
    return JSON.parse(json) as Record<string, unknown>;
  }
  const raw = typeof extract === "string" ? extract : JSON.stringify(extract);
  const limit = WATCH_CHECKPOINT_CAP - 128;
  const cut = Buffer.from(raw, "utf8")
    .subarray(0, Math.max(0, limit))
    .toString("utf8")
    .replace(/\uFFFD+$/, "");
  return { data: `${cut}… (truncated)`, truncated: true };
}

/** Cap effects so they never blow past SQLite's `WATCH_CHECKPOINT_CAP`. */
function fitEffects(effects: Effect[]): Effect[] {
  let kept = effects;
  while (
    kept.length > 0 &&
    byteLength(JSON.stringify(kept)) > WATCH_CHECKPOINT_CAP
  ) {
    kept = kept.slice(0, Math.floor(kept.length * 0.75));
  }
  return kept;
}

// ---- Static validation ----------------------------------------------------------------------

/** Checks an `esm` watch spec (schema, wake states, bounds, initial vars, ESM syntax). */
export function validateEsmWatchMachine(input: unknown): EsmWatchValidation {
  const errors: EsmWatchIssue[] = [];
  const fail = (code: EsmWatchIssueCode, path: string, message: string) => {
    errors.push({ code, path, message });
  };

  if (!isObject(input)) {
    return {
      ok: false,
      errors: [
        { code: "schema", path: "", message: "a watch is a JSON object" },
      ],
    };
  }

  const allowedTop = [
    "mode",
    "script",
    "initial",
    "states",
    "vars",
    "handoff",
    "timeoutMs",
    "onTimeout",
    "maxProbeFailures",
  ];
  for (const key of Object.keys(input)) {
    if (!allowedTop.includes(key)) {
      fail(
        "schema",
        key,
        `unknown field "${key}"; expected one of ${allowedTop.join(", ")}`,
      );
    }
  }

  if (input.mode !== "esm") {
    fail("schema", "mode", 'must be "esm"');
  }

  let script = "";
  if (typeof input.script !== "string" || input.script.trim() === "") {
    fail("schema", "script", "must be a non-empty ESM source string");
  } else if (byteLength(input.script) > MAX_SCRIPT_BYTES) {
    fail("schema", "script", `must be at most ${MAX_SCRIPT_BYTES} bytes`);
  } else {
    script = input.script;
    const parser = new Realm({ name: "watch-parse", onConsole: () => {} });
    try {
      if (!parser.parses(script)) {
        fail("syntax", "script", "script does not parse as valid ESM syntax");
      }
    } catch (error) {
      fail("syntax", "script", `syntax error: ${errorMessage(error)}`);
    } finally {
      parser.kill();
    }
  }

  let handoff = "";
  if (input.handoff !== undefined) {
    if (typeof input.handoff !== "string") {
      fail("schema", "handoff", "must be a string");
    } else if (input.handoff.length > MAX_HANDOFF) {
      fail("schema", "handoff", `must be at most ${MAX_HANDOFF} characters`);
    } else {
      handoff = input.handoff;
    }
  }

  let timeoutMs = 0;
  if (
    typeof input.timeoutMs !== "number" ||
    !Number.isSafeInteger(input.timeoutMs)
  ) {
    fail("schema", "timeoutMs", "must be a whole number");
  } else if (input.timeoutMs <= 0) {
    fail("schema", "timeoutMs", "must be above 0");
  } else if (input.timeoutMs > WATCH_MAX_TIMEOUT_MS) {
    fail(
      "timeout_too_long",
      "timeoutMs",
      `${input.timeoutMs} ms is over 24 hours (${WATCH_MAX_TIMEOUT_MS} ms)`,
    );
  } else {
    timeoutMs = input.timeoutMs;
  }

  let onTimeout: EsmWatchMachine["onTimeout"] = "wake";
  if (input.onTimeout !== undefined) {
    if (input.onTimeout === "wake" || input.onTimeout === "block") {
      onTimeout = input.onTimeout;
    } else {
      fail("schema", "onTimeout", 'must be "wake" or "block"');
    }
  }

  let maxProbeFailures = DEFAULT_MAX_PROBE_FAILURES;
  if (input.maxProbeFailures !== undefined) {
    if (
      typeof input.maxProbeFailures !== "number" ||
      !Number.isSafeInteger(input.maxProbeFailures)
    ) {
      fail("schema", "maxProbeFailures", "must be a whole number");
    } else if (
      input.maxProbeFailures < 1 ||
      input.maxProbeFailures > MAX_PROBE_FAILURES
    ) {
      fail(
        "schema",
        "maxProbeFailures",
        `must be from 1 to ${MAX_PROBE_FAILURES}`,
      );
    } else {
      maxProbeFailures = input.maxProbeFailures;
    }
  }

  let vars: Record<string, unknown> = {};
  if (input.vars !== undefined) {
    const checked = validateVarsObject(input.vars);
    if (!checked.ok) {
      fail(checked.code, "vars", checked.message);
    } else {
      vars = checked.vars;
    }
  }

  const states: Record<string, EsmWatchState> = {};
  if (!isObject(input.states) || Object.keys(input.states).length === 0) {
    fail("schema", "states", "must be an object of named states");
  } else if (Object.keys(input.states).length > MAX_STATES) {
    fail("schema", "states", `at most ${MAX_STATES} states`);
  } else {
    for (const [name, raw] of Object.entries(input.states)) {
      const path = at("states", name);
      if (!STATE_NAME.test(name)) {
        fail(
          "schema",
          path,
          "a state's name starts with a letter and has at most 64 letters, digits, _ . -",
        );
      }
      if (!isObject(raw)) {
        fail("schema", path, "a state is an object");
        continue;
      }
      const allowedState = ["label", "intervalMs", "wake"];
      for (const key of Object.keys(raw)) {
        if (!allowedState.includes(key)) {
          fail(
            "schema",
            at(path, key),
            `unknown field "${key}"; expected one of ${allowedState.join(", ")}`,
          );
        }
      }
      const state: EsmWatchState = {
        intervalMs: DEFAULT_INTERVAL_MS,
        wake: false,
      };
      if (raw.label !== undefined) {
        if (typeof raw.label !== "string") {
          fail("schema", at(path, "label"), "must be a string");
        } else if (raw.label.length > MAX_LABEL) {
          fail(
            "schema",
            at(path, "label"),
            `must be at most ${MAX_LABEL} characters`,
          );
        } else {
          state.label = raw.label;
        }
      }
      if (raw.wake !== undefined) {
        if (typeof raw.wake !== "boolean") {
          fail("schema", at(path, "wake"), "must be true or false");
        } else {
          state.wake = raw.wake;
        }
      }
      if (raw.intervalMs !== undefined) {
        if (
          typeof raw.intervalMs !== "number" ||
          !Number.isSafeInteger(raw.intervalMs)
        ) {
          fail("schema", at(path, "intervalMs"), "must be a whole number");
        } else if (raw.intervalMs < WATCH_MIN_INTERVAL_MS) {
          fail(
            "interval_too_short",
            at(path, "intervalMs"),
            `${raw.intervalMs} ms is under the shortest wait, ${WATCH_MIN_INTERVAL_MS} ms`,
          );
        } else if (raw.intervalMs > WATCH_MAX_TIMEOUT_MS) {
          fail(
            "schema",
            at(path, "intervalMs"),
            "is longer than a watch may last",
          );
        } else {
          state.intervalMs = raw.intervalMs;
        }
      }
      states[name] = state;
    }
  }

  const names = Object.keys(states);
  if (names.length > 0 && !names.some((name) => states[name]!.wake)) {
    fail(
      "unreachable_wake",
      "states",
      'states must contain at least one state with "wake": true',
    );
  }

  if (typeof input.initial !== "string") {
    fail("schema", "initial", "must be the name of a state");
  } else if (names.length > 0 && states[input.initial] === undefined) {
    fail(
      "dangling_to",
      "initial",
      `"${input.initial}" is not a state; the states are ${names.join(", ")}`,
    );
  } else if (states[input.initial]?.wake === true) {
    fail(
      "unreachable_wake",
      "initial",
      "the watch would start awake: initial must be a state that waits",
    );
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    machine: {
      mode: "esm",
      script,
      initial: input.initial as string,
      states,
      vars,
      handoff,
      timeoutMs,
      onTimeout,
      maxProbeFailures,
    },
    warnings: [],
  };
}

// ---- Single-step WatchRealm execution -------------------------------------------------------

function parseGithubPrArgs(
  first: unknown,
  second: unknown,
): { repo: string; number: number } {
  if (typeof first === "string" && typeof second === "number") {
    return { repo: first, number: second };
  }
  if (
    isObject(first) &&
    typeof first.repo === "string" &&
    typeof first.number === "number"
  ) {
    return { repo: first.repo, number: first.number };
  }
  throw new TypeError(
    "github.pr expects (repo: string, number: number) or ({ repo, number })",
  );
}

function parseHttpGetArgs(first: unknown): { url: string } {
  if (typeof first === "string") return { url: first };
  if (isObject(first) && typeof first.url === "string") {
    return { url: first.url };
  }
  throw new TypeError("http.get expects (url: string) or ({ url })");
}

/**
 * Runs one tick of `machine.script` inside a fresh `Realm` and kills the realm before returning.
 * Never throws; runtime errors, forbidden imports, quota denials, invalid return shapes and
 * timeouts are returned as `{ ok: false, ... }`.
 */
export async function runWatchRealm(
  machine: EsmWatchMachine,
  state: string,
  vars: Record<string, unknown>,
  probe: WatchProbe,
  options: WatchRealmOptions = {},
): Promise<EsmWatchTickResult> {
  if (!Object.hasOwn(machine.states, state)) {
    return {
      ok: false,
      code: "invalid_return",
      error: `"${state}" is not a state of this watch`,
      timedOut: false,
      effects: [],
    };
  }

  const syncTimeoutMs = options.syncTimeoutMs ?? WATCH_REALM_SYNC_TIMEOUT_MS;
  const asyncTimeoutMs = options.asyncTimeoutMs ?? WATCH_REALM_ASYNC_TIMEOUT_MS;
  const maxCalls = options.maxCalls ?? WATCH_REALM_MAX_CALLS;
  const now = options.now ?? Date.now();

  let calls = 0;
  let scopeHandle: { seal: () => Effect[] } | undefined;

  const realm = new Realm({
    name: "watch",
    onConsole: options.onConsole ?? (() => {}),
    authorize: () => {
      if (calls >= maxCalls) {
        return `adapter call quota exceeded (at most ${maxCalls} calls per tick)`;
      }
      calls += 1;
      return undefined;
    },
    mounts: (r) => {
      const prBinding = r.binding(
        "watch.github.pr",
        async (first: unknown, second?: unknown) => {
          const input = parseGithubPrArgs(first, second);
          const result = await probe(
            { adapter: "github_pr", repo: input.repo, number: input.number },
            { signal: r.signal },
          );
          if (r.killed) throw new Error("the realm was killed");
          return r.own(result);
        },
        (first: unknown, second?: unknown) => {
          try {
            const { repo, number } = parseGithubPrArgs(first, second);
            return `${repo}#${number}`;
          } catch {
            return "invalid args";
          }
        },
      );

      const getBinding = r.binding(
        "watch.http.get",
        async (first: unknown) => {
          const { url } = parseHttpGetArgs(first);
          const result = await probe(
            { adapter: "http", url },
            { signal: r.signal },
          );
          if (r.killed) throw new Error("the realm was killed");
          return r.own(result);
        },
        (first: unknown) => {
          try {
            return parseHttpGetArgs(first).url;
          } catch {
            return "invalid args";
          }
        },
      );

      // Build frozen containers inside the realm so their prototypes belong to the realm.
      const github = (
        vm.runInContext("(pr) => Object.freeze({ pr })", r.context) as (
          pr: unknown,
        ) => unknown
      )(prBinding);
      const http = (
        vm.runInContext("(get) => Object.freeze({ get })", r.context) as (
          get: unknown,
        ) => unknown
      )(getBinding);
      const ctx = (
        vm.runInContext(
          `(raw) => {
            const freeze = (v) => {
              if (v !== null && typeof v === "object") {
                Object.freeze(v);
                for (const k of Object.keys(v)) freeze(v[k]);
              }
              return v;
            };
            return freeze(JSON.parse(raw));
          }`,
          r.context,
        ) as (raw: string) => unknown
      )(JSON.stringify({ state, vars, now }));

      const watchModule = r.synthetic("eta:watch", { github, http, ctx });
      let userModule: vm.Module | undefined;

      return (specifier) => {
        if (specifier === "eta:watch") return watchModule;
        if (specifier === "eta:watch-user") {
          if (userModule === undefined) {
            userModule = new vm.SourceTextModule(machine.script, {
              context: r.context,
              identifier: "watch-user.mjs",
              importModuleDynamically: async (inner: string) => {
                if (inner === "eta:watch") {
                  if (watchModule.status === "unlinked") {
                    await watchModule.link(() => {
                      throw new Error("unexpected link");
                    });
                  }
                  if (watchModule.status === "linked") {
                    await watchModule.evaluate();
                  }
                  return watchModule;
                }
                throw new Error(
                  `cannot import "${inner}" from watch-user.mjs: not mounted`,
                );
              },
            });
          }
          return userModule;
        }
        return undefined;
      };
    },
  });

  const controller = new AbortController();
  let timedOut = false;
  let sealedEffects: Effect[] | undefined;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(
      new Error(`watch script timed out after ${asyncTimeoutMs} ms`),
    );
  }, asyncTimeoutMs);

  const onExternalAbort = () => {
    controller.abort(
      options.signal?.reason ?? new Error("watch check aborted"),
    );
  };
  if (options.signal !== undefined) {
    if (options.signal.aborted) onExternalAbort();
    else
      options.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const abortPromise = new Promise<never>((_resolve, reject) => {
    const onAbort = () => {
      sealedEffects = scopeHandle?.seal();
      realm.kill();
      const reason = controller.signal.reason;
      reject(reason instanceof Error ? reason : new Error(String(reason)));
    };
    if (controller.signal.aborted) onAbort();
    else controller.signal.addEventListener("abort", onAbort, { once: true });
  });

  try {
    const evalPromise = realm.evaluate(DRIVER_SOURCE, {
      identifier: "watch-driver.mjs",
      timeoutMs: syncTimeoutMs,
      onScope: (handle) => {
        scopeHandle = handle;
      },
    });
    // Avoid unhandled rejection if the async timeout aborts and wins the race first.
    evalPromise.catch(() => {});

    const evaluation = await Promise.race([evalPromise, abortPromise]);
    const effects = fitEffects(evaluation.effects);

    // Copy and validate the return value before killing the realm.
    const rawValue = evaluation.value;
    if (
      rawValue === null ||
      rawValue === undefined ||
      typeof rawValue !== "object" ||
      Array.isArray(rawValue)
    ) {
      return {
        ok: false,
        code: "invalid_return",
        error:
          "check(ctx) must return an object { to, label?, vars?, extract? }",
        timedOut: false,
        effects,
      };
    }

    const record = rawValue as Record<string, unknown>;
    const to = record.to;
    if (typeof to !== "string" || !Object.hasOwn(machine.states, to)) {
      const declared = Object.keys(machine.states).join(", ");
      return {
        ok: false,
        code: "invalid_return",
        error: `returned state ${JSON.stringify(to)} is not in declared states (${declared})`,
        timedOut: false,
        effects,
      };
    }

    let label: string | undefined;
    if (record.label !== undefined && record.label !== null) {
      if (typeof record.label !== "string") {
        return {
          ok: false,
          code: "invalid_return",
          error: "returned label must be a string",
          timedOut: false,
          effects,
        };
      }
      if (record.label.length > MAX_LABEL) {
        return {
          ok: false,
          code: "invalid_return",
          error: `returned label must be at most ${MAX_LABEL} characters`,
          timedOut: false,
          effects,
        };
      }
      label = record.label;
    }

    let nextVars = vars;
    if (record.vars !== undefined) {
      let ownedVars: unknown;
      try {
        ownedVars = realm.own(record.vars);
      } catch (error) {
        return {
          ok: false,
          code: "invalid_return",
          error: `returned vars is not JSON-serializable: ${errorMessage(error)}`,
          timedOut: false,
          effects,
        };
      }
      const checkedVars = validateVarsObject(ownedVars);
      if (!checkedVars.ok) {
        return {
          ok: false,
          code:
            checkedVars.code === "vars_too_large"
              ? "vars_too_large"
              : "invalid_return",
          error: checkedVars.message,
          timedOut: false,
          effects,
        };
      }
      nextVars = checkedVars.vars;
    }

    let extract: unknown;
    let hasExtract = false;
    if (record.extract !== undefined) {
      hasExtract = true;
      try {
        extract = JSON.parse(JSON.stringify(realm.own(record.extract)));
      } catch (error) {
        return {
          ok: false,
          code: "invalid_return",
          error: `returned extract is not JSON-serializable: ${errorMessage(error)}`,
          timedOut: false,
          effects,
        };
      }
    }

    const target = machine.states[to]!;
    const phaseLabel = label ?? target.label ?? null;
    const moves: EsmWatchMove[] =
      to !== state ? [{ from: state, to, label: phaseLabel }] : [];

    return {
      ok: true,
      state: to,
      phaseLabel,
      moves,
      wake: target.wake,
      intervalMs: target.intervalMs,
      vars: nextVars,
      ...(hasExtract ? { extract } : {}),
      effects,
    };
  } catch (error) {
    const effects = fitEffects(sealedEffects ?? scopeHandle?.seal() ?? []);
    const msg = errorMessage(error);
    const isSyncTimeout = /timed out|execution timed out/i.test(msg);
    const isTimeout = timedOut || isSyncTimeout;
    return {
      ok: false,
      code: isTimeout ? "timeout" : "runtime_error",
      error: msg,
      timedOut: isTimeout,
      effects,
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
    if (!realm.killed) {
      scopeHandle?.seal();
      realm.kill();
    }
  }
}

// ---- Dry run --------------------------------------------------------------------------------

/**
 * What `wait_external` runs for `mode: "esm"` while the run is still alive:
 * static validation + `realm.parses(script)` + one synchronous dry-run tick in a fresh WatchRealm.
 */
export async function dryRunEsmWatch(
  input: unknown,
  probe: WatchProbe,
  options: WatchRealmOptions = {},
): Promise<EsmWatchDryRun> {
  const validation = validateEsmWatchMachine(input);
  if (!validation.ok) return validation;
  const { machine, warnings } = validation;
  const tick = await runWatchRealm(
    machine,
    machine.initial,
    machine.vars,
    probe,
    options,
  );
  if (!tick.ok) {
    return {
      ok: false,
      errors: [
        {
          code: tick.code,
          path: tick.code === "vars_too_large" ? "vars" : "script",
          message: tick.error,
        },
      ],
      effects: tick.effects,
    };
  }
  return {
    ok: true,
    machine,
    warnings,
    decision: {
      state: tick.state,
      phaseLabel: tick.phaseLabel,
      moves: tick.moves,
      wake: tick.wake,
      intervalMs: tick.intervalMs,
    },
    vars: tick.vars,
    ...(Object.hasOwn(tick, "extract") ? { extract: tick.extract } : {}),
    effects: tick.effects,
  };
}
