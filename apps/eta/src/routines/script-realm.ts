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
  RoutineScriptWrite,
  ScriptDryRunResult,
  TaskActor,
} from "@eta/client-contracts";
import type { AssistantMessage, Context, KernelModels } from "@eta/core";
import type { Effect } from "@eta/harness";
import type { SshTransport } from "@eta/ssh";
import type { PrivateNetworkAccess } from "@searxng-js/sex-egress";
import type { AgentStore } from "../agents/store";
import type { ArtifactService } from "../artifacts/service";
import type { CaptainService } from "../captain/service";
import type { ConversationStore } from "../conversations/store";
import type { TaskBoard } from "../tasks/board";
import type { PromptTriggerBatch } from "./prompts";
import type { RunOutcome } from "./store";
import { Buffer } from "node:buffer";
import * as vm from "node:vm";
import { Realm } from "@eta/harness";
import { parseModelId } from "@eta/server";
import {
  assertPublicUrl,
  decodeBody,
  parseHttpUrl,
  safeFetch,
} from "@searxng-js/sex-egress";
import { scrub } from "../diagnostics/scrub";
import { resolveAssignee } from "../tasks/assignee";
import { probeGithubPr, WATCH_RESULT_CAP } from "../watches/adapters";
import { blockedHere, privateNetworkAccessOf, proxyFor } from "../web/egress";
import { titleOf } from "./store";

const CHECK_SYNC_TIMEOUT_MS = 2_000;
const CHECK_ASYNC_TIMEOUT_MS = 15_000;
const RUN_SYNC_TIMEOUT_MS = 5_000;
const MAX_TASK_LIST_LIMIT = 200;
const MAX_MATCHED_PREVIEW = 10;
const GITHUB_PR_URL_RE =
  /^https?:\/\/github\.com\/([\w.-]{1,100}\/[\w.-]{1,100})\/pull\/(\d+)/i;
const PR_URL_EXTRACT_RE = /https?:\/\/github\.com\/[^\s)\]>]+/gi;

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
}

