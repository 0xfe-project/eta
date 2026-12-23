/**
 * A scripted watch (#1285, D3 Mode 2, 3.1 and 3.2; Watch/Automation Phase 1): a single-step
 * `check(ctx)` run in a fresh `Realm` per tick.
 *
 * Used by both:
 * - Task `wait_external` (`mode: "esm"`, {@link runWatchRealm} / {@link dryRunEsmWatch})
 * - Routine 0-token pre-check `watch` triggers ({@link runRoutineWatchRealm} / {@link dryRunRoutineWatch})
 *
 * Each tick:
 * - Creates a fresh `Realm` whose `mounts` resolve only `"eta:watch"` (wrapped `github` / `http` /
 *   read-only `board` adapters plus a deeply-frozen read-only `ctx`) and `"eta:watch-user"` (the
 *   user script). No `node:fs`, shell, passthrough builtins, or LLM are mounted; any other import
 *   fails with `not mounted`. Never exports `eta` so it never collides with global `eta` in
 *   `@eta/harness` / `esmrun`.
 * - Evaluates a tiny driver module that imports `check` (default or named export) from
 *   `"eta:watch-user"` and `ctx` from `"eta:watch"`, keeping `AsyncLocalStorage<EffectScope>` and
 *   the synchronous `timeoutMs` active throughout `check(ctx)`.
 * - Enforces a 2 s synchronous timeout (`module.evaluate({ timeout })`), a 15 s asynchronous
 *   `AbortController` deadline that seals the effect scope and calls `realm.kill()`, and at most 5
 *   adapter calls per tick via `RealmOptions.authorize`.
 * - Copies returned `vars` via `realm.own()` and checks that it serializes to a JSON object within
 *   {@link WATCH_CHECKPOINT_CAP} (16 KiB) for SQLite persistence.
 * - Always calls `realm.kill()` when the tick ends so 0 VMs remain resident between ticks.
 */
import type { BoardTaskStatus } from "@eta/client-contracts";
import type { Effect } from "@eta/harness";
import type { TaskRecord, TaskStore } from "../tasks/store";
import type { WatchLink } from "./link";
import type { WatchProbe, WatchValidationOptions } from "./tree";
import { Buffer } from "node:buffer";
import * as vm from "node:vm";
import { Realm } from "@eta/harness";
import { scrub } from "../diagnostics/scrub";
import {
  githubPrChecksLink,
  validateProbedLink,
  validateWatchUrl,
} from "./link";
import { WATCH_CHECKPOINT_CAP } from "./store";
import {
  WATCH_MAX_HANDOFF,
  WATCH_MAX_LABEL,
  WATCH_MAX_PROBE_FAILURES,
  WATCH_MAX_STATES,
  WATCH_MAX_TIMEOUT_MS,
  WATCH_MIN_INTERVAL_MS,
  WATCH_STATE_NAME,
} from "./tree";

/** Wall clock for the synchronous part of a tick (catches CPU loops). */
export const WATCH_REALM_SYNC_TIMEOUT_MS = 2_000;
/** Total wall clock for a tick including async adapter calls. */
export const WATCH_REALM_ASYNC_TIMEOUT_MS = 15_000;
/** Maximum read-only adapter calls allowed in one tick. */
export const WATCH_REALM_MAX_CALLS = 5;
/** Maximum UTF-8 bytes for persisted `vars` (16 KiB). */
const WATCH_REALM_VARS_CAP = WATCH_CHECKPOINT_CAP;

/** Allowed module specifiers inside watch scripts. */
const WATCH_SCRIPT_ALLOWED_IMPORTS = ["eta:watch"] as const;

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_MAX_PROBE_FAILURES = 3;
/** The most a watch script may take, as UTF-8 bytes. */
export const ESM_MAX_SCRIPT_BYTES = 64 * 1024;
const MAX_SCRIPT_BYTES = ESM_MAX_SCRIPT_BYTES;

/** The fields an esm watch may have (what `persisted` adds is not what a caller sends). */
export const ESM_WATCH_KEYS = [
  "mode",
  "script",
  "initial",
  "states",
  "vars",
  "handoff",
  "timeoutMs",
  "onTimeout",
  "maxProbeFailures",
] as const;
/** The fields an esm state may have: no transitions, the script moves the watch itself. */
export const ESM_STATE_KEYS = ["label", "intervalMs", "wake"] as const;
const MAX_EVENT_ID_CHARS = 200;
const DEFAULT_BOARD_LIST_LIMIT = 200;
const MAX_BOARD_LIST_LIMIT = 500;
const MAX_BOARD_FIELD_CHARS = 4_000;
const MAX_BOARD_TEXT_CHARS = 8_000;
const GITHUB_PR_URL_RE =
  /https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/gi;

