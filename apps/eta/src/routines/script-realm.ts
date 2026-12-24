/**
 * Runtime execution engine & Read-Only Dry-Run Recorder for Code-First `execution.mode = "script"`
 * routines (`"eta:routine"` + `"eta:ai"` + `"eta:watch"` in fresh `@eta/harness` `Realm` VMs).
 *
 * Naming invariant:
 * - `"eta:routine"` exports ONLY `{ routine }` (NEVER `eta`).
 * - `"eta:ai"` exports ONLY `{ ai }` (NEVER `eta`).
 * - `"eta:watch"` exports ONLY `{ github, http, board }` (NEVER `eta`).
 */
import type {
  BoardTaskDetail,
  BoardTaskView,
  DryRunAiCallRecord,
  DryRunWriteRecord,
  NormalizedRoutineScriptBudgets,
  PrivateNetworkConfig,
  RoutineRunStepView,
  RoutineScriptWrite,
  RoutineStepKind,
  RoutineStepStatus,
  ScriptDryRunResult,
  TaskActor,
} from "@eta/client-contracts";
import type { Context, KernelModels, KernelTool } from "@eta/core";
import type { Effect } from "@eta/harness";
import type { SessionManager } from "@eta/server";
import type { SshTransport } from "@eta/ssh";
import type { PrivateNetworkAccess } from "@searxng-js/sex-egress";
import type { Dirent } from "node:fs";
import type { AgentStore } from "../agents/store";
import type { ArtifactService } from "../artifacts/service";
import type { CaptainService } from "../captain/service";
import type { ConversationStore } from "../conversations/store";
import type { TaskBoard } from "../tasks/board";
import type { PromptTriggerBatch } from "./prompts";
import type { RunOutcome } from "./store";
import { AsyncLocalStorage } from "node:async_hooks";
import { Buffer } from "node:buffer";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import * as vm from "node:vm";
import { kernelOn, sessionTokenTotal } from "@eta/core";
import {
  defineTool,
  Realm,
  toKernelTool,
  toolError,
  text as toolText,
} from "@eta/harness";
import { parseModelId } from "@eta/server";
import {
  assertPublicUrl,
  decodeBody,
  parseHttpUrl,
  safeFetch,
} from "@searxng-js/sex-egress";
import { Type } from "typebox";
import { scrub } from "../diagnostics/scrub";
import { routineStepKey } from "../session-owner";
import { resolveAssignee } from "../tasks/assignee";
import { probeGithubPr, WATCH_RESULT_CAP } from "../watches/adapters";
import { blockedHere, privateNetworkAccessOf, proxyFor } from "../web/egress";
import {
  MAX_STEP_COMMAND_LINE_CHARS,
  MAX_STEP_COMMAND_LINES,
  MAX_STEP_COMMANDS_BYTES,
  MAX_STEP_ERROR_BYTES,
  MAX_STEP_PREVIEW_BYTES,
  MAX_STEP_SKIP_REASON_BYTES,
  MAX_STEP_TITLE_BYTES,
  MAX_STEPS_PER_RUN,
  titleOf,
} from "./store";
import { createStepCommandTracker, extractAssistantText } from "./tool-summary";

const CHECK_SYNC_TIMEOUT_MS = 2_000;
const CHECK_ASYNC_TIMEOUT_MS = 15_000;
const RUN_SYNC_TIMEOUT_MS = 5_000;
const MAX_TASK_LIST_LIMIT = 200;
const MAX_MATCHED_PREVIEW = 10;
const MAX_AI_AGENT_INPUT_BYTES = 32 * 1024;
const MAX_AI_AGENT_READ_BYTES = 32 * 1024;
const MAX_AI_AGENT_LIST_ENTRIES = 200;
const MAX_AI_AGENT_GREP_MATCHES = 50;
const DEFAULT_AI_AGENT_MAX_DURATION_MS = 180_000;
const MAX_IDEMPOTENCY_KEY_CHARS = 256;
const STEP_TRUNCATION_NOTICE = "[truncated: max 50 steps per run]";
const MIN_SCRUB_RAW_CHARS = 16_384;
const GITHUB_PR_URL_RE =
  /^https?:\/\/github\.com\/([\w.-]{1,100}\/[\w.-]{1,100})\/pull\/(\d+)/i;
const PR_URL_EXTRACT_RE = /https?:\/\/github\.com\/[^\s)\]>]+/gi;

class RoutineSkipSignal extends Error {
  readonly skipReason: string | null;

  constructor(reason: string | null) {
    super(reason ?? "Skipped by routine guard");
    this.name = "RoutineSkipSignal";
    this.skipReason = reason;
  }
}

interface RoutineStepIdempotencyStore {
  has: (routineId: string, key: string) => boolean;
  record: (routineId: string, key: string, at: number) => void;
}

export type RoutineHttpFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface RoutineScriptRuntimeDeps {
  board: TaskBoard;
  conversations: ConversationStore;
  agents: AgentStore;
  artifacts: ArtifactService;
  captain?: () => CaptainService | undefined;
  sessions?: () => SessionManager | undefined;
  dataDir?: string | undefined;
  allowedCwds?: (() => readonly string[]) | undefined;
  scrubber?: (() => (text: string) => string) | undefined;
  idempotency?: RoutineStepIdempotencyStore | undefined;
  onTaskCreatedByRoutine?: ((taskId: string) => void) | undefined;
  models?: () => KernelModels | undefined;
  defaultModel?: () => string | undefined;
  githubToken: () => string | undefined | Promise<string | undefined>;
  transport?: () => SshTransport | undefined;
  privateNetwork?: () => PrivateNetworkConfig | undefined;
  allowPrivateNetwork?: boolean | undefined;
  httpFetch?: RoutineHttpFetch | undefined;
  githubProbe?:
    | ((
        input: { repo: string; number: number },
        options: { signal?: AbortSignal | undefined },
      ) => ReturnType<typeof probeGithubPr>)
    | undefined;
  now?: (() => number) | undefined;
  onConsole?: ((level: string, line: string) => void) | undefined;
}

export interface ExecuteRoutineScriptInput {
  routineId: string;
  runId?: string | undefined;
  routineName: string;
  timezone: string;
  script: string;
  hasCheck?: boolean;
  declaredWrites: readonly RoutineScriptWrite[];
  budgets: NormalizedRoutineScriptBudgets;
  previousRunAt?: number | undefined;
  triggerEvents?: PromptTriggerBatch | undefined;
  dryRun?: boolean | undefined;
  dryRunLiveAi?: boolean | undefined;
  signal?: AbortSignal | undefined;
  onStepBoundary?:
    | ((
        step: RoutineRunStepView,
        summary: { tokenCount: number; gateReason: string | null },
      ) => void)
    | undefined;
  onStepProgress?:
    | ((step: RoutineRunStepView, summary: { tokenCount: number }) => void)
    | undefined;
}

export interface ExecuteRoutineScriptResult {
  outcome: RunOutcome;
  durationMs: number;
  aiCalls: number;
  writes: number;
  tokenCount: number;
  gateReason: string | null;
  steps: RoutineRunStepView[];
  effects: Effect[];
  dryRun?: ScriptDryRunResult | undefined;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function extractPrUrls(text: string): string[] {
  return [...new Set(text.match(PR_URL_EXTRACT_RE) ?? [])];
}

function safeTaskView(board: TaskBoard, task: BoardTaskView | BoardTaskDetail) {
  const title = scrub(task.title, []);
  const detail = "description" in task ? task : board.detail(task.id);
  const description = scrub(detail?.description ?? "", []);
  const lastEntry = board.lastStatusEntry(task.id);
  const lastSummary =
    lastEntry?.body == null ? null : scrub(lastEntry.body, []);
  const text = [title, description, lastSummary ?? ""]
    .filter((s) => s !== "")
    .join("\n");
  const prUrls = extractPrUrls(text);
  const archived = task.archivedAt !== null && task.archivedAt !== undefined;
  return {
    id: task.id,
    number: task.number,
    title,
    status: task.status,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    description,
    lastSummary,
    text,
    prUrls,
    prUrl: prUrls[0] ?? null,
    archived,
    archivedAt: task.archivedAt ?? null,
    assigneeAgentId: task.assigneeAgentId ?? null,
    conversationId: task.conversationId ?? null,
    groupId: task.conversationId ?? null,
    parentId: task.parentId ?? null,
  };
}

function parseGithubInput(
  first: unknown,
  second?: unknown,
): { repo: string; number: number } {
  if (typeof first === "string" && typeof second === "number") {
    return { repo: first, number: second };
  }
  if (typeof first === "string") {
    const match = GITHUB_PR_URL_RE.exec(first.trim());
    if (match) {
      return { repo: match[1]!, number: Number(match[2]) };
    }
  }
  if (typeof first === "object" && first !== null && !Array.isArray(first)) {
    const obj = first as Record<string, unknown>;
    if (typeof obj.url === "string") {
      const match = GITHUB_PR_URL_RE.exec(obj.url.trim());
      if (match) return { repo: match[1]!, number: Number(match[2]) };
    }
    if (typeof obj.repo === "string" && typeof obj.number === "number") {
      return { repo: obj.repo, number: obj.number };
    }
  }
  throw new TypeError(
    "github.pr / prStatus expects a GitHub PR URL, (repo, number), or ({ repo, number })",
  );
}

function buildRealmFrozen<T>(realm: Realm, value: T): T {
  const json = JSON.stringify(value);
  return (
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
      realm.context,
    ) as (raw: string) => T
  )(json);
}

function makeRealmNamespace(
  realm: Realm,
  shape: Record<string, unknown>,
): unknown {
  // Construct plain object inside realm.context so Object/Function prototypes belong to the realm.
  const keys = Object.keys(shape);
  const argsList = keys.join(", ");
  const propsList = keys.map((k) => `${k}`).join(", ");
  const fn = vm.runInContext(
    `(${argsList}) => Object.freeze({ ${propsList} })`,
    realm.context,
  ) as (...args: unknown[]) => unknown;
  return fn(...keys.map((k) => shape[k]));
}

// ---- Schema Helpers for `ai.ask` & `ai.plan` ----------------------------------------------------

function isJsonSchema(schema: Record<string, unknown>): boolean {
  const t = schema.type;
  if (
    typeof t === "string" &&
    ["object", "array", "string", "number", "integer", "boolean"].includes(t) &&
    (schema.properties !== undefined ||
      schema.items !== undefined ||
      schema.enum !== undefined ||
      schema.required !== undefined ||
      Object.keys(schema).length <= 2)
  ) {
    return t === "object"
      ? typeof schema.properties === "object" ||
          Object.keys(schema).length === 1
      : true;
  }
  return false;
}

function stubFromSchema(schema: unknown): unknown {
  if (schema === undefined || schema === null) return "[dry-run stub]";
  if (typeof schema === "string") {
    if (schema === "number" || schema === "integer") return 0;
    if (schema === "boolean") return false;
    if (schema === "array") return [];
    if (schema === "object") return {};
    return "[dry-run stub]";
  }
  if (Array.isArray(schema)) {
    if (schema.length === 0) return [];
    if (
      schema.length === 1 &&
      typeof schema[0] === "string" &&
      ["string", "number", "integer", "boolean"].includes(schema[0])
    ) {
      return [stubFromSchema(schema[0])];
    }
    if (schema.every((item) => typeof item === "string")) {
      return schema[0];
    }
    return [stubFromSchema(schema[0])];
  }
  if (typeof schema === "object") {
    const obj = schema as Record<string, unknown>;
    if (isJsonSchema(obj)) {
      if (Array.isArray(obj.enum) && obj.enum.length > 0) return obj.enum[0];
      switch (obj.type) {
        case "string":
          return "[dry-run stub]";
        case "number":
        case "integer":
          return 0;
        case "boolean":
          return false;
        case "array":
          return [];
        case "object": {
          const props = (obj.properties ?? {}) as Record<string, unknown>;
          const out: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(props)) {
            out[k] = stubFromSchema(v);
          }
          return out;
        }
        default:
          return {};
      }
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = stubFromSchema(v);
    }
    return out;
  }
  return "[dry-run stub]";
}