export interface ExecuteRoutineScriptResult {
  outcome: RunOutcome;
  durationMs: number;
  aiCalls: number;
  writes: number;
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

function extractAssistantText(message: AssistantMessage): string {
  const blocks = Array.isArray(message.content) ? message.content : [];
  return blocks
    .filter((b): b is { type: "text"; text: string } => b.type === "text")
    .map((b) => b.text)
    .join("");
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

  let aiCalls = 0;
  let writes = 0;
  let said:
    | { kind: "report"; title: string; body: string }
    | { kind: "no_news" }
    | undefined;
  let handoffNotes: string | undefined;

  const proposedWrites: DryRunWriteRecord[] = [];
  const plannedAiCalls: DryRunAiCallRecord[] = [];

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
        const res = await probe.githubPr(first, second, realm.signal);
        if (realm.killed) throw new Error("the realm was killed");
        return realm.own(res);
      },
    );

    const githubPrStatusFn = realm.binding(
      "routine.github.prStatus",
      async (first: unknown, second?: unknown) => {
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

    const reserveAiCall = (kind: "ask" | "plan" | "delegate"): void => {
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

    const singleTurnLlm = async (options: {
      prompt: string;
      context?: unknown;
      schema?: unknown;
      model?: string | undefined;
      maxTokens?: number | undefined;
      system?: string | undefined;
    }): Promise<unknown> => {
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
      const text = extractAssistantText(message);
      if (!hasSchema) return text;
      const parsed = parseJsonFromLlmText(text);
      validateAgainstSchema(parsed, options.schema);
      return realm.own(parsed);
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
        if (dryRun && !input.dryRunLiveAi) {
          plannedAiCalls.push({
            kind: "ask",
            prompt,
            ...(options.model === undefined ? {} : { model: options.model }),
            usedStub: true,
          });
          return realm.own(stubFromSchema(options.schema));
        }
        if (dryRun) {
          plannedAiCalls.push({
            kind: "ask",
            prompt,
            ...(options.model === undefined ? {} : { model: options.model }),
            usedStub: false,
          });
        }
        return await singleTurnLlm({ prompt, ...options });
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
        if (dryRun && !input.dryRunLiveAi) {
          plannedAiCalls.push({
            kind: "plan",
            prompt: goal,
            ...(options.model === undefined ? {} : { model: options.model }),
            usedStub: true,
          });
          return realm.own({
            goal,
            steps: [
              {
                id: "step-1",
                title: `Dry-run plan step for: ${goal.slice(0, 80)}`,
                action: "noop",
                rationale: "[dry-run stub]",
              },
            ],
          });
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
        const plan = (await singleTurnLlm({
          prompt: `Create an actionable step-by-step plan (at most ${maxSteps} steps) for goal: ${goal}`,
          context: options.context,
          schema: planSchema,
          model: options.model,
        })) as { steps: unknown[] };
        return realm.own({ goal, steps: plan.steps.slice(0, maxSteps) });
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
              status: options.status ?? "todo",
            });
            if (realm.killed) throw new Error("the realm was killed");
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
            tasks: [{ title, description: brief, assignee: targetAgentId }],
            conversationId: fallbackConvId,
            status: options.status ?? "todo",
          },
          { kind: "user", agentId: null },
        );
        const created = made[0]!;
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
      report: reportFn,
      noNews: noNewsFn,
      handoff: handoffFn,
      ctx: ctxFrozen,
    });

    const aiExport = makeRealmNamespace(realm, {
      ask: aiAskFn,
      plan: aiPlanFn,
      delegate: aiDelegateFn,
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
    }
  };

  try {
    let payload: unknown = null;
    let triggered = true;
    let matchedCount = 0;
    let matchedPreview: unknown[] = [];

    if (input.hasCheck !== false) {
      const checkEnvelope = (await runStage(
        "check",
        CHECK_DRIVER,
        "routine-check-driver.mjs",
        Math.min(CHECK_SYNC_TIMEOUT_MS, input.budgets.maxDurationMs),
        Math.min(CHECK_ASYNC_TIMEOUT_MS, input.budgets.maxDurationMs),
        {
          now: now(),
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
      if (checkEnvelope?.hasCheck === true) {
        const checkOut = checkEnvelope.result;
        if (
          typeof checkOut !== "object" ||
          checkOut === null ||
          Array.isArray(checkOut) ||
          typeof (checkOut as { trigger?: unknown }).trigger !== "boolean"
        ) {
          throw new Error(
            "check(ctx) must return an object { trigger: boolean, payload?: unknown }",
          );
        }
        const res = checkOut as { trigger: boolean; payload?: unknown };
        triggered = res.trigger;
        payload = res.payload ?? null;
        ({ matchedCount, matchedPreview } = summarizeMatched(payload));

        if (!triggered) {
          const outcome: RunOutcome = { status: "no_news" };
          const durationMs = now() - startedAt;
          return {
            outcome,
            durationMs,
            aiCalls,
            writes,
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
                      gateReason: null,
                      steps: [],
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
    const runOut = await runStage(
      "run",
      RUN_DRIVER,
      "routine-driver.mjs",
      Math.min(RUN_SYNC_TIMEOUT_MS, remainingMs),
      remainingMs,
      {
        now: now(),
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

    const handoff = handoffNotes === undefined ? {} : { handoff: handoffNotes };
    const outcome: RunOutcome =
      said.kind === "report"
        ? { status: "sent", title: said.title, report: said.body, ...handoff }
        : { status: "no_news", ...handoff };
    const durationMs = now() - startedAt;

    return {
      outcome,
      durationMs,
      aiCalls,
      writes,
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
                gateReason: null,
                steps: [],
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
                gateReason: null,
                steps: [],
                proposedOutcome: { status: "none" },
              },
            },
          }
        : {}),
    };
  }
}