const encoder = new TextEncoder();

const DRIVER_SOURCE = [
  'import * as userMod from "eta:watch-user";',
  'import { ctx } from "eta:watch";',
  'const check = typeof userMod.default === "function" ? userMod.default : userMod.check;',
  'if (typeof check !== "function") throw new TypeError("watch script must export a default or named check(ctx) function");',
  "export default await check(ctx);",
].join("\n");

// ---- Types ----------------------------------------------------------------------------------

interface EsmWatchState {
  label?: string;
  /** The wait before the next check while the watch is here. Default 60 s. */
  intervalMs: number;
  /** Reaching this state ends the watch and wakes the owner. */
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
  /** Optional explicit http(s) URL shown on the external wait card. */
  url?: string | undefined;
  /** Most recent GitHub PR checks link observed via `github.pr(...)`. */
  probedLink?: WatchLink | undefined;
  timeoutMs: number;
  /** `wake`: the owner wakes and is told the watch ran out. `block`: the task waits for the user. */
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
      probedLink?: WatchLink;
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
      probedLink?: WatchLink;
      effects: Effect[];
    }
  | {
      ok: false;
      errors: EsmWatchIssue[];
      effects?: Effect[];
    };

interface WatchBoardTaskView {
  id: string;
  number: number;
  title: string;
  status: BoardTaskStatus;
  createdAt: number;
  updatedAt: number;
  description: string;
  lastSummary: string | null;
  prUrls: string[];
  text: string;
  archived: boolean;
  archivedAt: number | null;
  assigneeAgentId: string | null;
  conversationId: string | null;
  parentId: string | null;
}

interface WatchBoardListFilter {
  status?: string | string[] | undefined;
  archived?: boolean | "include" | "only" | "exclude" | undefined;
  updatedBefore?: number | undefined;
  updatedAfter?: number | undefined;
  conversationId?: string | undefined;
  parentId?: string | null | undefined;
  assigneeAgentId?: string | null | undefined;
  limit?: number | undefined;
}

export interface WatchBoardAdapter {
  listTasks: (
    filter?: WatchBoardListFilter,
  ) => WatchBoardTaskView[] | Promise<WatchBoardTaskView[]>;
  getTask: (
    numberOrId: string | number,
  ) => WatchBoardTaskView | null | Promise<WatchBoardTaskView | null>;
}

export interface WatchRealmOptions {
  board?: WatchBoardAdapter | undefined;
  signal?: AbortSignal | undefined;
  now?: number | undefined;
  syncTimeoutMs?: number | undefined;
  asyncTimeoutMs?: number | undefined;
  maxCalls?: number | undefined;
  onConsole?: ((level: string, line: string) => void) | undefined;
}

export type RoutineWatchTickResult =
  | {
      ok: true;
      trigger: boolean;
      payload?: unknown;
      vars: Record<string, unknown>;
      eventId?: string;
      effects: Effect[];
    }
  | {
      ok: false;
      code: "runtime_error" | "timeout" | "invalid_return" | "vars_too_large";
      error: string;
      timedOut: boolean;
      effects: Effect[];
    };

export type RoutineWatchDryRun =
  | {
      ok: true;
      trigger: boolean;
      payload?: unknown;
      vars: Record<string, unknown>;
      eventId?: string;
      effects: Effect[];
    }
  | {
      ok: false;
      errors: {
        code:
          | "schema"
          | "syntax"
          | "forbidden_import"
          | "vars_too_large"
          | "runtime_error"
          | "timeout"
          | "invalid_return";
        path: string;
        message: string;
      }[];
      effects?: Effect[];
    };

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

/** Validates persisted watch `vars` as a plain JSON object within {@link WATCH_REALM_VARS_CAP}. */
export function validateWatchVars(
  value: unknown,
):
  | { ok: true; vars: Record<string, unknown> }
  | { ok: false; code: "schema" | "vars_too_large"; message: string } {
  return validateVarsObject(value);
}