function validateAgainstSchema(
  value: unknown,
  schema: unknown,
  path = "result",
): void {
  if (schema === undefined || schema === null) return;
  if (typeof schema === "string") {
    if (schema === "string" && typeof value !== "string") {
      throw new Error(`${path} must be a string`);
    }
    if (
      schema === "number" &&
      (typeof value !== "number" || !Number.isFinite(value))
    ) {
      throw new Error(`${path} must be a number`);
    }
    if (
      schema === "integer" &&
      (typeof value !== "number" || !Number.isInteger(value))
    ) {
      throw new Error(`${path} must be an integer`);
    }
    if (schema === "boolean" && typeof value !== "boolean") {
      throw new Error(`${path} must be a boolean`);
    }
    if (schema === "array" && !Array.isArray(value)) {
      throw new Error(`${path} must be an array`);
    }
    if (
      schema === "object" &&
      (typeof value !== "object" || value === null || Array.isArray(value))
    ) {
      throw new Error(`${path} must be an object`);
    }
    return;
  }
  if (Array.isArray(schema)) {
    if (
      schema.length === 1 &&
      typeof schema[0] === "string" &&
      ["string", "number", "integer", "boolean"].includes(schema[0])
    ) {
      if (!Array.isArray(value)) throw new Error(`${path} must be an array`);
      for (let i = 0; i < value.length; i++) {
        validateAgainstSchema(value[i], schema[0], `${path}[${i}]`);
      }
      return;
    }
    if (schema.every((item) => typeof item === "string")) {
      if (typeof value !== "string" || !schema.includes(value)) {
        throw new Error(`${path} must be one of ${schema.join(", ")}`);
      }
      return;
    }
    if (!Array.isArray(value)) throw new Error(`${path} must be an array`);
    if (schema.length > 0) {
      for (let i = 0; i < value.length; i++) {
        validateAgainstSchema(value[i], schema[0], `${path}[${i}]`);
      }
    }
    return;
  }
  if (typeof schema === "object") {
    const obj = schema as Record<string, unknown>;
    if (isJsonSchema(obj)) {
      if (Array.isArray(obj.enum) && !obj.enum.includes(value)) {
        throw new Error(`${path} must be one of ${obj.enum.join(", ")}`);
      }
      if (obj.type === "string" && typeof value !== "string") {
        throw new Error(`${path} must be a string`);
      }
      if (
        obj.type === "number" &&
        (typeof value !== "number" || !Number.isFinite(value))
      ) {
        throw new Error(`${path} must be a number`);
      }
      if (
        obj.type === "integer" &&
        (typeof value !== "number" || !Number.isInteger(value))
      ) {
        throw new Error(`${path} must be an integer`);
      }
      if (obj.type === "boolean" && typeof value !== "boolean") {
        throw new Error(`${path} must be a boolean`);
      }
      if (obj.type === "array") {
        if (!Array.isArray(value)) throw new Error(`${path} must be an array`);
        if (obj.items !== undefined) {
          for (let i = 0; i < value.length; i++) {
            validateAgainstSchema(value[i], obj.items, `${path}[${i}]`);
          }
        }
      }
      if (obj.type === "object") {
        if (
          typeof value !== "object" ||
          value === null ||
          Array.isArray(value)
        ) {
          throw new Error(`${path} must be an object`);
        }
        const rec = value as Record<string, unknown>;
        const required = Array.isArray(obj.required)
          ? (obj.required as string[])
          : [];
        for (const req of required) {
          if (!Object.hasOwn(rec, req)) {
            throw new Error(`${path}.${req} is required`);
          }
        }
        const props = (obj.properties ?? {}) as Record<string, unknown>;
        for (const [k, propSchema] of Object.entries(props)) {
          if (Object.hasOwn(rec, k)) {
            validateAgainstSchema(rec[k], propSchema, `${path}.${k}`);
          }
        }
      }
      return;
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`${path} must be an object`);
    }
    const rec = value as Record<string, unknown>;
    for (const [k, propSchema] of Object.entries(obj)) {
      if (!Object.hasOwn(rec, k)) {
        throw new Error(`${path}.${k} is required`);
      }
      validateAgainstSchema(rec[k], propSchema, `${path}.${k}`);
    }
  }
}

function parseJsonFromLlmText(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.startsWith("```") && trimmed.endsWith("```")) {
    const firstNl = trimmed.indexOf("\n");
    const lastFence = trimmed.lastIndexOf("```");
    if (firstNl !== -1 && lastFence > firstNl) {
      return JSON.parse(
        trimmed.slice(firstNl + 1, lastFence).trim(),
      ) as unknown;
    }
  }
  return JSON.parse(trimmed) as unknown;
}

function summarizeMatched(payload: unknown): {
  matchedCount: number;
  matchedPreview: unknown[];
} {
  if (payload === null || payload === undefined) {
    return { matchedCount: 0, matchedPreview: [] };
  }
  if (Array.isArray(payload)) {
    return {
      matchedCount: payload.length,
      matchedPreview: payload.slice(0, MAX_MATCHED_PREVIEW),
    };
  }
  if (typeof payload === "object") {
    const entries = Object.values(payload as Record<string, unknown>);
    const firstArray = entries.find((v) => Array.isArray(v));
    if (Array.isArray(firstArray)) {
      return {
        matchedCount: firstArray.length,
        matchedPreview: firstArray.slice(0, MAX_MATCHED_PREVIEW),
      };
    }
    return { matchedCount: 1, matchedPreview: [payload] };
  }
  return { matchedCount: 1, matchedPreview: [payload] };
}

function cutUtf8Bytes(
  text: string,
  max: number,
): { text: string; cut: boolean } {
  if (Buffer.byteLength(text, "utf8") <= max) return { text, cut: false };
  const slice = Buffer.from(text, "utf8")
    .subarray(0, Math.max(0, max))
    .toString("utf8")
    .replace(/\uFFFD+$/, "");
  return { text: slice, cut: true };
}

function cutCodepoints(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join("");
}

function scrubStepText(
  raw: string,
  maxBytes: number,
  clean: (input: string) => string,
): string {
  const windowLimit = Math.max(MIN_SCRUB_RAW_CHARS, maxBytes * 4);
  const windowed = raw.length > windowLimit ? raw.slice(0, windowLimit) : raw;
  return cutUtf8Bytes(clean(windowed), maxBytes).text;
}

function scrubStepCommands(
  lines: readonly string[],
  clean: (input: string) => string,
): string[] {
  const out: string[] = [];
  for (const raw of lines) {
    if (out.length >= MAX_STEP_COMMAND_LINES) break;
    const singleLine = raw.replace(/\s+/g, " ").trim();
    if (singleLine === "") continue;
    const scrubbed = cutCodepoints(
      clean(singleLine),
      MAX_STEP_COMMAND_LINE_CHARS,
    );
    const candidate = [...out, scrubbed];
    if (
      Buffer.byteLength(JSON.stringify(candidate), "utf8") >
      MAX_STEP_COMMANDS_BYTES
    ) {
      break;
    }
    out.push(scrubbed);
  }
  return out;
}

function previewOfValue(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function isPathWithin(rootDir: string, targetPath: string): boolean {
  const rel = relative(resolve(rootDir), resolve(targetPath));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function resolveAllowedPath(
  rawPath: string,
  baseDir: string,
  allowedRoots: readonly string[],
): string {
  const target = resolve(baseDir, rawPath);
  const ok =
    isPathWithin(baseDir, target) ||
    allowedRoots.some((root) => isPathWithin(root, target));
  if (!ok) {
    throw new Error(`path "${rawPath}" is outside allowed workspace roots`);
  }
  return target;
}

async function listFilesInDir(dirPath: string): Promise<string[]> {
  const entries = await readdir(dirPath, { withFileTypes: true });
  return entries
    .slice(0, MAX_AI_AGENT_LIST_ENTRIES)
    .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name));
}

async function grepFilesInDir(
  rootDir: string,
  pattern: string,
  maxMatches = MAX_AI_AGENT_GREP_MATCHES,
): Promise<string[]> {
  const matches: string[] = [];
  const needle = pattern.toLowerCase();
  const walk = async (dir: string): Promise<void> => {
    if (matches.length >= maxMatches) return;
    let entries: Dirent<string>[];
    try {
      entries = await readdir(dir, { withFileTypes: true, encoding: "utf8" });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= maxMatches) return;
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const info = await stat(full);
        if (info.size > 256 * 1024) continue;
        const content = await readFile(full, "utf8");
        const lines = content.split(/\r?\n/);
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
          if (lines[lineIdx]!.toLowerCase().includes(needle)) {
            matches.push(
              `${relative(rootDir, full) || entry.name}:${lineIdx + 1}: ${lines[lineIdx]!.trim().slice(0, 140)}`,
            );
            if (matches.length >= maxMatches) return;
          }
        }
      } catch {
        // Ignore unreadable binary/permission-restricted files.
      }
    }
  };
  const info = await stat(rootDir);
  if (info.isFile()) {
    const content = await readFile(rootDir, "utf8");
    const lines = content.split(/\r?\n/);
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
      if (lines[lineIdx]!.toLowerCase().includes(needle)) {
        matches.push(`${lineIdx + 1}: ${lines[lineIdx]!.trim().slice(0, 140)}`);
        if (matches.length >= maxMatches) break;
      }
    }
    return matches;
  }
  await walk(rootDir);
  return matches;
}

// ---- Core Execution Engine ----------------------------------------------------------------------

const CHECK_DRIVER = [
  'import * as userMod from "eta:routine-user";',
  'import { routine } from "eta:routine";',
  'export default typeof userMod.check === "function"',
  "  ? { hasCheck: true, result: await userMod.check(routine.ctx) }",
  "  : { hasCheck: false };",
].join("\n");

const RUN_DRIVER = [
  'import * as userMod from "eta:routine-user";',
  'import { routine } from "eta:routine";',
  'const entry = typeof userMod.run === "function" ? userMod.run : userMod.default;',
  'if (typeof entry !== "function") throw new TypeError("scripted routine must export run(ctx) or default function");',
  "export default await entry(routine.ctx);",
].join("\n");