/** Checks static syntax, size, and allowed imports (`"eta:watch"` only) for a routine watch script. */
export function validateWatchScript(
  input: unknown,
  options: { maxBytes?: number | undefined } = {},
):
  | { ok: true; script: string }
  | {
      ok: false;
      code: "schema" | "syntax" | "forbidden_import";
      message: string;
    } {
  const maxBytes = options.maxBytes ?? MAX_SCRIPT_BYTES;
  if (typeof input !== "string" || input.trim() === "") {
    return {
      ok: false,
      code: "schema",
      message: "script must be a non-empty ESM source string",
    };
  }
  if (byteLength(input) > maxBytes) {
    return {
      ok: false,
      code: "schema",
      message: `script must be at most ${maxBytes} bytes`,
    };
  }
  const parser = new Realm({ name: "watch-parse", onConsole: () => {} });
  try {
    let mod: vm.SourceTextModule;
    try {
      mod = new vm.SourceTextModule(input, {
        context: parser.context,
        identifier: "watch-user.mjs",
      });
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error as Error).name === "SyntaxError"
      ) {
        return {
          ok: false,
          code: "syntax",
          message: `syntax error: ${errorMessage(error)}`,
        };
      }
      return {
        ok: false,
        code: "syntax",
        message: `syntax error: ${errorMessage(error)}`,
      };
    }
    for (const specifier of mod.dependencySpecifiers) {
      if (
        !(WATCH_SCRIPT_ALLOWED_IMPORTS as readonly string[]).includes(specifier)
      ) {
        return {
          ok: false,
          code: "forbidden_import",
          message: `forbidden import "${specifier}": watch scripts may only import from "eta:watch"`,
        };
      }
    }
    return { ok: true, script: input };
  } finally {
    parser.kill();
  }
}

function capChars(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 1) return text.slice(0, Math.max(0, max));
  return `${text.slice(0, max - 1)}…`;
}

function extractGithubPrUrls(
  texts: readonly (string | null | undefined)[],
): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    if (typeof text !== "string" || text === "") continue;
    for (const match of text.matchAll(GITHUB_PR_URL_RE)) {
      const url = match[0];
      const key = url.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      urls.push(url);
    }
  }
  return urls;
}

/** Builds the read-only `board` adapter exposed on `"eta:watch"`. */
export function createWatchBoardAdapter(
  tasks: Pick<TaskStore, "list" | "find" | "activity">,
): WatchBoardAdapter {
  const toView = (task: TaskRecord): WatchBoardTaskView => {
    const activities = tasks.activity(task.id);
    const commentBodies = activities
      .filter(
        (entry): entry is typeof entry & { body: string } =>
          entry.kind === "comment" &&
          typeof entry.body === "string" &&
          entry.body.trim() !== "",
      )
      .map((entry) => scrub(entry.body.trim(), []));
    const cleanTitle = scrub(task.title, []);
    const cleanDescription = scrub(task.description, []);
    const rawLastSummary =
      commentBodies.length > 0
        ? commentBodies[commentBodies.length - 1]!
        : null;
    const prUrls = extractGithubPrUrls([
      cleanTitle,
      cleanDescription,
      ...commentBodies,
    ]);
    const description = capChars(cleanDescription, MAX_BOARD_FIELD_CHARS);
    const lastSummary =
      rawLastSummary === null
        ? null
        : capChars(rawLastSummary, MAX_BOARD_FIELD_CHARS);
    const combined = [cleanTitle, description, lastSummary]
      .filter((part): part is string => part !== null && part !== "")
      .join("\n\n");
    let text = capChars(combined, MAX_BOARD_TEXT_CHARS);
    const missingUrls = prUrls.filter((url) => !text.includes(url));
    if (missingUrls.length > 0) {
      const urlSuffix = `\n\n${missingUrls.join("\n")}`;
      const room = Math.max(0, MAX_BOARD_TEXT_CHARS - urlSuffix.length);
      text =
        room === 0
          ? capChars(missingUrls.join("\n"), MAX_BOARD_TEXT_CHARS)
          : `${capChars(text, room)}${urlSuffix}`;
    }
    const archivedAt = task.archivedAt ?? null;
    return {
      id: task.id,
      number: task.number,
      title: cleanTitle,
      status: task.status,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      description,
      lastSummary,
      prUrls,
      text,
      archived: archivedAt !== null,
      archivedAt,
      assigneeAgentId: task.assigneeAgentId,
      conversationId: task.conversationId,
      parentId: task.parentId,
    };
  };

  return {
    listTasks(filter) {
      const archivedMode = filter?.archived;
      const statusFilter = filter?.status;
      const statuses =
        typeof statusFilter === "string"
          ? [statusFilter]
          : Array.isArray(statusFilter)
            ? statusFilter
            : undefined;
      const limit = Math.min(
        MAX_BOARD_LIST_LIMIT,
        Math.max(1, filter?.limit ?? DEFAULT_BOARD_LIST_LIMIT),
      );

      const matched: TaskRecord[] = [];
      for (const task of tasks.list()) {
        const isArchived =
          task.archivedAt !== null && task.archivedAt !== undefined;
        if (archivedMode === true || archivedMode === "only") {
          if (!isArchived) continue;
        } else if (archivedMode !== "include") {
          if (isArchived) continue;
        }
        if (statuses !== undefined && !statuses.includes(task.status)) continue;
        if (
          filter?.updatedBefore !== undefined &&
          !(task.updatedAt < filter.updatedBefore)
        ) {
          continue;
        }
        if (
          filter?.updatedAfter !== undefined &&
          !(task.updatedAt > filter.updatedAfter)
        ) {
          continue;
        }
        if (
          filter?.conversationId !== undefined &&
          task.conversationId !== filter.conversationId
        ) {
          continue;
        }
        if (
          filter?.parentId !== undefined &&
          task.parentId !== filter.parentId
        ) {
          continue;
        }
        if (
          filter?.assigneeAgentId !== undefined &&
          task.assigneeAgentId !== filter.assigneeAgentId
        ) {
          continue;
        }
        matched.push(task);
        if (matched.length >= limit) break;
      }
      return matched.map(toView);
    },
    getTask(numberOrId) {
      const target =
        typeof numberOrId === "number" ? String(numberOrId) : numberOrId;
      const record = tasks.find(target);
      return record === undefined ? null : toView(record);
    },
  };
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
export function validateEsmWatchMachine(
  input: unknown,
  options: WatchValidationOptions = {},
): EsmWatchValidation {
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

  const persisted = options.persisted === true;
  const allowedTop: readonly string[] = [
    ...ESM_WATCH_KEYS,
    ...(persisted ? ["url", "probedLink"] : []),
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
    } else if (input.handoff.length > WATCH_MAX_HANDOFF) {
      fail(
        "schema",
        "handoff",
        `must be at most ${WATCH_MAX_HANDOFF} characters`,
      );
    } else {
      handoff = input.handoff;
    }
  }

  let url: string | undefined;
  if (persisted && input.url !== undefined) {
    const checkedUrl = validateWatchUrl(input.url);
    if (!checkedUrl.ok) fail("schema", "url", checkedUrl.message);
    else url = checkedUrl.url;
  }

  let probedLink: WatchLink | undefined;
  if (persisted && input.probedLink !== undefined) {
    probedLink = validateProbedLink(input.probedLink);
    if (probedLink === undefined) {
      fail(
        "schema",
        "probedLink",
        "must be { label: string, url: http(s) URL }",
      );
    }
  }

  const maxTimeoutMs = options.maxTimeoutMs ?? WATCH_MAX_TIMEOUT_MS;
  let timeoutMs = 0;
  const rawTimeout =
    input.timeoutMs === undefined ? options.defaultTimeoutMs : input.timeoutMs;
  if (typeof rawTimeout !== "number" || !Number.isSafeInteger(rawTimeout)) {
    fail("schema", "timeoutMs", "must be a whole number");
  } else if (rawTimeout <= 0) {
    fail("schema", "timeoutMs", "must be above 0");
  } else if (rawTimeout > maxTimeoutMs) {
    fail(
      "timeout_too_long",
      "timeoutMs",
      `${rawTimeout} ms is over ${Math.round(maxTimeoutMs / 3_600_000)} hours (${maxTimeoutMs} ms)`,
    );
  } else {
    timeoutMs = rawTimeout;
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
      input.maxProbeFailures > WATCH_MAX_PROBE_FAILURES
    ) {
      fail(
        "schema",
        "maxProbeFailures",
        `must be from 1 to ${WATCH_MAX_PROBE_FAILURES}`,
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
  } else if (Object.keys(input.states).length > WATCH_MAX_STATES) {
    fail("schema", "states", `at most ${WATCH_MAX_STATES} states`);
  } else {
    for (const [name, raw] of Object.entries(input.states)) {
      const path = at("states", name);
      if (!WATCH_STATE_NAME.test(name)) {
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
      const allowedState: readonly string[] = ESM_STATE_KEYS;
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
        } else if (raw.label.length > WATCH_MAX_LABEL) {
          fail(
            "schema",
            at(path, "label"),
            `must be at most ${WATCH_MAX_LABEL} characters`,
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
        } else if (raw.intervalMs > maxTimeoutMs) {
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
      ...(url === undefined ? {} : { url }),
      ...(probedLink === undefined ? {} : { probedLink }),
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

function parseBoardListFilter(raw: unknown): WatchBoardListFilter | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isObject(raw)) {
    throw new TypeError("board.listTasks expects an optional filter object");
  }
  const filter: WatchBoardListFilter = {};
  if (raw.status !== undefined) {
    if (typeof raw.status === "string") {
      filter.status = raw.status;
    } else if (
      Array.isArray(raw.status) &&
      raw.status.every((item) => typeof item === "string")
    ) {
      filter.status = [...raw.status];
    } else {
      throw new TypeError(
        "board.listTasks filter.status must be a string or string[]",
      );
    }
  }
  if (raw.archived !== undefined) {
    if (
      typeof raw.archived === "boolean" ||
      raw.archived === "include" ||
      raw.archived === "only" ||
      raw.archived === "exclude"
    ) {
      filter.archived = raw.archived;
    } else {
      throw new TypeError(
        'board.listTasks filter.archived must be boolean or "include" | "only" | "exclude"',
      );
    }
  }
  if (raw.updatedBefore !== undefined) {
    if (
      typeof raw.updatedBefore !== "number" ||
      !Number.isFinite(raw.updatedBefore)
    ) {
      throw new TypeError(
        "board.listTasks filter.updatedBefore must be a finite number",
      );
    }
    filter.updatedBefore = raw.updatedBefore;
  }
  if (raw.updatedAfter !== undefined) {
    if (
      typeof raw.updatedAfter !== "number" ||
      !Number.isFinite(raw.updatedAfter)
    ) {
      throw new TypeError(
        "board.listTasks filter.updatedAfter must be a finite number",
      );
    }
    filter.updatedAfter = raw.updatedAfter;
  }
  if (raw.conversationId !== undefined) {
    if (typeof raw.conversationId !== "string") {
      throw new TypeError(
        "board.listTasks filter.conversationId must be a string",
      );
    }
    filter.conversationId = raw.conversationId;
  }
  if (raw.parentId !== undefined) {
    if (raw.parentId !== null && typeof raw.parentId !== "string") {
      throw new TypeError(
        "board.listTasks filter.parentId must be a string or null",
      );
    }
    filter.parentId = raw.parentId;
  }
  if (raw.assigneeAgentId !== undefined) {
    if (
      raw.assigneeAgentId !== null &&
      typeof raw.assigneeAgentId !== "string"
    ) {
      throw new TypeError(
        "board.listTasks filter.assigneeAgentId must be a string or null",
      );
    }
    filter.assigneeAgentId = raw.assigneeAgentId;
  }
  if (raw.limit !== undefined) {
    if (
      typeof raw.limit !== "number" ||
      !Number.isSafeInteger(raw.limit) ||
      raw.limit < 1
    ) {
      throw new TypeError(
        "board.listTasks filter.limit must be a positive integer",
      );
    }
    filter.limit = Math.min(MAX_BOARD_LIST_LIMIT, raw.limit);
  }
  return filter;
}

function parseBoardGetTaskArg(raw: unknown): string | number {
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 1) {
    return raw;
  }
  if (typeof raw === "string" && raw.trim() !== "") {
    return raw.trim();
  }
  throw new TypeError("board.getTask expects a task number or id");
}

interface RealmFailure {
  ok: false;
  code: "runtime_error" | "timeout";
  error: string;
  timedOut: boolean;
  effects: Effect[];
}

async function executeWatchRealm<T>(input: {
  script: string;
  ctxValue: Record<string, unknown>;
  probe: WatchProbe;
  options: WatchRealmOptions;
  extractResult: (args: {
    realm: Realm;
    value: unknown;
    effects: Effect[];
    probedLink?: WatchLink | undefined;
  }) => T | RealmFailure;
}): Promise<T | RealmFailure> {
  const { script, ctxValue, probe, options, extractResult } = input;
  const syncTimeoutMs = options.syncTimeoutMs ?? WATCH_REALM_SYNC_TIMEOUT_MS;
  const asyncTimeoutMs = options.asyncTimeoutMs ?? WATCH_REALM_ASYNC_TIMEOUT_MS;
  const maxCalls = options.maxCalls ?? WATCH_REALM_MAX_CALLS;

  let calls = 0;
  let scopeHandle: { seal: () => Effect[] } | undefined;
  let lastProbedLink: WatchLink | undefined;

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
      const deepFreeze = vm.runInContext(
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
      ) as (raw: string) => unknown;

      const prBinding = r.binding(
        "watch.github.pr",
        async (first: unknown, second?: unknown) => {
          const args = parseGithubPrArgs(first, second);
          const result = await probe(
            { adapter: "github_pr", repo: args.repo, number: args.number },
            { signal: r.signal },
          );
          const derived = githubPrChecksLink({
            repo: args.repo,
            number:
              result.adapter === "github_pr" && result.data
                ? result.data.number
                : args.number,
            prUrl:
              result.adapter === "github_pr" && result.data
                ? result.data.url
                : null,
          });
          if (derived !== null) lastProbedLink = derived;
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

      const listTasksBinding = r.binding(
        "watch.board.listTasks",
        async (first?: unknown) => {
          const filter = parseBoardListFilter(first);
          if (options.board === undefined) {
            throw new Error("board adapter is not available in this watch");
          }
          const tasks = await options.board.listTasks(filter);
          if (r.killed) throw new Error("the realm was killed");
          return deepFreeze(JSON.stringify(tasks));
        },
        (first?: unknown) => {
          try {
            const filter = parseBoardListFilter(first);
            return filter === undefined ? "all" : JSON.stringify(filter);
          } catch {
            return "invalid args";
          }
        },
      );

      const getTaskBinding = r.binding(
        "watch.board.getTask",
        async (first: unknown) => {
          const target = parseBoardGetTaskArg(first);
          if (options.board === undefined) {
            throw new Error("board adapter is not available in this watch");
          }
          const task = await options.board.getTask(target);
          if (r.killed) throw new Error("the realm was killed");
          return task === null ? null : deepFreeze(JSON.stringify(task));
        },
        (first: unknown) => {
          try {
            return String(parseBoardGetTaskArg(first));
          } catch {
            return "invalid args";
          }
        },
      );

      // Build frozen containers inside the realm so their prototypes belong to the realm.
      // Never export `eta` from `"eta:watch"` so it never collides with global `eta`.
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
      const board = (
        vm.runInContext(
          "(listTasks, getTask) => Object.freeze({ listTasks, getTask })",
          r.context,
        ) as (listTasks: unknown, getTask: unknown) => unknown
      )(listTasksBinding, getTaskBinding);
      const ctx = deepFreeze(JSON.stringify(ctxValue));

      const watchModule = r.synthetic("eta:watch", {
        github,
        http,
        board,
        ctx,
      });
      let userModule: vm.Module | undefined;

      return (specifier) => {
        if (specifier === "eta:watch") return watchModule;
        if (specifier === "eta:watch-user") {
          if (userModule === undefined) {
            userModule = new vm.SourceTextModule(script, {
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
    return extractResult({
      realm,
      value: evaluation.value,
      effects,
      probedLink: lastProbedLink,
    });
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

  const now = options.now ?? Date.now();
  return await executeWatchRealm<EsmWatchTickResult>({
    script: machine.script,
    ctxValue: { state, vars, now },
    probe,
    options,
    extractResult: ({ realm, value: rawValue, effects, probedLink }) => {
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
        if (record.label.length > WATCH_MAX_LABEL) {
          return {
            ok: false,
            code: "invalid_return",
            error: `returned label must be at most ${WATCH_MAX_LABEL} characters`,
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
        ...(probedLink === undefined ? {} : { probedLink }),
        effects,
      };
    },
  });
}

/**
 * Runs one tick of a routine watch script inside a fresh `Realm` and kills the realm before
 * returning. Expects `{ trigger: boolean, payload?, vars?, eventId? }`.
 */
export async function runRoutineWatchRealm(
  script: string,
  vars: Record<string, unknown>,
  probe: WatchProbe,
  options: WatchRealmOptions & { routineId?: string; dryRun?: boolean } = {},
): Promise<RoutineWatchTickResult> {
  const now = options.now ?? Date.now();
  return await executeWatchRealm<RoutineWatchTickResult>({
    script,
    ctxValue: {
      vars,
      now,
      routineId: options.routineId ?? "",
      dryRun: options.dryRun === true,
    },
    probe,
    options,
    extractResult: ({ realm, value: rawValue, effects }) => {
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
            "check(ctx) must return an object { trigger: boolean, payload?, vars?, eventId? }",
          timedOut: false,
          effects,
        };
      }

      const record = rawValue as Record<string, unknown>;
      if (typeof record.trigger !== "boolean") {
        return {
          ok: false,
          code: "invalid_return",
          error: "returned trigger must be a boolean",
          timedOut: false,
          effects,
        };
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

      let payload: unknown;
      let hasPayload = false;
      if (record.payload !== undefined) {
        try {
          const ownedPayload = realm.own(record.payload);
          if (ownedPayload !== undefined) {
            payload = JSON.parse(JSON.stringify(ownedPayload));
            hasPayload = true;
          }
        } catch (error) {
          return {
            ok: false,
            code: "invalid_return",
            error: `returned payload is not JSON-serializable: ${errorMessage(error)}`,
            timedOut: false,
            effects,
          };
        }
      }

      let eventId: string | undefined;
      if (record.eventId !== undefined && record.eventId !== null) {
        if (
          typeof record.eventId !== "string" ||
          record.eventId.trim() === ""
        ) {
          return {
            ok: false,
            code: "invalid_return",
            error: "returned eventId must be a non-empty string",
            timedOut: false,
            effects,
          };
        }
        const trimmed = record.eventId.trim();
        if (trimmed.length > MAX_EVENT_ID_CHARS) {
          return {
            ok: false,
            code: "invalid_return",
            error: `returned eventId must be at most ${MAX_EVENT_ID_CHARS} characters`,
            timedOut: false,
            effects,
          };
        }
        eventId = trimmed;
      }

      return {
        ok: true,
        trigger: record.trigger,
        ...(hasPayload ? { payload } : {}),
        vars: nextVars,
        ...(eventId === undefined ? {} : { eventId }),
        effects,
      };
    },
  });
}

/**
 * Validates syntax, `"eta:watch"` import allowlist, vars size, and runs one read-only dry-run
 * probe before saving or enabling a routine `watch` trigger.
 */
export async function dryRunRoutineWatch(
  input: {
    script: unknown;
    vars?: unknown;
    maxScriptBytes?: number | undefined;
  },
  probe: WatchProbe,
  options: WatchRealmOptions & { routineId?: string } = {},
): Promise<RoutineWatchDryRun> {
  const errors: Extract<RoutineWatchDryRun, { ok: false }>["errors"] = [];
  const scriptCheck = validateWatchScript(input.script, {
    maxBytes: input.maxScriptBytes,
  });
  if (!scriptCheck.ok) {
    errors.push({
      code: scriptCheck.code,
      path: "script",
      message: scriptCheck.message,
    });
  }
  const varsCheck = validateVarsObject(input.vars ?? {});
  if (!varsCheck.ok) {
    errors.push({
      code: varsCheck.code,
      path: "vars",
      message: varsCheck.message,
    });
  }
  if (!scriptCheck.ok || !varsCheck.ok) {
    return { ok: false, errors };
  }

  const tick = await runRoutineWatchRealm(
    scriptCheck.script,
    varsCheck.vars,
    probe,
    { ...options, dryRun: true },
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
    trigger: tick.trigger,
    ...(Object.hasOwn(tick, "payload") ? { payload: tick.payload } : {}),
    vars: tick.vars,
    ...(tick.eventId === undefined ? {} : { eventId: tick.eventId }),
    effects: tick.effects,
  };
}

// ---- Dry run --------------------------------------------------------------------------------

/**
 * What `wait_external` runs for `mode: "esm"` while the run is still alive:
 * static validation + `realm.parses(script)` + one synchronous dry-run tick in a fresh WatchRealm.
 */
export async function dryRunEsmWatch(
  input: unknown,
  probe: WatchProbe,
  options: WatchRealmOptions & WatchValidationOptions = {},
): Promise<EsmWatchDryRun> {
  const validation = validateEsmWatchMachine(input, {
    defaultTimeoutMs: options.defaultTimeoutMs,
    maxTimeoutMs: options.maxTimeoutMs,
  });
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
    ...(tick.probedLink === undefined ? {} : { probedLink: tick.probedLink }),
    effects: tick.effects,
  };
}