export async function executeRoutineScript(
  deps: RoutineScriptRuntimeDeps,
  input: ExecuteRoutineScriptInput,
): Promise<ExecuteRoutineScriptResult> {
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const dryRun = input.dryRun === true;
  const declaredSet = new Set<RoutineScriptWrite>(input.declaredWrites);
  const allEffects: Effect[] = [];
  const activeAgentCleanups = new Set<Promise<void>>();

  let aiCalls = 0;
  let writes = 0;
  let said:
    | { kind: "report"; title: string; body: string }
    | { kind: "no_news" }
    | undefined;
  let handoffNotes: string | undefined;

  const proposedWrites: DryRunWriteRecord[] = [];
  const plannedAiCalls: DryRunAiCallRecord[] = [];
  const clean = deps.scrubber?.() ?? ((value: string) => scrub(value, []));

  const steps: RoutineRunStepView[] = [];
  const stepStorage = new AsyncLocalStorage<number>();
  const seenIdempotencyKeys = new Set<string>();
  const checkCommands: string[] = [];
  const runCommands: string[] = [];
  let nextStepIndex = 0;
  let totalTokens = 0;
  let gateReason: string | null = null;
  let pendingSkip: { reason: string | null } | undefined;
  let explicitStepUsedInCheck = false;
  let explicitStepUsedInRun = false;

  const snapshotStep = (step: RoutineRunStepView): RoutineRunStepView => ({
    ...step,
    commands: [...step.commands],
  });

  const emitBoundary = (step: RoutineRunStepView): void => {
    input.onStepBoundary?.(snapshotStep(step), {
      tokenCount: totalTokens,
      gateReason,
    });
  };

  const emitProgress = (step: RoutineRunStepView): void => {
    input.onStepProgress?.(snapshotStep(step), {
      tokenCount: totalTokens,
    });
  };

  const appendTruncationNotice = (existing: string | null): string => {
    if (existing?.includes(STEP_TRUNCATION_NOTICE) === true) return existing;
    const base = existing === null || existing === "" ? "" : `${existing}\n`;
    const suffix = STEP_TRUNCATION_NOTICE;
    const maxBaseBytes = Math.max(
      0,
      MAX_STEP_PREVIEW_BYTES - Buffer.byteLength(suffix, "utf8") - 1,
    );
    return base === ""
      ? suffix
      : `${cutUtf8Bytes(base.trimEnd(), maxBaseBytes).text}\n${suffix}`;
  };

  const startStep = (init: {
    kind: RoutineStepKind;
    title: string;
    status: RoutineStepStatus;
    startedAt?: number;
    finishedAt?: number | null;
    durationMs?: number | null;
    preview?: string | null;
    commands?: readonly string[];
    error?: string | null;
    skipReason?: string | null;
    agentId?: string | null;
    sessionId?: string | null;
    tokenCount?: number;
  }): { index: number; overflow: boolean; step: RoutineRunStepView } => {
    const rawIdx = nextStepIndex;
    nextStepIndex += 1;
    const overflow = rawIdx >= MAX_STEPS_PER_RUN;
    const targetIdx = overflow ? MAX_STEPS_PER_RUN - 1 : rawIdx;
    const started = init.startedAt ?? now();
    const finished = init.finishedAt ?? null;
    const durationMs =
      init.durationMs !== undefined
        ? init.durationMs
        : finished === null
          ? null
          : Math.max(0, finished - started);
    if (overflow && steps[targetIdx] !== undefined) {
      const slot = steps[targetIdx]!;
      slot.preview = appendTruncationNotice(slot.preview);
      slot.status = init.status;
      if (finished !== null) {
        slot.finishedAt = finished;
        slot.durationMs = Math.max(0, finished - slot.startedAt);
      }
      if (init.error !== undefined && init.error !== null) {
        slot.error = scrubStepText(init.error, MAX_STEP_ERROR_BYTES, clean);
      }
      emitBoundary(slot);
      return { index: targetIdx, overflow: true, step: slot };
    }
    const step: RoutineRunStepView = {
      id: `step-${targetIdx}`,
      index: targetIdx,
      kind: init.kind,
      title:
        scrubStepText(init.title, MAX_STEP_TITLE_BYTES, clean).trim() || "Step",
      status: init.status,
      startedAt: started,
      finishedAt: finished,
      durationMs,
      preview:
        init.preview == null
          ? null
          : scrubStepText(init.preview, MAX_STEP_PREVIEW_BYTES, clean),
      commands: scrubStepCommands(init.commands ?? [], clean),
      error:
        init.error == null
          ? null
          : scrubStepText(init.error, MAX_STEP_ERROR_BYTES, clean),
      skipReason:
        init.skipReason == null
          ? null
          : scrubStepText(init.skipReason, MAX_STEP_SKIP_REASON_BYTES, clean),
      agentId: init.agentId ?? null,
      sessionId: init.sessionId ?? null,
      tokenCount:
        init.tokenCount !== undefined && Number.isFinite(init.tokenCount)
          ? Math.max(0, Math.floor(init.tokenCount))
          : 0,
    };
    steps[targetIdx] = step;
    emitBoundary(step);
    return { index: targetIdx, overflow: false, step };
  };

  const updateStepBoundary = (
    index: number,
    patch: Partial<{
      title: string;
      status: RoutineStepStatus;
      finishedAt: number | null;
      durationMs: number | null;
      preview: string | null;
      commands: readonly string[];
      error: string | null;
      skipReason: string | null;
      sessionId: string | null;
      tokenCount: number;
    }>,
    overflow = false,
  ): void => {
    const slot = steps[index];
    if (slot === undefined) return;
    if (!overflow && patch.title !== undefined) {
      slot.title =
        scrubStepText(patch.title, MAX_STEP_TITLE_BYTES, clean).trim() ||
        "Step";
    }
    if (patch.status !== undefined) slot.status = patch.status;
    if (patch.finishedAt !== undefined) {
      slot.finishedAt = patch.finishedAt;
      if (patch.durationMs === undefined) {
        slot.durationMs =
          patch.finishedAt === null
            ? null
            : Math.max(0, patch.finishedAt - slot.startedAt);
      }
    }
    if (patch.durationMs !== undefined) slot.durationMs = patch.durationMs;
    if (patch.preview !== undefined) {
      const nextPreview =
        patch.preview === null
          ? null
          : scrubStepText(patch.preview, MAX_STEP_PREVIEW_BYTES, clean);
      slot.preview = overflow
        ? appendTruncationNotice(nextPreview ?? slot.preview)
        : nextPreview;
    }
    if (patch.commands !== undefined) {
      slot.commands = scrubStepCommands(patch.commands, clean);
    }
    if (patch.error !== undefined) {
      slot.error =
        patch.error === null
          ? null
          : scrubStepText(patch.error, MAX_STEP_ERROR_BYTES, clean);
    }
    if (patch.skipReason !== undefined) {
      slot.skipReason =
        patch.skipReason === null
          ? null
          : scrubStepText(patch.skipReason, MAX_STEP_SKIP_REASON_BYTES, clean);
    }
    if (patch.sessionId !== undefined) slot.sessionId = patch.sessionId;
    if (patch.tokenCount !== undefined && Number.isFinite(patch.tokenCount)) {
      slot.tokenCount = Math.max(0, Math.floor(patch.tokenCount));
    }
    emitBoundary(slot);
  };

  const appendStepCommand = (index: number, line: string): void => {
    const slot = steps[index];
    if (slot === undefined) return;
    const next = scrubStepCommands([...slot.commands, line], clean);
    if (
      next.length === slot.commands.length &&
      next.every((v, idx) => v === slot.commands[idx])
    ) {
      return;
    }
    slot.commands = next;
    emitProgress(slot);
  };

  const setStepCommands = (
    index: number,
    nextCommands: readonly string[],
  ): void => {
    const slot = steps[index];
    if (slot === undefined) return;
    const next = scrubStepCommands(nextCommands, clean);
    if (
      next.length === slot.commands.length &&
      next.every((v, idx) => v === slot.commands[idx])
    ) {
      return;
    }
    slot.commands = next;
    emitProgress(slot);
  };

  const updateAgentStepProgress = (
    index: number,
    preview: string | undefined,
    tokenDelta: number,
    overflow = false,
  ): void => {
    const slot = steps[index];
    if (slot === undefined) return;
    let changed = false;
    if (preview !== undefined) {
      const nextPreview = scrubStepText(preview, MAX_STEP_PREVIEW_BYTES, clean);
      slot.preview = overflow
        ? appendTruncationNotice(nextPreview)
        : nextPreview;
      changed = true;
    }
    if (Number.isFinite(tokenDelta) && tokenDelta > 0) {
      const inc = Math.floor(tokenDelta);
      totalTokens += inc;
      slot.tokenCount += inc;
      changed = true;
    }
    if (changed) emitProgress(slot);
  };

  const addStepTokens = (index: number, delta: number): void => {
    if (!Number.isFinite(delta) || delta <= 0) return;
    const inc = Math.floor(delta);
    totalTokens += inc;
    const slot = steps[index];
    if (slot !== undefined) {
      slot.tokenCount += inc;
      emitProgress(slot);
    }
  };

  const recordCallLine = (stage: "check" | "run", line: string): void => {
    const activeIdx = stepStorage.getStore();
    if (activeIdx !== undefined && steps[activeIdx] !== undefined) {
      appendStepCommand(activeIdx, line);
      return;
    }
    const target = stage === "check" ? checkCommands : runCommands;
    if (target.length < MAX_STEP_COMMAND_LINES) target.push(line);
  };

  const createWatchProbe = () => ({
    githubPr: async (first: unknown, second: unknown, signal: AbortSignal) => {
      const parsed = parseGithubInput(first, second);
      if (deps.githubProbe !== undefined) {
        return await deps.githubProbe(parsed, { signal });
      }
      return await probeGithubPr(
        {
          githubToken: deps.githubToken,
          ...(deps.transport === undefined
            ? {}
            : {
                transport: () => {
                  const t = deps.transport!();
                  if (t === undefined) {
                    throw new Error("no transport available for gh");
                  }
                  return t;
                },
              }),
          ...(deps.httpFetch === undefined
            ? {}
            : { fetch: deps.httpFetch as typeof fetch }),
          now,
        },
        parsed,
        { signal },
      );
    },
    httpGet: async (rawUrl: string, signal: AbortSignal) => {
      const url = parseHttpUrl(rawUrl);
      const access: PrivateNetworkAccess = deps.allowPrivateNetwork
        ? { allow: ["0.0.0.0/0", "::/0"], loopback: true }
        : privateNetworkAccessOf(deps.privateNetwork?.()).access;
      if (deps.httpFetch !== undefined) {
        try {
          if (!deps.allowPrivateNetwork) {
            await assertPublicUrl(url, access, false);
          }
          const res = await deps.httpFetch(url.href, {
            method: "GET",
            headers: { "user-agent": "eta-routine" },
            signal,
          });
          const rawBuf = new Uint8Array(await res.arrayBuffer());
          const decoded = decodeBody(
            rawBuf,
            res.headers.get("content-type") ?? "text/plain",
          );
          const { text, cut } = cutUtf8Bytes(decoded, WATCH_RESULT_CAP);
          return {
            ok: res.ok,
            status: res.status,
            url: url.href,
            contentType: res.headers.get("content-type"),
            body: scrub(text, []),
            truncated: cut,
          };
        } catch (error) {
          throw blockedHere(error);
        }
      }
      try {
        const res = await safeFetch(url.href, {
          method: "GET",
          signal,
          allowPrivateNetwork: access,
          proxy: proxyFor(url.href),
          userAgent: "eta-routine",
          maxBodyBytes: WATCH_RESULT_CAP,
        });
        const decoded = decodeBody(res.body, res.contentType);
        const { text, cut } = cutUtf8Bytes(decoded, WATCH_RESULT_CAP);
        return {
          ok: res.status >= 200 && res.status < 300,
          status: res.status,
          url: res.url,
          contentType: res.contentType,
          body: scrub(text, []),
          truncated: cut,
        };
      } catch (error) {
        throw blockedHere(error);
      }
    },
  });

  const probe = createWatchProbe();

  const buildModules = (
    realm: Realm,
    stage: "check" | "run",
    ctxPayload: unknown,
  ) => {
    const checkDenied = (op: string): never => {
      throw new Error(
        `${op} is not allowed inside check(ctx): check() must be 0-token and read-only`,
      );
    };

    const tasksListFn = realm.binding(
      "routine.tasks.list",
      (filter?: {
        status?: string;
        archived?: "only" | "include" | "exclude";
        limit?: number;
      }) => {
        const archivedFilter =
          filter?.archived === "only" || filter?.archived === "include"
            ? filter.archived
            : undefined;
        let items = deps.board.list({ archived: archivedFilter });
        if (typeof filter?.status === "string" && filter.status.trim() !== "") {
          items = items.filter((t) => t.status === filter.status);
        }
        recordCallLine(
          stage,
          `$ tasks.list${filter?.status ? ` status=${filter.status}` : ""}`,
        );
        const limit =
          typeof filter?.limit === "number" && Number.isFinite(filter.limit)
            ? Math.min(
                MAX_TASK_LIST_LIMIT,
                Math.max(0, Math.floor(filter.limit)),
              )
            : MAX_TASK_LIST_LIMIT;
        return realm.own(
          items.slice(0, limit).map((t) => safeTaskView(deps.board, t)),
        );
      },
    );

    const tasksGetFn = realm.binding(
      "routine.tasks.get",
      (idOrNumber: string | number) => {
        recordCallLine(stage, `$ tasks.get ${String(idOrNumber)}`);
        const record = deps.board.find(String(idOrNumber));
        if (record === undefined) return null;
        const detail = deps.board.detail(record.id);
        if (detail === undefined) return null;
        const activity = deps.board
          .activity(record.id)
          .slice(-20)
          .map((a) => ({
            id: a.id,
            kind: a.kind,
            createdAt: a.createdAt,
            body: a.body === null ? null : scrub(a.body, []),
          }));
        return realm.own({ ...safeTaskView(deps.board, detail), activity });
      },
    );

    const githubPrFn = realm.binding(
      "routine.github.pr",
      async (first: unknown, second?: unknown) => {
        recordCallLine(stage, `$ github.pr ${String(first)}`);
        const res = await probe.githubPr(first, second, realm.signal);
        if (realm.killed) throw new Error("the realm was killed");
        return realm.own(res);
      },
    );

    const githubPrStatusFn = realm.binding(
      "routine.github.prStatus",
      async (first: unknown, second?: unknown) => {
        recordCallLine(stage, `$ github.prStatus ${String(first)}`);
        const res = await probe.githubPr(first, second, realm.signal);
        if (realm.killed) throw new Error("the realm was killed");
        if (res.adapter !== "github_pr" || !res.ok || res.data === null) {
          throw new Error(res.error ?? "GitHub PR probe failed");
        }
        return realm.own({
          ...res.data,
          state: res.data.state.toUpperCase(),
        });
      },
    );

    const httpGetFn = realm.binding(
      "routine.http.get",
      async (first: unknown) => {
        const url =
          typeof first === "string"
            ? first
            : typeof first === "object" &&
                first !== null &&
                typeof (first as { url?: unknown }).url === "string"
              ? (first as { url: string }).url
              : undefined;
        if (url === undefined) {
          throw new TypeError("http.get expects (url: string) or ({ url })");
        }
        recordCallLine(stage, `$ http.get ${url}`);
        const res = await probe.httpGet(url, realm.signal);
        if (realm.killed) throw new Error("the realm was killed");
        return realm.own(res);
      },
    );

    const reserveWrite = (permission: RoutineScriptWrite): void => {
      if (stage === "check") checkDenied(permission);
      if (!declaredSet.has(permission)) {
        throw new Error(
          `write permission "${permission}" was not declared in execution.writes`,
        );
      }
      if (writes + 1 > input.budgets.maxWrites) {
        throw new Error(
          `write budget exceeded (${writes + 1} > maxWrites ${input.budgets.maxWrites})`,
        );
      }
      writes += 1;
    };

    const reserveAiCall = (
      kind: "ask" | "plan" | "delegate" | "agent",
    ): void => {
      if (stage === "check") checkDenied(`ai.${kind}`);
      if (aiCalls + 1 > input.budgets.maxAiCalls) {
        throw new Error(
          `AI call budget exceeded (${aiCalls + 1} > maxAiCalls ${input.budgets.maxAiCalls})`,
        );
      }
      aiCalls += 1;
    };

    const actorForWrite = (): TaskActor => {
      const captainId = deps.captain?.()?.identity()?.agentId;
      return captainId !== undefined
        ? { kind: "agent", agentId: captainId }
        : { kind: "system", agentId: null };
    };

    const tasksCommentFn = realm.binding(
      "routine.tasks.comment",
      (
        taskIdOrNumber: string | number,
        body: string,
        options?: { wake?: boolean; deliver?: boolean },
      ) => {
        reserveWrite("tasks.comment");
        const task = deps.board.find(String(taskIdOrNumber));
        if (task === undefined) {
          throw new Error(`no such task: ${String(taskIdOrNumber)}`);
        }
        if (typeof body !== "string" || body.trim() === "") {
          throw new Error("comment body must be a non-empty string");
        }
        recordCallLine(stage, `$ tasks.comment #${task.number}`);
        const wake = options?.wake === true;
        if (dryRun) {
          proposedWrites.push({
            permission: "tasks.comment",
            target: `#${task.number}`,
            args: { taskId: task.id, body, wake },
          });
          return realm.own({
            dryRun: true,
            taskId: task.id,
            taskNumber: task.number,
          });
        }
        const res = deps.board.comment(task.id, body, actorForWrite(), {
          wake,
          ...(options?.deliver === undefined
            ? {}
            : { deliver: options.deliver }),
        });
        return realm.own({
          taskId: task.id,
          taskNumber: task.number,
          activityId: res.activity.id,
        });
      },
    );

    const tasksUpdateFn = realm.binding(
      "routine.tasks.update",
      (
        taskIdOrNumber: string | number,
        patch: { title?: string; description?: string; status?: string },
      ) => {
        reserveWrite("tasks.update");
        const task = deps.board.find(String(taskIdOrNumber));
        if (task === undefined) {
          throw new Error(`no such task: ${String(taskIdOrNumber)}`);
        }
        if (patch === null || typeof patch !== "object") {
          throw new TypeError("tasks.update patch must be an object");
        }
        recordCallLine(
          stage,
          `$ tasks.update #${task.number}${patch.status ? ` status=${patch.status}` : ""}`,
        );
        if (dryRun) {
          proposedWrites.push({
            permission: "tasks.update",
            target: `#${task.number}`,
            args: { taskId: task.id, ...patch },
          });
          return realm.own({
            dryRun: true,
            taskId: task.id,
            taskNumber: task.number,
          });
        }
        const updated = deps.board.update(task.id, patch, actorForWrite());
        return realm.own(safeTaskView(deps.board, updated));
      },
    );

    const conversationsPostFn = realm.binding(
      "routine.conversations.post",
      async (
        first:
          | string
          | {
              conversationId?: string;
              text: string;
              channelId?: string;
              senderId?: string;
            },
        second?: string,
      ) => {
        reserveWrite("conversations.post");
        const payload =
          typeof first === "string"
            ? { conversationId: first, text: second ?? "" }
            : first;
        if (typeof payload.text !== "string" || payload.text.trim() === "") {
          throw new Error("conversations.post requires non-empty text");
        }
        if (payload.conversationId !== undefined) {
          const conv = deps.conversations.get(payload.conversationId);
          if (conv === undefined) {
            throw new Error(`no such conversation: ${payload.conversationId}`);
          }
          if (conv.archived) {
            throw new Error("conversation is archived");
          }
        } else if (
          payload.channelId === undefined &&
          payload.senderId === undefined
        ) {
          throw new Error(
            "conversations.post requires conversationId, channelId, or senderId",
          );
        }
        recordCallLine(
          stage,
          `$ conversations.post ${payload.conversationId ?? payload.channelId ?? payload.senderId ?? ""}`,
        );

        if (dryRun) {
          proposedWrites.push({
            permission: "conversations.post",
            target:
              payload.conversationId ??
              payload.channelId ??
              payload.senderId ??
              "unknown",
            args: { text: payload.text },
          });
          return realm.own({
            dryRun: true,
            conversationId: payload.conversationId ?? null,
            messageId: null,
          });
        }

        const captain = deps.captain?.();
        if (captain === undefined) {
          throw new Error("Captain is not set up to post in conversations");
        }
        const posted = await captain.post(payload);
        if (realm.killed) throw new Error("the realm was killed");
        return realm.own(posted);
      },
    );

    const artifactsPublishFn = realm.binding(
      "routine.artifacts.publish",
      async (publishInput: {
        title: string;
        content?: string;
        filename?: string;
        files?: { name: string; content: string }[];
        kind?: string;
        taskId?: string;
        conversationId?: string;
      }) => {
        reserveWrite("artifacts.publish");
        if (
          typeof publishInput?.title !== "string" ||
          publishInput.title.trim() === ""
        ) {
          throw new Error("artifacts.publish requires a non-empty title");
        }
        const files =
          Array.isArray(publishInput.files) && publishInput.files.length > 0
            ? publishInput.files.map((f) => ({
                name: f.name,
                bytes: Buffer.from(String(f.content ?? ""), "utf8"),
              }))
            : typeof publishInput.content === "string"
              ? [
                  {
                    name: publishInput.filename ?? "index.html",
                    bytes: Buffer.from(publishInput.content, "utf8"),
                  },
                ]
              : [];
        if (files.length === 0) {
          throw new Error("artifacts.publish requires content or files");
        }
        recordCallLine(
          stage,
          `$ artifacts.publish ${publishInput.title.trim()}`,
        );
        if (dryRun) {
          proposedWrites.push({
            permission: "artifacts.publish",
            target: publishInput.title.trim(),
            args: {
              title: publishInput.title.trim(),
              fileNames: files.map((f) => f.name),
            },
          });
          return realm.own({
            dryRun: true,
            title: publishInput.title.trim(),
            files: files.map((f) => f.name),
          });
        }
        const captainId =
          deps.captain?.()?.identity()?.agentId ?? `routine:${input.routineId}`;
        const published = await deps.artifacts.publish({
          title: publishInput.title,
          files,
          kind: publishInput.kind,
          taskId: publishInput.taskId,
          conversationId: publishInput.conversationId,
          publisherAgentId: captainId,
        });
        if (realm.killed) throw new Error("the realm was killed");
        return realm.own({
          artifactId: published.artifact.id,
          version: published.version.number,
          title: published.artifact.title,
        });
      },
    );

    const reportFn = realm.binding(
      "routine.report",
      (
        first: string | { title?: string; body: string; handoff?: string },
        second?: string,
        third?: { handoff?: string },
      ) => {
        if (stage === "check") checkDenied("routine.report");
        if (said !== undefined) {
          throw new Error(
            said.kind === "report"
              ? "This run already sent its report."
              : "This run already called noNews().",
          );
        }
        let title: string;
        let body: string;
        let handoff: string | undefined;
        if (typeof first === "string") {
          if (typeof second === "string") {
            title = first.trim();
            body = second.trim();
            handoff = third?.handoff;
          } else {
            body = first.trim();
            title = titleOf(body) ?? input.routineName;
          }
        } else if (typeof first === "object" && first !== null) {
          body = String(first.body ?? "").trim();
          title =
            (first.title ?? "").trim() || titleOf(body) || input.routineName;
          handoff = first.handoff;
        } else {
          throw new TypeError(
            "routine.report expects (body), (title, body), or ({ title?, body })",
          );
        }
        if (body === "")
          throw new Error("routine.report requires a non-empty body");
        said = { kind: "report", title, body };
        if (typeof handoff === "string" && handoff.trim() !== "") {
          handoffNotes = handoff.trim();
        }
        return realm.own({ status: "sent", title, report: body });
      },
    );

    const noNewsFn = realm.binding("routine.noNews", (handoff?: string) => {
      if (stage === "check") checkDenied("routine.noNews");
      if (said !== undefined) {
        throw new Error(
          said.kind === "report"
            ? "This run already sent its report."
            : "This run already called noNews().",
        );
      }
      said = { kind: "no_news" };
      if (typeof handoff === "string" && handoff.trim() !== "") {
        handoffNotes = handoff.trim();
      }
      return realm.own({ status: "no_news" });
    });

    const handoffFn = realm.binding("routine.handoff", (notes: string) => {
      if (stage === "check") checkDenied("routine.handoff");
      if (typeof notes !== "string" || notes.trim() === "") {
        throw new Error("routine.handoff notes cannot be empty");
      }
      handoffNotes = notes.trim();
      return realm.own({ ok: true });
    });

    const stepFn = realm.binding(
      "routine.step",
      async (
        title: string,
        fnOrOpts:
          | ((ctx: unknown) => unknown)
          | {
              kind?: "code" | "gate";
              when?: boolean;
              skipReason?: string;
              idempotencyKey?: string;
            },
        maybeFn?: (ctx: unknown) => unknown,
      ) => {
        if (typeof title !== "string" || title.trim() === "") {
          throw new TypeError("routine.step requires a non-empty title");
        }
        const hasOpts = typeof fnOrOpts !== "function";
        const opts = hasOpts ? (fnOrOpts ?? {}) : {};
        const fn = hasOpts ? maybeFn : fnOrOpts;
        if (typeof fn !== "function") {
          throw new TypeError("routine.step requires a callback function");
        }
        if (stage === "check") explicitStepUsedInCheck = true;
        else explicitStepUsedInRun = true;

        const kind: RoutineStepKind =
          opts.kind === "gate" || (opts.kind === undefined && stage === "check")
            ? "gate"
            : "code";

        const skipWithReason = (reason: string | null): undefined => {
          const t = now();
          if (reason !== null && reason !== "") gateReason = reason;
          startStep({
            kind,
            title,
            status: "skipped",
            startedAt: t,
            finishedAt: t,
            durationMs: 0,
            skipReason: reason,
            tokenCount: 0,
          });
          return undefined;
        };

        if (opts.when === false) {
          const reason =
            typeof opts.skipReason === "string" && opts.skipReason.trim() !== ""
              ? opts.skipReason.trim()
              : null;
          return skipWithReason(reason);
        }

        let idempotencyKey: string | undefined;
        if (opts.idempotencyKey !== undefined) {
          if (
            typeof opts.idempotencyKey !== "string" ||
            opts.idempotencyKey.trim() === "" ||
            opts.idempotencyKey.length > MAX_IDEMPOTENCY_KEY_CHARS
          ) {
            throw new TypeError(
              `routine.step idempotencyKey must be a non-empty string (<= ${MAX_IDEMPOTENCY_KEY_CHARS} chars)`,
            );
          }
          idempotencyKey = opts.idempotencyKey.trim();
          if (
            seenIdempotencyKeys.has(idempotencyKey) ||
            deps.idempotency?.has(input.routineId, idempotencyKey) === true
          ) {
            const reason =
              typeof opts.skipReason === "string" &&
              opts.skipReason.trim() !== ""
                ? opts.skipReason.trim()
                : `Idempotent skip (${idempotencyKey})`;
            return skipWithReason(reason);
          }
        }

        const created = startStep({
          kind,
          title,
          status: "running",
          startedAt: now(),
        });

        const setTitleFn = realm.binding(
          "routine.step.setTitle",
          (nextTitle: string) => {
            if (typeof nextTitle !== "string" || nextTitle.trim() === "") {
              return;
            }
            updateStepBoundary(
              created.index,
              { title: nextTitle },
              created.overflow,
            );
          },
        );
        const logFn = realm.binding("routine.step.log", (line: string) => {
          const text = typeof line === "string" ? line : String(line);
          appendStepCommand(created.index, text);
        });
        const stepCtx = makeRealmNamespace(realm, {
          setTitle: setTitleFn,
          log: logFn,
        });

        try {
          const value = await stepStorage.run(
            created.index,
            async () => await fn(stepCtx),
          );
          if (idempotencyKey !== undefined) {
            seenIdempotencyKeys.add(idempotencyKey);
            if (!dryRun) {
              deps.idempotency?.record(input.routineId, idempotencyKey, now());
            }
          }
          updateStepBoundary(
            created.index,
            {
              status: "completed",
              finishedAt: now(),
              preview: previewOfValue(value),
            },
            created.overflow,
          );
          return value;
        } catch (error) {
          if (pendingSkip !== undefined || error instanceof RoutineSkipSignal) {
            const reason =
              pendingSkip?.reason ??
              (error instanceof RoutineSkipSignal ? error.skipReason : null);
            updateStepBoundary(
              created.index,
              {
                status: "skipped",
                finishedAt: now(),
                skipReason: reason,
              },
              created.overflow,
            );
            throw error;
          }
          updateStepBoundary(
            created.index,
            {
              status: "failed",
              finishedAt: now(),
              error: errorMessage(error),
            },
            created.overflow,
          );
          throw error;
        }
      },
    );

    const skipFn = realm.binding("routine.skip", (reason?: string): never => {
      const normalized =
        typeof reason === "string" && reason.trim() !== ""
          ? reason.trim()
          : null;
      pendingSkip = { reason: normalized };
      gateReason = normalized ?? gateReason ?? "Skipped by routine guard";
      throw new RoutineSkipSignal(normalized);
    });

    const singleTurnLlm = async (options: {
      prompt: string;
      context?: unknown;
      schema?: unknown;
      model?: string | undefined;
      maxTokens?: number | undefined;
      system?: string | undefined;
    }): Promise<{ value: unknown; tokens: number }> => {
      const models = deps.models?.();
      const modelRef = options.model ?? deps.defaultModel?.();
      if (models === undefined || modelRef === undefined) {
        throw new Error("no LLM model configured for eta:ai");
      }
      const { provider, modelId } = parseModelId(modelRef);
      const model = models.getModel(provider, modelId);
      if (model === undefined) {
        throw new Error(`model unavailable: ${modelRef}`);
      }
      const hasSchema = options.schema !== undefined;
      const systemLines = [
        options.system ??
          "You are executing a single-turn step inside an Eta automated routine.",
        hasSchema
          ? `Respond ONLY with valid JSON matching this schema:\n${JSON.stringify(options.schema)}`
          : "Respond concisely with plain text.",
      ];
      const userParts = [options.prompt];
      if (options.context !== undefined) {
        userParts.push(`\nContext JSON:\n${JSON.stringify(options.context)}`);
      }
      const llmContext: Context = {
        systemPrompt: systemLines.join("\n\n"),
        messages: [
          {
            role: "user",
            timestamp: now(),
            content: [{ type: "text", text: userParts.join("\n") }],
          },
        ],
        // Explicit: single-turn structured call with NO tool loop.
        tools: undefined,
      };
      const stream = models.streamSimple(model, llmContext, {
        signal: realm.signal,
        maxTokens: options.maxTokens ?? 1_024,
      });
      const message = await stream.result();
      if (realm.killed) throw new Error("the realm was killed");
      if (message.stopReason === "error") {
        throw new Error(message.errorMessage ?? "AI call failed");
      }
      const tokens = sessionTokenTotal(message.usage);
      const text = extractAssistantText(message);
      if (!hasSchema) return { value: text, tokens };
      const parsed = parseJsonFromLlmText(text);
      validateAgainstSchema(parsed, options.schema);
      return { value: realm.own(parsed), tokens };
    };

    const aiAskFn = realm.binding(
      "ai.ask",
      async (
        prompt: string,
        options: {
          context?: unknown;
          schema?: unknown;
          model?: string;
          maxTokens?: number;
          system?: string;
        } = {},
      ) => {
        reserveAiCall("ask");
        if (typeof prompt !== "string" || prompt.trim() === "") {
          throw new Error("ai.ask requires a non-empty prompt");
        }
        const enclosingStep = stepStorage.getStore();
        const ownsStep = enclosingStep === undefined;
        let owned: ReturnType<typeof startStep> | undefined;
        if (ownsStep) {
          explicitStepUsedInRun = true;
          owned = startStep({
            kind: "agent",
            title: `AI Ask · ${prompt.trim().slice(0, 60)}`,
            status: "running",
            startedAt: now(),
          });
        } else {
          appendStepCommand(
            enclosingStep,
            `$ ai.ask ${prompt.trim().slice(0, 80)}`,
          );
        }

        try {
          if (dryRun && !input.dryRunLiveAi) {
            plannedAiCalls.push({
              kind: "ask",
              prompt,
              ...(options.model === undefined ? {} : { model: options.model }),
              usedStub: true,
            });
            const stub = stubFromSchema(options.schema);
            if (owned !== undefined) {
              updateStepBoundary(
                owned.index,
                {
                  status: "completed",
                  finishedAt: now(),
                  durationMs: 0,
                  preview: previewOfValue(stub),
                  tokenCount: 0,
                },
                owned.overflow,
              );
            }
            return realm.own(stub);
          }
          if (dryRun) {
            plannedAiCalls.push({
              kind: "ask",
              prompt,
              ...(options.model === undefined ? {} : { model: options.model }),
              usedStub: false,
            });
          }
          const { value, tokens } = await singleTurnLlm({ prompt, ...options });
          if (owned !== undefined) {
            addStepTokens(owned.index, tokens);
            updateStepBoundary(
              owned.index,
              {
                status: "completed",
                finishedAt: now(),
                preview: previewOfValue(value),
              },
              owned.overflow,
            );
          } else if (enclosingStep !== undefined) {
            addStepTokens(enclosingStep, tokens);
          }
          return value;
        } catch (error) {
          if (owned !== undefined) {
            updateStepBoundary(
              owned.index,
              {
                status: "failed",
                finishedAt: now(),
                error: errorMessage(error),
              },
              owned.overflow,
            );
          }
          throw error;
        }
      },
    );

    const aiPlanFn = realm.binding(
      "ai.plan",
      async (
        goal: string,
        options: { context?: unknown; maxSteps?: number; model?: string } = {},
      ) => {
        reserveAiCall("plan");
        if (typeof goal !== "string" || goal.trim() === "") {
          throw new Error("ai.plan requires a non-empty goal");
        }
        const enclosingStep = stepStorage.getStore();
        const ownsStep = enclosingStep === undefined;
        let owned: ReturnType<typeof startStep> | undefined;
        if (ownsStep) {
          explicitStepUsedInRun = true;
          owned = startStep({
            kind: "agent",
            title: `AI Plan · ${goal.trim().slice(0, 60)}`,
            status: "running",
            startedAt: now(),
          });
        } else {
          appendStepCommand(
            enclosingStep,
            `$ ai.plan ${goal.trim().slice(0, 80)}`,
          );
        }
        const planSchema = {
          type: "object",
          required: ["steps"],
          properties: {
            steps: {
              type: "array",
              items: {
                type: "object",
                required: ["id", "title", "action"],
                properties: {
                  id: { type: "string" },
                  title: { type: "string" },
                  action: { type: "string" },
                  target: { type: "string" },
                  rationale: { type: "string" },
                },
              },
            },
          },
        };
        try {
          if (dryRun && !input.dryRunLiveAi) {
            plannedAiCalls.push({
              kind: "plan",
              prompt: goal,
              ...(options.model === undefined ? {} : { model: options.model }),
              usedStub: true,
            });
            const stub = {
              goal,
              steps: [
                {
                  id: "step-1",
                  title: `Dry-run plan step for: ${goal.slice(0, 80)}`,
                  action: "noop",
                  rationale: "[dry-run stub]",
                },
              ],
            };
            if (owned !== undefined) {
              updateStepBoundary(
                owned.index,
                {
                  status: "completed",
                  finishedAt: now(),
                  durationMs: 0,
                  preview: previewOfValue(stub),
                  tokenCount: 0,
                },
                owned.overflow,
              );
            }
            return realm.own(stub);
          }
          if (dryRun) {
            plannedAiCalls.push({
              kind: "plan",
              prompt: goal,
              ...(options.model === undefined ? {} : { model: options.model }),
              usedStub: false,
            });
          }
          const maxSteps = options.maxSteps ?? 8;
          const { value, tokens } = await singleTurnLlm({
            prompt: `Create an actionable step-by-step plan (at most ${maxSteps} steps) for goal: ${goal}`,
            context: options.context,
            schema: planSchema,
            model: options.model,
          });
          const plan = value as { steps: unknown[] };
          const result = { goal, steps: plan.steps.slice(0, maxSteps) };
          if (owned !== undefined) {
            addStepTokens(owned.index, tokens);
            updateStepBoundary(
              owned.index,
              {
                status: "completed",
                finishedAt: now(),
                preview: previewOfValue(result),
              },
              owned.overflow,
            );
          } else if (enclosingStep !== undefined) {
            addStepTokens(enclosingStep, tokens);
          }
          return realm.own(result);
        } catch (error) {
          if (owned !== undefined) {
            updateStepBoundary(
              owned.index,
              {
                status: "failed",
                finishedAt: now(),
                error: errorMessage(error),
              },
              owned.overflow,
            );
          }
          throw error;
        }
      },
    );

    const resolveTargetAgent = (targetName: string) => {
      const trimmed = targetName.trim();
      if (trimmed.toLowerCase() === "captain") {
        const capId = deps.captain?.()?.identity()?.agentId;
        const cap =
          (capId === undefined ? undefined : deps.agents.get(capId)) ??
          deps.agents.list().find((a) => a.systemRole === "captain");
        if (cap === undefined) {
          throw new Error("Captain agent is not configured");
        }
        return cap;
      }
      const id = resolveAssignee(trimmed, deps.agents);
      if (id === undefined) {
        throw new Error(`unable to resolve agent "${targetName}"`);
      }
      const found = deps.agents.get(id);
      if (found === undefined) {
        throw new Error(`unable to resolve agent "${targetName}"`);
      }
      return found;
    };

    const buildScopedAgentTools = (
      baseDir: string,
      allowedRoots: readonly string[],
    ): { tools: KernelTool[]; allowedNames: Set<string> } => {
      const tools: KernelTool[] = [];
      const addTool = (tool: KernelTool) => {
        tools.push(tool);
      };
      const wrap = (raw: Parameters<typeof toKernelTool>[0]): KernelTool =>
        toKernelTool(raw, (ctx) => ctx) as KernelTool;

      // Always-available read-only investigation tools.
      addTool(
        wrap(
          defineTool({
            name: "read_file",
            label: "read_file",
            description:
              "Read a file inside the allowed workspace directory (scrubbed, up to 32 KiB).",
            parameters: Type.Object({
              path: Type.String(),
              startLine: Type.Optional(Type.Integer({ minimum: 1 })),
              endLine: Type.Optional(Type.Integer({ minimum: 1 })),
            }),
            async execute(args) {
              try {
                const target = resolveAllowedPath(
                  args.path,
                  baseDir,
                  allowedRoots,
                );
                const content = await readFile(target, "utf8");
                const lines = content.split(/\r?\n/);
                const start = (args.startLine ?? 1) - 1;
                const end = args.endLine ?? lines.length;
                const sliced = lines.slice(start, end).join("\n");
                return toolText(
                  cutUtf8Bytes(clean(sliced), MAX_AI_AGENT_READ_BYTES).text,
                );
              } catch (error) {
                return toolError(errorMessage(error));
              }
            },
          }),
        ),
      );

      addTool(
        wrap(
          defineTool({
            name: "list_files",
            label: "list_files",
            description:
              "List entries in a directory inside the allowed workspace.",
            parameters: Type.Object({
              path: Type.Optional(Type.String()),
            }),
            async execute(args) {
              try {
                const target = resolveAllowedPath(
                  args.path ?? ".",
                  baseDir,
                  allowedRoots,
                );
                const entries = await listFilesInDir(target);
                return toolText(entries.join("\n") || "(empty)");
              } catch (error) {
                return toolError(errorMessage(error));
              }
            },
          }),
        ),
      );

      addTool(
        wrap(
          defineTool({
            name: "grep_files",
            label: "grep_files",
            description:
              "Search text across files inside the allowed workspace (case-insensitive substring match).",
            parameters: Type.Object({
              pattern: Type.String(),
              path: Type.Optional(Type.String()),
            }),
            async execute(args) {
              try {
                const target = resolveAllowedPath(
                  args.path ?? ".",
                  baseDir,
                  allowedRoots,
                );
                const hits = await grepFilesInDir(target, args.pattern);
                return toolText(
                  hits.length > 0 ? clean(hits.join("\n")) : "(no matches)",
                );
              } catch (error) {
                return toolError(errorMessage(error));
              }
            },
          }),
        ),
      );

      addTool(
        wrap(
          defineTool({
            name: "list_tasks",
            label: "list_tasks",
            description: "List tasks on the Eta board (read-only).",
            parameters: Type.Object({
              status: Type.Optional(Type.String()),
              limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
            }),
            execute(args) {
              let items = deps.board.list({});
              if (args.status !== undefined && args.status.trim() !== "") {
                items = items.filter((t) => t.status === args.status);
              }
              const sliced = items
                .slice(0, args.limit ?? 50)
                .map((t) => safeTaskView(deps.board, t));
              return toolText(JSON.stringify(sliced, null, 2));
            },
          }),
        ),
      );

      addTool(
        wrap(
          defineTool({
            name: "get_task",
            label: "get_task",
            description: "Inspect a single task and its recent activity.",
            parameters: Type.Object({
              task: Type.String(),
            }),
            execute(args) {
              const record = deps.board.find(args.task);
              if (record === undefined) return toolError("no such task");
              const detail = deps.board.detail(record.id);
              if (detail === undefined) return toolError("no such task");
              const activity = deps.board
                .activity(record.id)
                .slice(-20)
                .map((a) => ({
                  id: a.id,
                  kind: a.kind,
                  createdAt: a.createdAt,
                  body: a.body === null ? null : scrub(a.body, []),
                }));
              return toolText(
                JSON.stringify(
                  { ...safeTaskView(deps.board, detail), activity },
                  null,
                  2,
                ),
              );
            },
          }),
        ),
      );

      addTool(
        wrap(
          defineTool({
            name: "github_pr",
            label: "github_pr",
            description: "Probe a GitHub pull request's status and checks.",
            parameters: Type.Object({
              repoOrUrl: Type.String(),
              number: Type.Optional(Type.Integer()),
            }),
            async execute(args, run) {
              try {
                const res = await probe.githubPr(
                  args.repoOrUrl,
                  args.number,
                  run.call.signal ?? realm.signal,
                );
                return toolText(JSON.stringify(res, null, 2));
              } catch (error) {
                return toolError(errorMessage(error));
              }
            },
          }),
        ),
      );

      addTool(
        wrap(
          defineTool({
            name: "http_get",
            label: "http_get",
            description: "Perform an SSRF-guarded HTTP GET request.",
            parameters: Type.Object({
              url: Type.String(),
            }),
            async execute(args, run) {
              try {
                const res = await probe.httpGet(
                  args.url,
                  run.call.signal ?? realm.signal,
                );
                return toolText(JSON.stringify(res, null, 2));
              } catch (error) {
                return toolError(errorMessage(error));
              }
            },
          }),
        ),
      );

      // Capability-gated write tools (unlocked ONLY when declared in `execution.writes`).
      if (declaredSet.has("tasks.comment")) {
        addTool(
          wrap(
            defineTool({
              name: "comment_task",
              label: "comment_task",
              description:
                "Post a comment on an Eta task (counts toward maxWrites).",
              parameters: Type.Object({
                task: Type.String(),
                body: Type.String(),
                wake: Type.Optional(Type.Boolean()),
              }),
              execute(args) {
                try {
                  reserveWrite("tasks.comment");
                  const task = deps.board.find(args.task);
                  if (task === undefined)
                    throw new Error(`no such task: ${args.task}`);
                  if (dryRun) {
                    proposedWrites.push({
                      permission: "tasks.comment",
                      target: `#${task.number}`,
                      args: {
                        taskId: task.id,
                        body: args.body,
                        wake: args.wake === true,
                      },
                    });
                    return toolText(
                      JSON.stringify({ dryRun: true, taskNumber: task.number }),
                    );
                  }
                  const res = deps.board.comment(
                    task.id,
                    args.body,
                    actorForWrite(),
                    {
                      wake: args.wake === true,
                    },
                  );
                  return toolText(
                    JSON.stringify({
                      taskNumber: task.number,
                      activityId: res.activity.id,
                    }),
                  );
                } catch (error) {
                  return toolError(errorMessage(error));
                }
              },
            }),
          ),
        );
      }

      if (declaredSet.has("tasks.update")) {
        addTool(
          wrap(
            defineTool({
              name: "update_task",
              label: "update_task",
              description:
                "Update an Eta task's title, description, or status (counts toward maxWrites).",
              parameters: Type.Object({
                task: Type.String(),
                title: Type.Optional(Type.String()),
                description: Type.Optional(Type.String()),
                status: Type.Optional(Type.String()),
              }),
              execute(args) {
                try {
                  reserveWrite("tasks.update");
                  const task = deps.board.find(args.task);
                  if (task === undefined)
                    throw new Error(`no such task: ${args.task}`);
                  const patch: {
                    title?: string;
                    description?: string;
                    status?: string;
                  } = {};
                  if (args.title !== undefined) patch.title = args.title;
                  if (args.description !== undefined)
                    patch.description = args.description;
                  if (args.status !== undefined) patch.status = args.status;
                  if (dryRun) {
                    proposedWrites.push({
                      permission: "tasks.update",
                      target: `#${task.number}`,
                      args: { taskId: task.id, ...patch },
                    });
                    return toolText(
                      JSON.stringify({ dryRun: true, taskNumber: task.number }),
                    );
                  }
                  const updated = deps.board.update(
                    task.id,
                    patch,
                    actorForWrite(),
                  );
                  return toolText(
                    JSON.stringify(safeTaskView(deps.board, updated)),
                  );
                } catch (error) {
                  return toolError(errorMessage(error));
                }
              },
            }),
          ),
        );
      }

      if (declaredSet.has("conversations.post")) {
        addTool(
          wrap(
            defineTool({
              name: "post_conversation",
              label: "post_conversation",
              description:
                "Post a message into an Eta conversation (counts toward maxWrites).",
              parameters: Type.Object({
                conversationId: Type.String(),
                text: Type.String(),
              }),
              async execute(args) {
                try {
                  reserveWrite("conversations.post");
                  const conv = deps.conversations.get(args.conversationId);
                  if (conv === undefined)
                    throw new Error(
                      `no such conversation: ${args.conversationId}`,
                    );
                  if (dryRun) {
                    proposedWrites.push({
                      permission: "conversations.post",
                      target: args.conversationId,
                      args: { text: args.text },
                    });
                    return toolText(
                      JSON.stringify({
                        dryRun: true,
                        conversationId: args.conversationId,
                      }),
                    );
                  }
                  const captain = deps.captain?.();
                  if (captain === undefined)
                    throw new Error(
                      "Captain is not set up to post in conversations",
                    );
                  const posted = await captain.post({
                    conversationId: args.conversationId,
                    text: args.text,
                  });
                  return toolText(JSON.stringify(posted));
                } catch (error) {
                  return toolError(errorMessage(error));
                }
              },
            }),
          ),
        );
      }

      if (declaredSet.has("artifacts.publish")) {
        addTool(
          wrap(
            defineTool({
              name: "publish_artifact",
              label: "publish_artifact",
              description:
                "Publish an HTML/text artifact (counts toward maxWrites).",
              parameters: Type.Object({
                title: Type.String(),
                content: Type.String(),
                filename: Type.Optional(Type.String()),
              }),
              async execute(args) {
                try {
                  reserveWrite("artifacts.publish");
                  const filename = args.filename ?? "index.html";
                  if (dryRun) {
                    proposedWrites.push({
                      permission: "artifacts.publish",
                      target: args.title.trim(),
                      args: { title: args.title.trim(), fileNames: [filename] },
                    });
                    return toolText(
                      JSON.stringify({
                        dryRun: true,
                        title: args.title.trim(),
                      }),
                    );
                  }
                  const captainId =
                    deps.captain?.()?.identity()?.agentId ??
                    `routine:${input.routineId}`;
                  const published = await deps.artifacts.publish({
                    title: args.title,
                    files: [
                      {
                        name: filename,
                        bytes: Buffer.from(args.content, "utf8"),
                      },
                    ],
                    publisherAgentId: captainId,
                  });
                  return toolText(
                    JSON.stringify({
                      artifactId: published.artifact.id,
                      version: published.version.number,
                      title: published.artifact.title,
                    }),
                  );
                } catch (error) {
                  return toolError(errorMessage(error));
                }
              },
            }),
          ),
        );
      }

      if (declaredSet.has("ai.delegate")) {
        addTool(
          wrap(
            defineTool({
              name: "delegate_task",
              label: "delegate_task",
              description:
                "Delegate a new task on the Eta board (counts toward maxAiCalls & maxWrites).",
              parameters: Type.Object({
                agent: Type.String(),
                brief: Type.String(),
                title: Type.Optional(Type.String()),
                conversationId: Type.Optional(Type.String()),
                branch: Type.Optional(Type.String()),
                status: Type.Optional(
                  Type.Union([Type.Literal("todo"), Type.Literal("backlog")]),
                ),
              }),
              async execute(args) {
                try {
                  reserveAiCall("delegate");
                  reserveWrite("ai.delegate");
                  const targetAgentId = resolveAssignee(
                    args.agent,
                    deps.agents,
                  );
                  if (targetAgentId === undefined) {
                    throw new Error(
                      `unable to resolve delegate agent "${args.agent}"`,
                    );
                  }
                  const title =
                    args.title?.trim() ||
                    args.brief.trim().split(/\r?\n/)[0]!.slice(0, 120);
                  if (dryRun) {
                    plannedAiCalls.push({
                      kind: "delegate",
                      prompt: args.brief,
                      usedStub: true,
                    });
                    proposedWrites.push({
                      permission: "ai.delegate",
                      target: args.agent,
                      args: {
                        agentId: targetAgentId,
                        title,
                        conversationId: args.conversationId ?? null,
                        ...(args.branch === undefined
                          ? {}
                          : { branch: args.branch }),
                      },
                    });
                    return toolText(
                      JSON.stringify({
                        dryRun: true,
                        agentId: targetAgentId,
                        title,
                      }),
                    );
                  }
                  const captain = deps.captain?.();
                  const fallbackConvId =
                    args.conversationId ??
                    (captain !== undefined
                      ? (await captain.conversation()).conversationId
                      : undefined) ??
                    deps.conversations.list().find((c) => !c.archived)?.id;
                  if (fallbackConvId === undefined) {
                    throw new Error(
                      "delegate_task requires a conversationId or active conversation",
                    );
                  }
                  const made = deps.board.make(
                    {
                      tasks: [
                        {
                          title,
                          description: args.brief,
                          assignee: targetAgentId,
                          ...(args.branch === undefined
                            ? {}
                            : { branch: args.branch }),
                        },
                      ],
                      conversationId: fallbackConvId,
                      status: args.status ?? "todo",
                    },
                    { kind: "user", agentId: null },
                  );
                  const created = made[0]!;
                  deps.onTaskCreatedByRoutine?.(created.id);
                  return toolText(
                    JSON.stringify({
                      taskId: created.id,
                      taskNumber: created.number,
                      agentId: targetAgentId,
                    }),
                  );
                } catch (error) {
                  return toolError(errorMessage(error));
                }
              },
            }),
          ),
        );
      }

      return { tools, allowedNames: new Set(tools.map((t) => t.name)) };
    };

    const aiAgentFn = realm.binding(
      "ai.agent",
      async (
        personaOrCaptain: string,
        options: {
          title?: string;
          when?: boolean;
          skipReason?: string;
          prompt: string;
          input?: unknown;
          schema?: unknown;
          cwd?: string;
          maxDurationMs?: number;
        },
      ) => {
        if (stage === "check") checkDenied("ai.agent");
        if (
          typeof personaOrCaptain !== "string" ||
          personaOrCaptain.trim() === ""
        ) {
          throw new TypeError(
            "ai.agent requires a non-empty agent name or 'Captain'",
          );
        }
        if (
          typeof options !== "object" ||
          options === null ||
          typeof options.prompt !== "string" ||
          options.prompt.trim() === ""
        ) {
          throw new TypeError(
            "ai.agent requires options with a non-empty prompt",
          );
        }
        const targetAgent = resolveTargetAgent(personaOrCaptain);
        explicitStepUsedInRun = true;
        const stepTitle =
          options.title?.trim() || `${targetAgent.name} · Agent`;

        if (options.when === false) {
          const reason =
            typeof options.skipReason === "string" &&
            options.skipReason.trim() !== ""
              ? options.skipReason.trim()
              : null;
          if (reason !== null) gateReason = reason;
          const t = now();
          startStep({
            kind: "agent",
            title: stepTitle,
            status: "skipped",
            startedAt: t,
            finishedAt: t,
            durationMs: 0,
            skipReason: reason,
            agentId: targetAgent.id,
            sessionId: null,
            tokenCount: 0,
          });
          return undefined;
        }

        let serializedInput: string | undefined;
        if (options.input !== undefined) {
          serializedInput = JSON.stringify(options.input);
          if (
            serializedInput !== undefined &&
            Buffer.byteLength(serializedInput, "utf8") >
              MAX_AI_AGENT_INPUT_BYTES
          ) {
            throw new Error(
              `ai.agent input exceeds ${MAX_AI_AGENT_INPUT_BYTES} bytes`,
            );
          }
        }

        reserveAiCall("agent");

        if (dryRun && !input.dryRunLiveAi) {
          plannedAiCalls.push({
            kind: "agent",
            prompt: options.prompt,
            ...(targetAgent.model === null ? {} : { model: targetAgent.model }),
            usedStub: true,
          });
          const stubOutput =
            options.schema !== undefined
              ? stubFromSchema(options.schema)
              : "[dry-run stub]";
          const stubText =
            typeof stubOutput === "string"
              ? stubOutput
              : JSON.stringify(stubOutput);
          const t = now();
          startStep({
            kind: "agent",
            title: stepTitle,
            status: "completed",
            startedAt: t,
            finishedAt: t,
            durationMs: 0,
            preview: stubText,
            agentId: targetAgent.id,
            sessionId: null,
            tokenCount: 0,
          });
          return realm.own({
            agentId: targetAgent.id,
            sessionId: null,
            text: stubText,
            output: stubOutput,
            tokenCount: 0,
            toolCalls: [],
          });
        }

        if (dryRun) {
          plannedAiCalls.push({
            kind: "agent",
            prompt: options.prompt,
            ...(targetAgent.model === null ? {} : { model: targetAgent.model }),
            usedStub: false,
          });
        }

        const sessions = deps.sessions?.();
        const modelRef = targetAgent.model ?? deps.defaultModel?.();
        if (sessions === undefined) {
          throw new Error("ai.agent requires SessionManager to be configured");
        }
        if (modelRef === undefined) {
          throw new Error(
            `no LLM model configured for agent "${targetAgent.name}"`,
          );
        }

        const defaultCwd = join(
          deps.dataDir ?? tmpdir(),
          "routines",
          input.routineId,
        );
        const allowedRoots = [defaultCwd, ...(deps.allowedCwds?.() ?? [])];
        const cwd =
          options.cwd !== undefined && options.cwd.trim() !== ""
            ? resolveAllowedPath(options.cwd.trim(), defaultCwd, allowedRoots)
            : defaultCwd;
        await mkdir(cwd, { recursive: true });

        const created = startStep({
          kind: "agent",
          title: stepTitle,
          status: "running",
          startedAt: now(),
          agentId: targetAgent.id,
          sessionId: null,
        });

        const baseCommands = created.overflow ? [...created.step.commands] : [];
        const commandTracker = createStepCommandTracker({ clean });
        let stepTokens = 0;
        let finalText = "";
        let sessionId: string | undefined;
        let agentTimer: ReturnType<typeof setTimeout> | undefined;
        let offs: (() => void)[] = [];

        const elapsed = Math.max(0, now() - startedAt);
        const remainingMs = Math.max(1, input.budgets.maxDurationMs - elapsed);
        const agentLimitMs = Math.min(
          remainingMs,
          Math.max(
            1_000,
            options.maxDurationMs ?? DEFAULT_AI_AGENT_MAX_DURATION_MS,
          ),
        );

        let resolveCleanup!: () => void;
        const cleanupDone = new Promise<void>((r) => {
          resolveCleanup = r;
        });
        activeAgentCleanups.add(cleanupDone);

        try {
          const managed = await sessions.create({
            cwd,
            title: stepTitle,
            agentId: targetAgent.id,
            conversationId: routineStepKey(
              input.runId ?? "dry-run",
              created.index,
            ),
            model: modelRef,
            ...(targetAgent.runtime === "eta" && targetAgent.persona !== ""
              ? { persona: targetAgent.persona }
              : {}),
          });
          sessionId = managed.meta.id;
          updateStepBoundary(created.index, { sessionId }, created.overflow);
          const { tools, allowedNames } = buildScopedAgentTools(
            cwd,
            allowedRoots,
          );
          for (const tool of tools) {
            managed.session.kernel.tools.register(tool);
          }
          managed.session.kernel.config.update({
            activeToolNames: [...allowedNames],
          });
          managed.session.kernel.tools.use({
            name: "routine-ai-agent-capability-guard",
            before(name, args) {
              return allowedNames.has(name)
                ? { ok: true, args }
                : {
                    ok: false,
                    blockReason: `Tool "${name}" is not allowed in capability-scoped ai.agent session`,
                  };
            },
          });

          const on = kernelOn(managed.session.kernel.ctx);
          offs = [
            on("tool:start", ({ toolCallId, toolName, args }) => {
              if (!commandTracker.onToolStart({ toolCallId, toolName, args })) {
                return;
              }
              setStepCommands(created.index, [
                ...baseCommands,
                ...commandTracker.commands(),
              ]);
            }),
            on("tool:end", ({ toolCallId, toolName, result }) => {
              if (!commandTracker.onToolEnd({ toolCallId, toolName, result })) {
                return;
              }
              setStepCommands(created.index, [
                ...baseCommands,
                ...commandTracker.commands(),
              ]);
            }),
            on("message:end", ({ message }) => {
              if (message.role !== "assistant") return;
              const spoken = extractAssistantText(message);
              const hasText = spoken.trim() !== "";
              if (hasText) finalText = spoken;
              const delta = sessionTokenTotal(message.usage);
              if (delta > 0) stepTokens += delta;
              if (!hasText && delta <= 0) return;
              updateAgentStepProgress(
                created.index,
                hasText ? finalText : undefined,
                delta,
                created.overflow,
              );
            }),
          ];

          const promptParts = [options.prompt.trim()];
          if (serializedInput !== undefined) {
            promptParts.push(`\nInput JSON:\n${serializedInput}`);
          }
          if (options.schema !== undefined) {
            promptParts.push(
              `\nRespond ONLY with valid JSON matching this schema:\n${JSON.stringify(options.schema)}`,
            );
          }
          managed.session.kernel.nextRun({
            role: "user",
            timestamp: now(),
            content: [{ type: "text", text: promptParts.join("\n") }],
          });

          let timedOut = false;
          const abortPromise = new Promise<never>((_resolve, reject) => {
            const abortRun = (err: Error) => {
              managed.session.runner.abort();
              reject(err);
            };
            const onRealmAbort = () =>
              abortRun(
                realm.signal.reason instanceof Error
                  ? realm.signal.reason
                  : new Error("ai.agent aborted"),
              );
            if (realm.signal.aborted) {
              onRealmAbort();
              return;
            }
            realm.signal.addEventListener("abort", onRealmAbort, {
              once: true,
            });
            offs.push(() =>
              realm.signal.removeEventListener("abort", onRealmAbort),
            );
            agentTimer = setTimeout(() => {
              timedOut = true;
              abortRun(
                new Error(
                  `ai.agent step "${stepTitle}" timed out after ${agentLimitMs} ms`,
                ),
              );
            }, agentLimitMs);
          });

          const runPromise = managed.session.runner.run();
          runPromise.catch(() => {});
          const result = await Promise.race([runPromise, abortPromise]);
          if (timedOut) {
            throw new Error(
              `ai.agent step "${stepTitle}" timed out after ${agentLimitMs} ms`,
            );
          }
          if (realm.killed) throw new Error("the realm was killed");
          if (result.status === "failed") {
            throw new Error(result.error ?? "ai.agent session failed");
          }
          if (result.status === "aborted") {
            throw new Error("ai.agent session aborted");
          }

          let output: unknown = finalText;
          if (options.schema !== undefined) {
            const parsed = parseJsonFromLlmText(finalText);
            validateAgainstSchema(parsed, options.schema);
            output = parsed;
          }

          updateStepBoundary(
            created.index,
            {
              status: "completed",
              finishedAt: now(),
              preview: finalText,
              commands: [...baseCommands, ...commandTracker.commands()],
              tokenCount: stepTokens,
            },
            created.overflow,
          );
          return realm.own({
            agentId: targetAgent.id,
            sessionId,
            text: finalText,
            output,
            tokenCount: stepTokens,
            toolCalls: scrubStepCommands(commandTracker.commands(), clean),
          });
        } catch (error) {
          updateStepBoundary(
            created.index,
            {
              status: "failed",
              finishedAt: now(),
              error: errorMessage(error),
              commands: [...baseCommands, ...commandTracker.commands()],
              tokenCount: stepTokens,
            },
            created.overflow,
          );
          throw error;
        } finally {
          clearTimeout(agentTimer);
          for (const off of offs) off();
          if (sessionId !== undefined) {
            await sessions
              .setMeta(sessionId, { archived: true })
              .then(() => sessions.close(sessionId!))
              .catch(() => {});
          }
          activeAgentCleanups.delete(cleanupDone);
          resolveCleanup();
        }
      },
    );

    const aiDelegateFn = realm.binding(
      "ai.delegate",
      async (
        agent: string,
        brief: string,
        options: {
          title?: string;
          conversationId?: string;
          branch?: string;
          status?: "todo" | "backlog";
        } = {},
      ) => {
        reserveAiCall("delegate");
        reserveWrite("ai.delegate");
        if (typeof agent !== "string" || agent.trim() === "") {
          throw new Error("ai.delegate requires an agent name or id");
        }
        if (typeof brief !== "string" || brief.trim() === "") {
          throw new Error("ai.delegate requires a non-empty brief");
        }
        const targetAgentId = resolveAssignee(agent, deps.agents);
        if (targetAgentId === undefined) {
          throw new Error(`unable to resolve delegate agent "${agent}"`);
        }
        const title =
          options.title?.trim() ||
          brief.trim().split(/\r?\n/)[0]!.slice(0, 120);
        recordCallLine(stage, `$ ai.delegate ${agent} ${title}`);

        if (dryRun) {
          plannedAiCalls.push({
            kind: "delegate",
            prompt: brief,
            usedStub: true,
          });
          proposedWrites.push({
            permission: "ai.delegate",
            target: agent,
            args: {
              agentId: targetAgentId,
              title,
              conversationId: options.conversationId ?? null,
              ...(options.branch === undefined
                ? {}
                : { branch: options.branch }),
            },
          });
          return realm.own({
            dryRun: true,
            agentId: targetAgentId,
            title,
            taskId: null,
          });
        }

        const captain = deps.captain?.();
        if (options.conversationId !== undefined) {
          const conv = deps.conversations.get(options.conversationId);
          if (conv === undefined) {
            throw new Error(`no such conversation: ${options.conversationId}`);
          }
          if (conv.kind === "group" && captain !== undefined) {
            const dispatched = await captain.dispatchTask({
              conversationId: conv.id,
              title,
              description: brief,
              assignee: targetAgentId,
              ...(options.branch === undefined
                ? {}
                : { branch: options.branch }),
              status: options.status ?? "todo",
            });
            if (realm.killed) throw new Error("the realm was killed");
            deps.onTaskCreatedByRoutine?.(dispatched.task.id);
            return realm.own({
              taskId: dispatched.task.id,
              taskNumber: dispatched.task.number,
              agentId: targetAgentId,
            });
          }
        }

        const fallbackConvId =
          options.conversationId ??
          (captain !== undefined
            ? (await captain.conversation()).conversationId
            : undefined) ??
          deps.conversations.list().find((c) => !c.archived)?.id;
        if (fallbackConvId === undefined) {
          throw new Error(
            "ai.delegate requires a conversationId or at least one active project conversation",
          );
        }
        const made = deps.board.make(
          {
            tasks: [
              {
                title,
                description: brief,
                assignee: targetAgentId,
                ...(options.branch === undefined
                  ? {}
                  : { branch: options.branch }),
              },
            ],
            conversationId: fallbackConvId,
            status: options.status ?? "todo",
          },
          { kind: "user", agentId: null },
        );
        const created = made[0]!;
        deps.onTaskCreatedByRoutine?.(created.id);
        return realm.own({
          taskId: created.id,
          taskNumber: created.number,
          agentId: targetAgentId,
        });
      },
    );

    const tasksNs = makeRealmNamespace(realm, {
      list: tasksListFn,
      get: tasksGetFn,
      comment: tasksCommentFn,
      update: tasksUpdateFn,
    });
    const githubNs = makeRealmNamespace(realm, {
      pr: githubPrFn,
      prStatus: githubPrStatusFn,
    });
    const httpNs = makeRealmNamespace(realm, {
      get: httpGetFn,
    });
    const conversationsNs = makeRealmNamespace(realm, {
      post: conversationsPostFn,
    });
    const artifactsNs = makeRealmNamespace(realm, {
      publish: artifactsPublishFn,
    });
    const ctxFrozen = buildRealmFrozen(realm, ctxPayload);

    const routineExport = makeRealmNamespace(realm, {
      tasks: tasksNs,
      github: githubNs,
      http: httpNs,
      conversations: conversationsNs,
      artifacts: artifactsNs,
      step: stepFn,
      skip: skipFn,
      report: reportFn,
      noNews: noNewsFn,
      handoff: handoffFn,
      ctx: ctxFrozen,
    });

    const aiExport = makeRealmNamespace(realm, {
      ask: aiAskFn,
      plan: aiPlanFn,
      delegate: aiDelegateFn,
      agent: aiAgentFn,
    });

    const watchBoardNs = makeRealmNamespace(realm, {
      listTasks: tasksListFn,
      getTask: tasksGetFn,
    });

    // Naming invariant: NEVER export `eta` from `"eta:routine"`, `"eta:ai"`, or `"eta:watch"`.
    const routineMod = realm.synthetic("eta:routine", {
      routine: routineExport,
    });
    const aiMod = realm.synthetic("eta:ai", { ai: aiExport });
    const watchMod = realm.synthetic("eta:watch", {
      github: githubNs,
      http: httpNs,
      board: watchBoardNs,
    });

    let userMod: vm.Module | undefined;
    const driverId =
      stage === "check" ? "routine-check-driver.mjs" : "routine-driver.mjs";

    const resolveAllowed = async (specifier: string): Promise<vm.Module> => {
      const target =
        specifier === "eta:routine"
          ? routineMod
          : specifier === "eta:ai"
            ? aiMod
            : specifier === "eta:watch"
              ? watchMod
              : undefined;
      if (target === undefined) {
        throw new Error(
          `cannot import "${specifier}" from routine-user.mjs: not mounted`,
        );
      }
      if (target.status === "unlinked") {
        await target.link(() => {
          throw new Error("unexpected link in synthetic module");
        });
      }
      if (target.status === "linked") await target.evaluate();
      return target;
    };

    return (specifier: string, from: string) => {
      if (specifier === "eta:routine") return routineMod;
      if (specifier === "eta:ai") return aiMod;
      if (specifier === "eta:watch") return watchMod;
      if (specifier === "eta:routine-user" && from === driverId) {
        if (userMod === undefined) {
          userMod = new vm.SourceTextModule(input.script, {
            context: realm.context,
            identifier: "routine-user.mjs",
            importModuleDynamically: async (inner: string) =>
              await resolveAllowed(inner),
          });
        }
        return userMod;
      }
      return undefined;
    };
  };

  const runStage = async (
    stage: "check" | "run",
    driverSource: string,
    driverId: string,
    syncTimeoutMs: number,
    asyncTimeoutMs: number,
    ctxPayload: unknown,
  ): Promise<unknown> => {
    let scopeHandle: { seal: () => Effect[] } | undefined;
    let timedOut = false;
    let sealedEffects: Effect[] | undefined;

    const realm = new Realm({
      name: `routine-${stage}`,
      onConsole: deps.onConsole ?? (() => {}),
      mounts: (r) => buildModules(r, stage, ctxPayload),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(
        new Error(`routine ${stage} timed out after ${asyncTimeoutMs} ms`),
      );
    }, asyncTimeoutMs);

    const onExternalAbort = () => {
      controller.abort(
        input.signal?.reason ?? new Error("routine script aborted"),
      );
    };
    if (input.signal !== undefined) {
      if (input.signal.aborted) onExternalAbort();
      else
        input.signal.addEventListener("abort", onExternalAbort, { once: true });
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
      const evalPromise = realm.evaluate(driverSource, {
        identifier: driverId,
        timeoutMs: syncTimeoutMs,
        onScope: (handle) => {
          scopeHandle = handle;
        },
      });
      evalPromise.catch(() => {});
      const evaluation = await Promise.race([evalPromise, abortPromise]);
      allEffects.push(...evaluation.effects);
      return realm.own(evaluation.value);
    } catch (error) {
      allEffects.push(...(sealedEffects ?? scopeHandle?.seal() ?? []));
      if (timedOut) {
        throw new Error(
          `routine ${stage} timed out after ${asyncTimeoutMs} ms`,
        );
      }
      throw error;
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onExternalAbort);
      if (!realm.killed) {
        scopeHandle?.seal();
        realm.kill();
      }
      if (activeAgentCleanups.size > 0) {
        await Promise.allSettled([...activeAgentCleanups]);
      }
    }
  };

  let runStartedAt = startedAt;
  try {
    let payload: unknown = null;
    let triggered = true;
    let matchedCount = 0;
    let matchedPreview: unknown[] = [];

    if (input.hasCheck !== false) {
      const checkStartedAt = now();
      let checkEnvelope: { hasCheck?: boolean; result?: unknown } | null = null;
      try {
        checkEnvelope = (await runStage(
          "check",
          CHECK_DRIVER,
          "routine-check-driver.mjs",
          Math.min(CHECK_SYNC_TIMEOUT_MS, input.budgets.maxDurationMs),
          Math.min(CHECK_ASYNC_TIMEOUT_MS, input.budgets.maxDurationMs),
          {
            now: checkStartedAt,
            previousRunAt: input.previousRunAt ?? null,
            routine: {
              id: input.routineId,
              name: input.routineName,
              timezone: input.timezone,
            },
            triggerEvents: input.triggerEvents ?? null,
            dryRun,
          },
        )) as { hasCheck?: boolean; result?: unknown } | null;
      } catch (checkError) {
        if (
          pendingSkip !== undefined ||
          checkError instanceof RoutineSkipSignal
        ) {
          const skipReason =
            pendingSkip?.reason ??
            (checkError instanceof RoutineSkipSignal
              ? checkError.skipReason
              : null) ??
            "Skipped by routine guard";
          gateReason = skipReason;
          if (!explicitStepUsedInCheck) {
            startStep({
              kind: "gate",
              title: "Pre-check guard",
              status: "skipped",
              startedAt: checkStartedAt,
              finishedAt: now(),
              commands: checkCommands,
              skipReason,
              tokenCount: 0,
            });
          }
          const durationMs = now() - startedAt;
          const stepSnapshots = steps.map(snapshotStep);
          return {
            outcome: { status: "no_news" },
            durationMs,
            aiCalls,
            writes,
            tokenCount: totalTokens,
            gateReason,
            steps: stepSnapshots,
            effects: allEffects,
            ...(dryRun
              ? {
                  dryRun: {
                    ok: true,
                    durationMs,
                    summary: {
                      triggered: false,
                      matchedCount: 0,
                      matchedPreview: [],
                      plannedAiCalls,
                      proposedWrites,
                      gateReason,
                      steps: stepSnapshots,
                      proposedOutcome: { status: "no_news" },
                    },
                  },
                }
              : {}),
          };
        }
        throw checkError;
      }

      if (checkEnvelope?.hasCheck === true) {
        const checkOut = checkEnvelope.result;
        if (
          typeof checkOut !== "object" ||
          checkOut === null ||
          Array.isArray(checkOut) ||
          typeof (checkOut as { trigger?: unknown }).trigger !== "boolean"
        ) {
          throw new Error(
            "check(ctx) must return an object { trigger: boolean, payload?: unknown, reason?: string }",
          );
        }
        const res = checkOut as {
          trigger: boolean;
          payload?: unknown;
          reason?: unknown;
        };
        triggered = res.trigger;
        payload = res.payload ?? null;
        ({ matchedCount, matchedPreview } = summarizeMatched(payload));
        const resReason =
          typeof res.reason === "string" && res.reason.trim() !== ""
            ? res.reason.trim()
            : null;

        if (!triggered) {
          gateReason =
            resReason ?? gateReason ?? "Pre-check guard did not match";
        }
        if (!explicitStepUsedInCheck) {
          startStep({
            kind: "gate",
            title: "Pre-check guard",
            status: "completed",
            startedAt: checkStartedAt,
            finishedAt: now(),
            commands: checkCommands,
            preview:
              triggered && matchedCount > 0 ? `Matched ${matchedCount}` : null,
            skipReason: !triggered ? gateReason : null,
            tokenCount: 0,
          });
        }

        if (!triggered) {
          const outcome: RunOutcome = { status: "no_news" };
          const durationMs = now() - startedAt;
          const stepSnapshots = steps.map(snapshotStep);
          return {
            outcome,
            durationMs,
            aiCalls,
            writes,
            tokenCount: totalTokens,
            gateReason,
            steps: stepSnapshots,
            effects: allEffects,
            ...(dryRun
              ? {
                  dryRun: {
                    ok: true,
                    durationMs,
                    summary: {
                      triggered: false,
                      matchedCount: 0,
                      matchedPreview: [],
                      plannedAiCalls,
                      proposedWrites,
                      gateReason,
                      steps: stepSnapshots,
                      proposedOutcome: { status: "no_news" },
                    },
                  },
                }
              : {}),
          };
        }
      }
    }

    const elapsedSoFar = Math.max(0, now() - startedAt);
    const remainingMs = Math.max(1, input.budgets.maxDurationMs - elapsedSoFar);
    runStartedAt = now();
    let runOut: unknown;
    try {
      runOut = await runStage(
        "run",
        RUN_DRIVER,
        "routine-driver.mjs",
        Math.min(RUN_SYNC_TIMEOUT_MS, remainingMs),
        remainingMs,
        {
          now: runStartedAt,
          previousRunAt: input.previousRunAt ?? null,
          routine: {
            id: input.routineId,
            name: input.routineName,
            timezone: input.timezone,
          },
          triggerEvents: input.triggerEvents ?? null,
          payload,
          dryRun,
        },
      );
    } catch (runError) {
      if (pendingSkip !== undefined || runError instanceof RoutineSkipSignal) {
        const skipReason =
          pendingSkip?.reason ??
          (runError instanceof RoutineSkipSignal
            ? runError.skipReason
            : null) ??
          gateReason ??
          "Skipped by routine guard";
        gateReason = skipReason;
        if (!explicitStepUsedInRun) {
          startStep({
            kind: "code",
            title: input.routineName,
            status: "skipped",
            startedAt: runStartedAt,
            finishedAt: now(),
            commands: runCommands,
            skipReason,
            tokenCount: 0,
          });
        }
        const handoff =
          handoffNotes === undefined ? {} : { handoff: handoffNotes };
        const durationMs = now() - startedAt;
        const stepSnapshots = steps.map(snapshotStep);
        return {
          outcome: { status: "no_news", ...handoff },
          durationMs,
          aiCalls,
          writes,
          tokenCount: totalTokens,
          gateReason,
          steps: stepSnapshots,
          effects: allEffects,
          ...(dryRun
            ? {
                dryRun: {
                  ok: true,
                  durationMs,
                  summary: {
                    triggered,
                    matchedCount,
                    matchedPreview,
                    plannedAiCalls,
                    proposedWrites,
                    gateReason,
                    steps: stepSnapshots,
                    proposedOutcome: { status: "no_news" },
                  },
                },
              }
            : {}),
        };
      }
      throw runError;
    }

    if (said === undefined && typeof runOut === "object" && runOut !== null) {
      const candidate = runOut as {
        status?: unknown;
        title?: unknown;
        report?: unknown;
        body?: unknown;
      };
      if (candidate.status === "sent" && typeof candidate.report === "string") {
        said = {
          kind: "report",
          title:
            typeof candidate.title === "string" && candidate.title.trim() !== ""
              ? candidate.title.trim()
              : (titleOf(candidate.report) ?? input.routineName),
          body: candidate.report,
        };
      } else if (candidate.status === "no_news") {
        said = { kind: "no_news" };
      }
    }

    if (said === undefined) {
      throw new Error(
        "scripted routine run() ended without calling routine.report() or routine.noNews()",
      );
    }

    // Implicit single-step fallback when `run(ctx)` calls no `routine.step()` or top-level `ai.*`.
    if (!explicitStepUsedInRun) {
      startStep({
        kind: "code",
        title: input.routineName,
        status: "completed",
        startedAt: runStartedAt,
        finishedAt: now(),
        commands: runCommands,
        preview: said.kind === "report" ? said.body : null,
        tokenCount: totalTokens,
      });
    }

    const handoff = handoffNotes === undefined ? {} : { handoff: handoffNotes };
    const outcome: RunOutcome =
      said.kind === "report"
        ? { status: "sent", title: said.title, report: said.body, ...handoff }
        : { status: "no_news", ...handoff };
    const durationMs = now() - startedAt;
    const stepSnapshots = steps.map(snapshotStep);

    return {
      outcome,
      durationMs,
      aiCalls,
      writes,
      tokenCount: totalTokens,
      gateReason,
      steps: stepSnapshots,
      effects: allEffects,
      ...(dryRun
        ? {
            dryRun: {
              ok: true,
              durationMs,
              summary: {
                triggered,
                matchedCount,
                matchedPreview,
                plannedAiCalls,
                proposedWrites,
                gateReason,
                steps: stepSnapshots,
                proposedOutcome:
                  said.kind === "report"
                    ? { status: "sent", title: said.title, report: said.body }
                    : { status: "no_news" },
              },
            },
          }
        : {}),
    };
  } catch (error) {
    const durationMs = now() - startedAt;
    const message = errorMessage(error);
    if (!explicitStepUsedInRun) {
      startStep({
        kind: "code",
        title: input.routineName,
        status: "failed",
        startedAt: runStartedAt,
        finishedAt: now(),
        commands: runCommands,
        error: message,
        tokenCount: totalTokens,
      });
    }
    const stepSnapshots = steps.map(snapshotStep);
    const handoff = handoffNotes === undefined ? {} : { handoff: handoffNotes };
    const outcome: RunOutcome = {
      status: "failed",
      error: message,
      ...handoff,
    };
    return {
      outcome,
      durationMs,
      aiCalls,
      writes,
      tokenCount: totalTokens,
      gateReason,
      steps: stepSnapshots,
      effects: allEffects,
      ...(dryRun
        ? {
            dryRun: {
              ok: false,
              durationMs,
              error: message,
              summary: {
                triggered: false,
                matchedCount: 0,
                matchedPreview: [],
                plannedAiCalls,
                proposedWrites,
                gateReason,
                steps: stepSnapshots,
                proposedOutcome: { status: "none" },
              },
            },
          }
        : {}),
    };
  }
}
