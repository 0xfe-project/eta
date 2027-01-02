/**
 * M1 Supervised Workers (`WorkerSupervisor`, #1907).
 *
 * `TaskRunner` owns execution attempts; `WorkerSupervisor` owns delegation lifecycle:
 * - Atomic admission (quota, depth, root delegation budget, request replay idempotency)
 * - Read-only mode enforcement (rejects write mode & unconstrained runtimes in M1)
 * - `worker_round` & `worker_delivery` persistence and stale-event rejection
 * - Dedicated compatibility projection onto `task.status` (never triggering board side effects)
 * - Idempotent internal `worker_callback` delivery via `Engine.wakeParticipant`
 * - Startup reconciliation (reconcile deadlines, stopping/interrupted rounds, and pending
 *   deliveries before scheduling new runs)
 */
import { createHash } from "node:crypto";
import type { BoardTaskStatus, MessageView } from "@eta/client-contracts";
import type { Database } from "bun:sqlite";
import type { AgentRecord, AgentStore } from "../agents/store";
import type { ConversationStore } from "../conversations/store";
import type { TaskRunStore } from "./runs";
import { isExternalRuntime } from "@eta/client-contracts";

/* ------------------------------------------------------------------ types */

type WorkerPhase =
  | "queued"
  | "starting"
  | "running"
  | "waiting_answer"
  | "waiting_children"
  | "waiting_external"
  | "redirecting"
  | "stopping"
  | "blocked"
  | "done"
  | "failed"
  | "timed_out"
  | "stopped"
  | "promoted";

export type WorkerOutcome =
  | "done"
  | "blocked"
  | "failed"
  | "timed_out"
  | "stopped"
  | "promoted";

type WorkerMode = "read" | "write";
type WorkerOwnerKind = "chat" | "task";
export type WorkerDeliveryState =
  | "pending"
  | "delivered"
  | "acknowledged"
  | "undeliverable"
  | "cancelled";

const ACTIVE_WORKER_PHASES: readonly WorkerPhase[] = [
  "queued",
  "starting",
  "running",
  "waiting_answer",
  "waiting_children",
  "waiting_external",
  "redirecting",
  "stopping",
];

const TERMINAL_WORKER_PHASES: readonly WorkerPhase[] = [
  "done",
  "blocked",
  "failed",
  "timed_out",
  "stopped",
  "promoted",
];

const TERMINAL_PHASE_SET = new Set<string>(TERMINAL_WORKER_PHASES);

const ACTIVE_PHASES_SQL = ACTIVE_WORKER_PHASES.map((p) => `'${p}'`).join(", ");

export const WORKER_TITLE_MAX_LEN = 80;
export const WORKER_DEFAULT_TIMEOUT_SEC = 900;
export const WORKER_MIN_TIMEOUT_SEC = 30;
export const WORKER_MAX_TIMEOUT_SEC = 3600;
const WORKER_DEFAULT_MAX_CONCURRENT = 4;
const WORKER_MIN_MAX_CONCURRENT = 1;
const WORKER_MAX_MAX_CONCURRENT = 16;
const WORKER_DEFAULT_MAX_DEPTH = 1;
const WORKER_MIN_MAX_DEPTH = 1;
const WORKER_MAX_MAX_DEPTH = 3;
const WORKER_DEFAULT_ROOT_BUDGET = 16;
export const WORKER_RECENT_EVENTS_DEFAULT = 12;
export const WORKER_RECENT_EVENTS_MAX = 50;

/**
 * Deny-by-default allowlist of tools permitted inside an M1 read-only supervised worker session
 * (§5: read-only is host-enforced at both registration and invocation, never prompt-only).
 * Excludes unrestricted ESM (`esmrun`/`esmrunandkeep`), shell/exec, file writes, `memory_write`,
 * `memory_archive`, `publish_artifact`, board mutations, MCP sinks, and arbitrary plugin tools.
 */
const READ_ONLY_WORKER_ALLOWED_TOOLS: ReadonlySet<string> = new Set([
  // File & codebase read-only inspection
  "read",
  "read_file",
  "grep",
  "grep_files",
  "find",
  "find_files",
  "glob",
  "ls",
  "list_files",
  "list_dir",
  "read_image",
  // Read-only memory & artifacts
  "memory_read",
  "memory_search",
  "search_artifacts",
  "read_artifact",
  // Read-only board & conversation metadata
  "list_tasks",
  "get_task",
  "conversation_info",
  // Read-only web & session inspection
  "web_search",
  "web_fetch",
  "list_capabilities",
  "read_state",
  "list_steps",
  "get_step",
]);

/** Whether a tool name is permitted inside an M1 read-only supervised worker session. */
export function isReadOnlyWorkerToolAllowed(toolName: string): boolean {
  return READ_ONLY_WORKER_ALLOWED_TOOLS.has(toolName.toLowerCase());
}

/**
 * Trusted caller identity resolved strictly from `SessionOwner` and `SessionMeta.agentId`.
 * Never constructed from model-supplied arguments.
 */
export type TrustedWorkerCaller =
  | {
      kind: "conversation";
      conversationId: string;
      agentId: string;
      /** Originating reply message id captured from `Engine.activeReplyMessage`, if any. */
      originMessageId?: string | null | undefined;
    }
  | {
      kind: "task";
      taskId: string;
      agentId: string;
      originLane?: string | null | undefined;
    };

/** User-level audit/control caller (allowed to inspect and stop any worker). */
interface UserAuditCaller {
  kind: "user";
}

export type WorkerCaller = TrustedWorkerCaller | UserAuditCaller;

export interface SpawnWorkerInput {
  title: string;
  spec: string;
  mode?: WorkerMode | undefined;
  role?: string | undefined;
  /** Target executor agent (id or name). Defaults to caller's own agentId. */
  agent?: string | undefined;
  /** Optional model override (`provider:modelId`). Built-in Eta runtime only. */
  model?: string | undefined;
  timeoutSec?: number | undefined;
  /** Tool-call / request idempotency key for replay deduplication. */
  requestId?: string | undefined;
}

export interface SpawnWorkerResult {
  workerId: string;
  number: number;
  generation: number;
  mode: WorkerMode;
  role: string | null;
  executorId: string;
  phase: WorkerPhase;
  deadlineAt: number;
  quota: { active: number; limit: number };
  replayed: boolean;
}

interface WorkerRoundRecord {
  taskId: string;
  generation: number;
  rootId: string;
  ownerKind: WorkerOwnerKind;
  originLane: string | null;
  executorId: string;
  modelOverride: string | null;
  currentRunId: string | null;
  requestId: string | null;
  ownershipVersion: number;
  lastConsumedSeq: number;
  phase: WorkerPhase;
  deadlineAt: number | null;
  stopReason: string | null;
  outcome: WorkerOutcome | null;
  summary: string | null;
  errorCode: string | null;
  resultRef: string | null;
  createdAt: number;
  updatedAt: number;
  settledAt: number | null;
}

interface WorkerDeliveryRecord {
  id: string;
  taskId: string;
  generation: number;
  kind: string;
  dedupeKey: string;
  sequence: number;
  targetOwner: string;
  payloadRef: string | null;
  state: WorkerDeliveryState;
  receiptId: string | null;
  createdAt: number;
  updatedAt: number;
}

interface WorkerWorkspaceRecord {
  taskId: string;
  baseRevision: string | null;
  resultRevision: string | null;
  deliveryState: string;
  cleanupState: string;
  leaseGeneration: number;
  retainUntil: number | null;
  updatedAt: number;
}

interface WorkerEventView {
  id: string;
  kind: string;
  body: string | null;
  createdAt: number;
}

export interface WorkerDetail {
  workerId: string;
  number: number;
  title: string;
  mode: WorkerMode;
  role: string | null;
  depth: number;
  executorId: string;
  originAgentId: string;
  originConversationId: string | null;
  originMessageId: string | null;
  originTaskId: string | null;
  createdAt: number;
  updatedAt: number;
  round: WorkerRoundRecord;
  deliveries: WorkerDeliveryRecord[];
  workspace: WorkerWorkspaceRecord | null;
  recentEvents: WorkerEventView[];
  pendingQuestions: readonly unknown[];
}

export interface WorkerSummaryItem {
  workerId: string;
  number: number;
  title: string;
  mode: WorkerMode;
  role: string | null;
  depth: number;
  executorId: string;
  originAgentId: string;
  originConversationId: string | null;
  originMessageId: string | null;
  originTaskId: string | null;
  generation: number;
  phase: WorkerPhase;
  outcome: WorkerOutcome | null;
  summary: string | null;
  errorCode: string | null;
  stopReason: string | null;
  deadlineAt: number | null;
  settledAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ListWorkersInput {
  status?: "active" | "completed" | "all" | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
  /** User-audit-only filters (ignored / rejected for agent callers). */
  originConversationId?: string | undefined;
  originTaskId?: string | undefined;
  originAgentId?: string | undefined;
}

export interface ListWorkersResult {
  workers: WorkerSummaryItem[];
  quota: { active: number; limit: number };
  nextCursor: string | null;
}

export interface StopWorkerInput {
  workerId: string;
  generation?: number | undefined;
  reason?: string | undefined;
  cleanupWorktree?: boolean | undefined;
}

interface StopWorkerItemResult {
  workerId: string;
  number: number;
  generation: number;
  status: "stopped" | "stopping" | "already_settled";
  phase: WorkerPhase;
  cleanupState: string;
}

export interface StopWorkerResult {
  workerId: string;
  status: "stopped" | "stopping" | "already_settled";
  affected: StopWorkerItemResult[];
}

export interface SettleRoundInput {
  workerId: string;
  generation: number;
  runId?: string | null | undefined;
  ownershipVersion?: number | undefined;
  lastConsumedSeq?: number | undefined;
  outcome: Exclude<WorkerOutcome, "promoted">;
  summary?: string | null | undefined;
  errorCode?: string | null | undefined;
  resultRef?: string | null | undefined;
  stopReason?: string | null | undefined;
  /** Internal watchdog override when an active run fails to report exit within the stop grace period. */
  forceWatchdog?: boolean | undefined;
}

export interface SettleRoundResult {
  accepted: boolean;
  reason?: string | undefined;
  phase?: WorkerPhase | undefined;
  deliveryCreated?: boolean | undefined;
}

export interface ReconcileReport {
  timedOut: string[];
  stoppedAfterExit: string[];
  failedOnRestart: string[];
  stoppedOrphaned: string[];
  redelivered: string[];
  unreachable: string[];
}

export interface WorkerSupervisorDeps {
  db: Database;
  agents: Pick<AgentStore, "get" | "list">;
  conversations: Pick<ConversationStore, "get" | "participant">;
  runs?: Pick<TaskRunStore, "get" | "ofTask"> | undefined;
  /** Internal Chat wake entrypoint (`Engine.wakeParticipant`). */
  wakeParticipant?:
    | ((input: {
        conversationId: string;
        agentId: string;
        text: string;
        data: Record<string, unknown>;
        messageId?: string | undefined;
      }) => Promise<MessageView | undefined>)
    | undefined;
  /** Lookup a message row by id (used during startup reconciliation to detect restart-failed replies). */
  getMessage?: ((id: string) => MessageView | undefined) | undefined;
  /** Hook called when a newly admitted worker should be enqueued on `TaskRunner`. */
  enqueueWorker?: ((workerId: string, generation: number) => void) | undefined;
  /** Hook called when an active worker run should be aborted on `TaskRunner`. */
  abortWorkerRun?:
    | ((workerId: string, runId: string | null, reason: string) => void)
    | undefined;
  /** Hook notifying listeners (e.g. Wire subscriptions) that worker state changed. */
  onChanged?: ((workerId: string) => void) | undefined;
  /** Optional custom runtime read-only capability verifier; defaults to built-in `eta` runtime only. */
  supportsReadOnlyRuntime?: ((agent: AgentRecord) => boolean) | undefined;
  /**
   * Optional locality verifier ensuring M1 read-only workers only execute on the local primary host
   * where `sessionAttach` tool stripping and `toolMiddleware` are enforced.
   */
  isLocalPrimaryExecutor?:
    | ((agent: AgentRecord, projectId: string | null) => boolean)
    | undefined;
  /** Cumulative spawns per user-initiated root delegation tree. Defaults to 16. */
  rootDelegationBudget?: number | undefined;
  /** Allow task-owned worker admission (disabled by default in M1; chat owners only). */
  allowTaskOwners?: boolean | undefined;
  /** Bounded grace period (ms) before a `stopping` round is force-settled if abort does not exit. */
  stopWatchdogMs?: number | undefined;
  now?: (() => number) | undefined;
  warn?: ((message: string) => void) | undefined;
}

/* ------------------------------------------------------------------ errors */

export class WorkerSupervisorError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "WorkerSupervisorError";
    this.code = code;
  }
}

/* ------------------------------------------------------------------ row types */

interface TaskWorkerRow {
  id: string;
  number: number;
  title: string;
  description: string;
  status: string;
  visibility: string;
  project_id: string | null;
  created_by_agent: string | null;
  assignee_agent: string | null;
  origin_conversation_id: string | null;
  origin_agent_id: string | null;
  origin_message_id: string | null;
  origin_task_id: string | null;
  worker_depth: number;
  worker_mode: string | null;
  worker_role: string | null;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}

interface WorkerRoundRow {
  task_id: string;
  generation: number;
  root_id: string;
  owner_kind: string;
  owner_scope: string;
  origin_lane: string | null;
  executor_id: string;
  model_override: string | null;
  current_run_id: string | null;
  request_id: string | null;
  request_payload_hash: string | null;
  effective_max_depth: number;
  ownership_version: number;
  last_consumed_seq: number;
  phase: string;
  deadline_at: number | null;
  stop_reason: string | null;
  outcome: string | null;
  summary: string | null;
  error_code: string | null;
  result_ref: string | null;
  created_at: number;
  updated_at: number;
  settled_at: number | null;
}

interface WorkerDeliveryRow {
  id: string;
  task_id: string;
  generation: number;
  kind: string;
  dedupe_key: string;
  sequence: number;
  target_owner: string;
  payload_ref: string | null;
  state: string;
  receipt_id: string | null;
  created_at: number;
  updated_at: number;
}

interface WorkerWorkspaceRow {
  task_id: string;
  base_revision: string | null;
  result_revision: string | null;
  delivery_state: string;
  cleanup_state: string;
  lease_generation: number;
  retain_until: number | null;
  updated_at: number;
}

interface AgentGuardrails {
  allowSpawnWorkers: boolean;
  maxConcurrentWorkers: number;
  maxWorkerDepth: number;
}

/* ------------------------------------------------------------------ helpers */

function clampInt(
  value: number | null | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === null || value === undefined || !Number.isFinite(value))
    return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function roundOf(row: WorkerRoundRow): WorkerRoundRecord {
  return {
    taskId: row.task_id,
    generation: row.generation,
    rootId: row.root_id,
    ownerKind: row.owner_kind as WorkerOwnerKind,
    originLane: row.origin_lane,
    executorId: row.executor_id,
    modelOverride: row.model_override,
    currentRunId: row.current_run_id,
    requestId: row.request_id,
    ownershipVersion: row.ownership_version,
    lastConsumedSeq: row.last_consumed_seq,
    phase: row.phase as WorkerPhase,
    deadlineAt: row.deadline_at,
    stopReason: row.stop_reason,
    outcome: row.outcome as WorkerOutcome | null,
    summary: row.summary,
    errorCode: row.error_code,
    resultRef: row.result_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    settledAt: row.settled_at,
  };
}

function deliveryOf(row: WorkerDeliveryRow): WorkerDeliveryRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    generation: row.generation,
    kind: row.kind,
    dedupeKey: row.dedupe_key,
    sequence: row.sequence,
    targetOwner: row.target_owner,
    payloadRef: row.payload_ref,
    state: row.state as WorkerDeliveryState,
    receiptId: row.receipt_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function workspaceOf(row: WorkerWorkspaceRow): WorkerWorkspaceRecord {
  return {
    taskId: row.task_id,
    baseRevision: row.base_revision,
    resultRevision: row.result_revision,
    deliveryState: row.delivery_state,
    cleanupState: row.cleanup_state,
    leaseGeneration: row.lease_generation,
    retainUntil: row.retain_until,
    updatedAt: row.updated_at,
  };
}

function projectedTaskStatusFor(outcome: WorkerOutcome): BoardTaskStatus {
  switch (outcome) {
    case "done":
      return "done";
    case "stopped":
      return "cancelled";
    case "failed":
    case "timed_out":
    case "blocked":
      return "blocked";
    case "promoted":
      return "in_progress";
  }
}

function ownerScopeKey(caller: TrustedWorkerCaller): string {
  return caller.kind === "conversation"
    ? `conv:${caller.conversationId}:${caller.agentId}`
    : `task:${caller.taskId}:${caller.agentId}`;
}

function hashSpawnPayload(input: {
  title: string;
  spec: string;
  mode: WorkerMode;
  role: string | null;
  executorId: string;
  modelOverride: string | null;
  timeoutMs: number;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        input.title,
        input.spec,
        input.mode,
        input.role,
        input.executorId,
        input.modelOverride,
        input.timeoutMs,
      ]),
    )
    .digest("hex");
}

export function workerCallbackMessageId(
  workerId: string,
  generation: number,
  kind: string,
  dedupeKey: string,
): string {
  return `worker-cb:${workerId}:${generation}:${kind}:${dedupeKey}`;
}

function formatCallbackText(input: {
  workerNumber: number;
  workerId: string;
  title: string;
  role: string | null;
  generation: number;
  outcome: WorkerOutcome;
  summary: string | null;
  errorCode: string | null;
  stopReason: string | null;
}): string {
  const roleTag = input.role ? ` (${input.role})` : "";
  const header = `Supervised worker #${input.workerNumber}${roleTag} "${input.title}" [id=${input.workerId}, gen=${input.generation}] finished with outcome: ${input.outcome}.`;
  const details: string[] = [header];
  if (input.errorCode) details.push(`Error code: ${input.errorCode}`);
  if (input.stopReason) details.push(`Stop reason: ${input.stopReason}`);
  if (input.summary && input.summary.trim() !== "") {
    details.push("", input.summary.trim());
  }
  return details.join("\n");
}

/* ------------------------------------------------------------------ service */

const WORKER_DEFAULT_STOP_WATCHDOG_MS = 15_000;

export class WorkerSupervisor {
  readonly #deps: WorkerSupervisorDeps;
  readonly #now: () => number;
  readonly #rootBudget: number;
  readonly #allowTaskOwners: boolean;
  readonly #stopWatchdogMs: number;
  readonly #deadlines = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #stopWatchdogs = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(deps: WorkerSupervisorDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => Date.now());
    this.#rootBudget = deps.rootDelegationBudget ?? WORKER_DEFAULT_ROOT_BUDGET;
    this.#allowTaskOwners = deps.allowTaskOwners === true;
    this.#stopWatchdogMs =
      deps.stopWatchdogMs ?? WORKER_DEFAULT_STOP_WATCHDOG_MS;
  }

  /** Cancel all in-memory deadline and stop-watchdog timers (call on host shutdown). */
  dispose(): void {
    for (const timer of this.#deadlines.values()) clearTimeout(timer);
    this.#deadlines.clear();
    for (const timer of this.#stopWatchdogs.values()) clearTimeout(timer);
    this.#stopWatchdogs.clear();
  }

  /** Inspect the latest supervision round for a worker (used by execution adapters). */
  getLatestRound(workerId: string): WorkerRoundRecord | undefined {
    const row = this.#latestRoundRow(workerId);
    return row === undefined ? undefined : roundOf(row);
  }

  /**
   * Revalidate runtime eligibility immediately before execution begins (in case the executor
   * agent's runtime changed after admission while queued).
   */
  revalidateBeforeExecution(
    workerId: string,
    generation: number,
  ): { ok: true } | { ok: false; code: string; reason: string } {
    const task = this.#getTaskRow(workerId);
    const round = this.#getRoundRow(workerId, generation);
    if (task === undefined || round === undefined) {
      return {
        ok: false,
        code: "missing_round",
        reason: "Worker round no longer exists.",
      };
    }
    const executor = this.#deps.agents.get(round.executor_id);
    if (executor === undefined) {
      return {
        ok: false,
        code: "unknown_executor",
        reason: `Executor agent "${round.executor_id}" is no longer registered.`,
      };
    }
    const canEnforceReadOnly = this.#deps.supportsReadOnlyRuntime
      ? this.#deps.supportsReadOnlyRuntime(executor)
      : !isExternalRuntime(executor.runtime);
    if (!canEnforceReadOnly) {
      return {
        ok: false,
        code: "readonly_unsupported",
        reason: `Runtime "${executor.runtime}" on agent "${executor.name}" cannot guarantee host-enforced read-only execution.`,
      };
    }
    if (round.model_override !== null && isExternalRuntime(executor.runtime)) {
      return {
        ok: false,
        code: "model_override_unsupported",
        reason: `Model override is only supported for built-in Eta runtime agents (got "${executor.runtime}").`,
      };
    }
    if (
      this.#deps.isLocalPrimaryExecutor !== undefined &&
      !this.#deps.isLocalPrimaryExecutor(executor, task.project_id)
    ) {
      return {
        ok: false,
        code: "remote_worker_unsupported",
        reason:
          "Supervised workers in M1 must execute on the local primary host where read-only boundaries are enforced.",
      };
    }
    return { ok: true };
  }

  /* ------------------------------------------------------------------ admission */

  /**
   * Atomically validate caller authority, read-only capability, depth, concurrency quotas,
   * root delegation budget, and request replay idempotency; persist the ephemeral task,
   * initial `worker_round`, and `worker_workspace`, and return immediately.
   */
  spawnWorker(
    caller: TrustedWorkerCaller,
    input: SpawnWorkerInput,
  ): SpawnWorkerResult {
    const title = input.title.trim();
    if (title === "") {
      throw new WorkerSupervisorError(
        "invalid_title",
        "Worker title must not be empty.",
      );
    }
    if (title.length > WORKER_TITLE_MAX_LEN) {
      throw new WorkerSupervisorError(
        "title_too_long",
        `Worker title exceeds ${WORKER_TITLE_MAX_LEN} characters (${title.length}).`,
      );
    }
    const spec = input.spec.trim();
    if (spec === "") {
      throw new WorkerSupervisorError(
        "invalid_spec",
        "Worker spec must not be empty.",
      );
    }

    const mode: WorkerMode = input.mode ?? "read";
    if (mode !== "read") {
      throw new WorkerSupervisorError(
        "unsupported_mode",
        `Worker mode "${mode}" is not supported in M1; only read-only ("read") supervised workers are enabled.`,
      );
    }

    const timeoutSec = input.timeoutSec ?? WORKER_DEFAULT_TIMEOUT_SEC;
    if (
      !Number.isFinite(timeoutSec) ||
      timeoutSec < WORKER_MIN_TIMEOUT_SEC ||
      timeoutSec > WORKER_MAX_TIMEOUT_SEC
    ) {
      throw new WorkerSupervisorError(
        "invalid_timeout",
        `Worker timeoutSec must be between ${WORKER_MIN_TIMEOUT_SEC} and ${WORKER_MAX_TIMEOUT_SEC}.`,
      );
    }

    if (caller.kind === "task" && !this.#allowTaskOwners) {
      throw new WorkerSupervisorError(
        "unsupported_owner_kind",
        "Task-owned supervised workers are not enabled in M1; only conversation-owned workers are supported.",
      );
    }

    const role =
      input.role?.trim() === "" ? null : (input.role?.trim() ?? null);
    const requestId =
      input.requestId?.trim() === "" ? null : (input.requestId?.trim() ?? null);
    const modelOverride =
      input.model?.trim() === "" ? null : (input.model?.trim() ?? null);

    let result: SpawnWorkerResult | undefined;
    let newlyCreated = false;

    const tx = this.#deps.db.transaction(() => {
      const now = this.#now();

      // Resolve mutable agent policies, executor, and runtime eligibility INSIDE the transaction.
      const callerAgent = this.#deps.agents.get(caller.agentId);
      if (callerAgent === undefined) {
        throw new WorkerSupervisorError(
          "unknown_agent",
          `Originating agent "${caller.agentId}" is not registered.`,
        );
      }
      if (callerAgent.systemRole === "captain") {
        throw new WorkerSupervisorError(
          "captain_forbidden",
          "Captain cannot spawn supervised workers.",
        );
      }

      const callerGuardrails = this.#guardrailsOf(callerAgent);
      if (!callerGuardrails.allowSpawnWorkers) {
        throw new WorkerSupervisorError(
          "spawn_disabled",
          `Agent "${callerAgent.name}" is not allowed to spawn supervised workers (allow_spawn_workers is disabled).`,
        );
      }

      const executorAgent = this.#resolveExecutor(
        caller,
        callerAgent,
        input.agent,
      );
      const executorGuardrails = this.#guardrailsOf(executorAgent);

      // §5 Read-only enforcement: reject external / unconstrained runtimes in M1.
      const canEnforceReadOnly = this.#deps.supportsReadOnlyRuntime
        ? this.#deps.supportsReadOnlyRuntime(executorAgent)
        : !isExternalRuntime(executorAgent.runtime);
      if (!canEnforceReadOnly) {
        throw new WorkerSupervisorError(
          "readonly_unsupported",
          `Runtime "${executorAgent.runtime}" on agent "${executorAgent.name}" cannot guarantee host-enforced read-only execution.`,
        );
      }

      // §3.1 Model override is restricted to built-in Eta runtime only.
      if (modelOverride !== null && isExternalRuntime(executorAgent.runtime)) {
        throw new WorkerSupervisorError(
          "model_override_unsupported",
          `Model override is only supported for built-in Eta runtime agents (got "${executorAgent.runtime}").`,
        );
      }

      const ownerScope = ownerScopeKey(caller);
      const timeoutMs = Math.round(timeoutSec * 1000);
      const payloadHash = hashSpawnPayload({
        title,
        spec,
        mode,
        role,
        executorId: executorAgent.id,
        modelOverride,
        timeoutMs,
      });

      // Validate origin context & resolve project, depth, and causal rootId inside the transaction.
      let projectId: string | null = null;
      let originConversationId: string | null = null;
      let originMessageId: string | null = null;
      let originTaskId: string | null = null;
      let originLane: string | null = null;
      let nextDepth = 1;
      let rootId: string;
      let effectiveMaxDepth = callerGuardrails.maxWorkerDepth;

      if (caller.kind === "conversation") {
        const conv = this.#deps.conversations.get(caller.conversationId);
        if (conv === undefined) {
          throw new WorkerSupervisorError(
            "unknown_conversation",
            `Conversation "${caller.conversationId}" does not exist.`,
          );
        }
        if (conv.archived) {
          throw new WorkerSupervisorError(
            "conversation_archived",
            "Cannot spawn a worker in an archived conversation.",
          );
        }
        if (
          this.#deps.conversations.participant(conv.id, caller.agentId) ===
          undefined
        ) {
          throw new WorkerSupervisorError(
            "not_participant",
            `Agent "${caller.agentId}" is not a participant in conversation "${conv.id}".`,
          );
        }
        if (
          executorAgent.id !== caller.agentId &&
          conv.kind === "group" &&
          this.#deps.conversations.participant(conv.id, executorAgent.id) ===
            undefined
        ) {
          throw new WorkerSupervisorError(
            "cross_agent_forbidden",
            `Target agent "${executorAgent.name}" is not a member of this group conversation.`,
          );
        }
        projectId = conv.projectId;
        originConversationId = conv.id;
        originMessageId = caller.originMessageId ?? null;
        rootId = this.#resolveCausalConversationRoot(
          conv.id,
          originMessageId,
          caller.agentId,
        );
      } else {
        const parentTask = this.#getTaskRow(caller.taskId);
        if (parentTask === undefined) {
          throw new WorkerSupervisorError(
            "unknown_task",
            `Origin task "${caller.taskId}" does not exist.`,
          );
        }
        const parentExecutor =
          parentTask.assignee_agent ?? parentTask.created_by_agent;
        if (parentExecutor !== caller.agentId) {
          throw new WorkerSupervisorError(
            "unauthorized_caller",
            `Only the executor of task #${parentTask.number} may spawn workers from it.`,
          );
        }
        if (
          parentTask.status === "done" ||
          parentTask.status === "cancelled" ||
          parentTask.archived_at !== null
        ) {
          throw new WorkerSupervisorError(
            "parent_closing",
            `Origin task #${parentTask.number} is ${parentTask.archived_at !== null ? "archived" : parentTask.status} and cannot spawn workers.`,
          );
        }
        // Enforce originating group membership for cross-agent delegation from task origins.
        if (
          executorAgent.id !== caller.agentId &&
          parentTask.origin_conversation_id !== null
        ) {
          const originConv = this.#deps.conversations.get(
            parentTask.origin_conversation_id,
          );
          if (
            originConv !== undefined &&
            originConv.kind === "group" &&
            this.#deps.conversations.participant(
              originConv.id,
              executorAgent.id,
            ) === undefined
          ) {
            throw new WorkerSupervisorError(
              "cross_agent_forbidden",
              `Target agent "${executorAgent.name}" is not a member of the originating group conversation.`,
            );
          }
        }
        if (parentTask.visibility === "ephemeral") {
          const parentRound = this.#latestRoundRow(parentTask.id);
          if (
            parentRound !== undefined &&
            (parentRound.phase === "stopping" ||
              TERMINAL_PHASE_SET.has(parentRound.phase))
          ) {
            throw new WorkerSupervisorError(
              "parent_closing",
              `Origin worker #${parentTask.number} is ${parentRound.phase} and cannot spawn child workers.`,
            );
          }
          rootId = parentRound?.root_id ?? `task:${parentTask.id}`;
          // Descendants inherit and can only tighten the persisted ancestor ceiling (A->B->C).
          if (parentRound !== undefined) {
            effectiveMaxDepth = Math.min(
              effectiveMaxDepth,
              parentRound.effective_max_depth,
            );
          }
        } else {
          const latestUserInput = this.#latestUserTaskActivityId(parentTask.id);
          rootId =
            latestUserInput !== null
              ? `task:${parentTask.id}:${latestUserInput}`
              : `task:${parentTask.id}`;
        }
        projectId = parentTask.project_id;
        originTaskId = parentTask.id;
        originConversationId = parentTask.origin_conversation_id;
        originLane = caller.originLane ?? caller.agentId;
        nextDepth = (parentTask.worker_depth ?? 0) + 1;
      }

      // P0: M1 read-only enforcement requires local primary host execution (remote daemon paths
      // invoke tools without local sessionAttach/toolMiddleware enforcement).
      if (
        this.#deps.isLocalPrimaryExecutor !== undefined &&
        !this.#deps.isLocalPrimaryExecutor(executorAgent, projectId)
      ) {
        throw new WorkerSupervisorError(
          "remote_worker_unsupported",
          `Executor "${executorAgent.name}" resolves to a remote machine; M1 read-only supervised workers are restricted to the local primary host.`,
        );
      }

      // Check owner-scoped request replay idempotency BEFORE quota checks.
      if (requestId !== null) {
        const replayed = this.#findReplayedSpawn(ownerScope, requestId);
        if (replayed !== undefined) {
          if (
            replayed.round.request_payload_hash !== null &&
            replayed.round.request_payload_hash !== payloadHash
          ) {
            throw new WorkerSupervisorError(
              "conflicting_replay",
              `Request ID "${requestId}" was already used with a different worker specification.`,
            );
          }
          const active = this.#countActiveForOwner(caller);
          result = {
            workerId: replayed.task.id,
            number: replayed.task.number,
            generation: replayed.round.generation,
            mode: (replayed.task.worker_mode as WorkerMode | null) ?? "read",
            role: replayed.task.worker_role,
            executorId: replayed.round.executor_id,
            phase: replayed.round.phase as WorkerPhase,
            deadlineAt: replayed.round.deadline_at ?? now + timeoutSec * 1000,
            quota: { active, limit: callerGuardrails.maxConcurrentWorkers },
            replayed: true,
          };
          return;
        }
      }

      // Depth check (§3.1 step 3).
      if (nextDepth > effectiveMaxDepth) {
        throw new WorkerSupervisorError(
          "depth_limit_exceeded",
          `Worker nesting depth ${nextDepth} exceeds allowed max_worker_depth (${effectiveMaxDepth}).`,
        );
      }

      // Atomic concurrency quota checks (§3.1 step 2).
      const ownerActive = this.#countActiveForOwner(caller);
      if (ownerActive >= callerGuardrails.maxConcurrentWorkers) {
        throw new WorkerSupervisorError(
          "quota_exceeded",
          `Concurrent worker limit reached for this origin (${ownerActive}/${callerGuardrails.maxConcurrentWorkers}).`,
        );
      }

      const originAgentActive = this.#countActiveForOriginAgent(caller.agentId);
      if (originAgentActive >= callerGuardrails.maxConcurrentWorkers) {
        throw new WorkerSupervisorError(
          "agent_quota_exceeded",
          `Concurrent worker limit reached for agent "${callerAgent.name}" (${originAgentActive}/${callerGuardrails.maxConcurrentWorkers}).`,
        );
      }

      // Always enforce executor occupancy (including self-spawn!).
      const executorActive = this.#countActiveForExecutor(executorAgent.id);
      if (executorActive >= executorGuardrails.maxConcurrentWorkers) {
        throw new WorkerSupervisorError(
          "executor_quota_exceeded",
          `Concurrent worker limit reached for executor "${executorAgent.name}" (${executorActive}/${executorGuardrails.maxConcurrentWorkers}).`,
        );
      }

      // Root cumulative delegation budget check (§3.1 step 3).
      const rootSpent = this.#countRootRounds(rootId);
      if (rootSpent >= this.#rootBudget) {
        throw new WorkerSupervisorError(
          "root_budget_exceeded",
          `Root delegation budget exhausted (${rootSpent}/${this.#rootBudget}); wait for a new user instruction.`,
        );
      }

      // Insert ephemeral task + round + workspace atomically (number is assigned by task table).
      const workerId = crypto.randomUUID();
      const deadlineAt = now + timeoutMs;

      const inserted = this.#deps.db
        .query<{ number: number }, (string | number | null)[]>(
          `INSERT INTO task (
             id, title, description, status, visibility,
             created_by_agent, assignee_agent,
             conversation_id, origin_conversation_id, project_id,
             workspace_mode, workspace_adapter, parent_id,
             origin_agent_id, origin_message_id, origin_task_id,
             worker_depth, worker_mode, worker_role,
             created_at, updated_at
           ) VALUES (
             ?, ?, ?, 'todo', 'ephemeral',
             ?, ?,
             NULL, ?, ?,
             'local', 'local', NULL,
             ?, ?, ?,
             ?, 'read', ?,
             ?, ?
           ) RETURNING number`,
        )
        .get(
          workerId,
          title,
          spec,
          caller.agentId,
          executorAgent.id === caller.agentId ? null : executorAgent.id,
          originConversationId,
          projectId,
          caller.agentId,
          originMessageId,
          originTaskId,
          nextDepth,
          role,
          now,
          now,
        );
      const nextNum = inserted?.number ?? 0;

      const ownerKind: WorkerOwnerKind =
        caller.kind === "conversation" ? "chat" : "task";

      this.#deps.db
        .query(
          `INSERT INTO worker_round (
             task_id, generation, root_id, owner_kind, owner_scope, origin_lane,
             executor_id, model_override, current_run_id, request_id,
             request_payload_hash, effective_max_depth,
             ownership_version, last_consumed_seq, phase,
             deadline_at, stop_reason, outcome, summary, error_code, result_ref,
             created_at, updated_at, settled_at
           ) VALUES (
             ?, 1, ?, ?, ?, ?,
             ?, ?, NULL, ?,
             ?, ?,
             1, 0, 'queued',
             ?, NULL, NULL, NULL, NULL, NULL,
             ?, ?, NULL
           )`,
        )
        .run(
          workerId,
          rootId,
          ownerKind,
          ownerScope,
          originLane,
          executorAgent.id,
          modelOverride,
          requestId,
          payloadHash,
          effectiveMaxDepth,
          deadlineAt,
          now,
          now,
        );

      this.#deps.db
        .query(
          `INSERT INTO worker_workspace (
             task_id, base_revision, result_revision,
             delivery_state, cleanup_state, lease_generation, retain_until, updated_at
           ) VALUES (?, NULL, NULL, 'not_applicable', 'absent', 1, NULL, ?)`,
        )
        .run(workerId, now);

      // Persist activity entry.
      this.#deps.db
        .query(
          `INSERT INTO task_activity (id, task_id, run_id, kind, actor, actor_agent, body, data, created_at)
           VALUES (?, ?, NULL, 'created', 'agent', ?, NULL, ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          workerId,
          caller.agentId,
          JSON.stringify({
            worker: true,
            mode: "read",
            role,
            depth: nextDepth,
            ownerScope: ownerScopeKey(caller),
            ...(requestId === null ? {} : { requestId }),
          }),
          now,
        );

      newlyCreated = true;
      result = {
        workerId,
        number: nextNum,
        generation: 1,
        mode: "read",
        role,
        executorId: executorAgent.id,
        phase: "queued",
        deadlineAt,
        quota: {
          active: ownerActive + 1,
          limit: callerGuardrails.maxConcurrentWorkers,
        },
        replayed: false,
      };
    });

    tx.immediate();

    const committed = result!;
    if (newlyCreated) {
      this.#scheduleDeadline(
        committed.workerId,
        committed.generation,
        committed.deadlineAt,
      );
      this.#deps.enqueueWorker?.(committed.workerId, committed.generation);
      this.#deps.onChanged?.(committed.workerId);
    }
    return committed;
  }

  /* ------------------------------------------------------------------ reads */

  readWorker(
    caller: WorkerCaller,
    input: { workerId: string; recentEventsLimit?: number | undefined },
  ): WorkerDetail {
    const task = this.#resolveWorkerTask(input.workerId);
    this.#assertCanAccess(caller, task);
    const roundRow = this.#latestRoundRow(task.id);
    if (roundRow === undefined) {
      throw new WorkerSupervisorError(
        "missing_round",
        `Worker "${task.id}" has no supervision round record.`,
      );
    }
    const eventLimit = clampInt(
      input.recentEventsLimit,
      WORKER_RECENT_EVENTS_DEFAULT,
      1,
      WORKER_RECENT_EVENTS_MAX,
    );
    const events = this.#deps.db
      .query<
        { id: string; kind: string; body: string | null; created_at: number },
        [string, number]
      >(
        `SELECT id, kind, body, created_at FROM task_activity
          WHERE task_id = ?
          ORDER BY created_at DESC, rowid DESC
          LIMIT ?`,
      )
      .all(task.id, eventLimit)
      .reverse()
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        body: row.body,
        createdAt: row.created_at,
      }));

    const deliveries = this.#deps.db
      .query<WorkerDeliveryRow, [string]>(
        `SELECT * FROM worker_delivery
          WHERE task_id = ?
          ORDER BY generation ASC, sequence ASC, created_at ASC`,
      )
      .all(task.id)
      .map(deliveryOf);

    const wsRow = this.#deps.db
      .query<WorkerWorkspaceRow, [string]>(
        "SELECT * FROM worker_workspace WHERE task_id = ?",
      )
      .get(task.id);

    return {
      workerId: task.id,
      number: task.number,
      title: task.title,
      mode: (task.worker_mode as WorkerMode | null) ?? "read",
      role: task.worker_role,
      depth: task.worker_depth ?? 1,
      executorId: roundRow.executor_id,
      originAgentId: task.origin_agent_id ?? task.created_by_agent ?? "",
      originConversationId: task.origin_conversation_id,
      originMessageId: task.origin_message_id,
      originTaskId: task.origin_task_id,
      createdAt: task.created_at,
      updatedAt: task.updated_at,
      round: roundOf(roundRow),
      deliveries,
      workspace: wsRow === null ? null : workspaceOf(wsRow),
      recentEvents: events,
      pendingQuestions: [],
    };
  }

  listWorkers(
    caller: WorkerCaller,
    input: ListWorkersInput = {},
  ): ListWorkersResult {
    const status = input.status ?? "all";
    const limit = clampInt(input.limit, 20, 1, 100);
    const offset = clampInt(
      input.cursor === undefined ? 0 : Number.parseInt(input.cursor, 10),
      0,
      0,
      100_000,
    );

    const where: string[] = ["t.visibility = 'ephemeral'"];
    const params: (string | number)[] = [];

    if (caller.kind === "conversation") {
      where.push(
        "t.origin_task_id IS NULL",
        "t.origin_conversation_id = ?",
        "t.origin_agent_id = ?",
      );
      params.push(caller.conversationId, caller.agentId);
    } else if (caller.kind === "task") {
      where.push("t.origin_task_id = ?", "t.origin_agent_id = ?");
      params.push(caller.taskId, caller.agentId);
    } else {
      if (input.originConversationId !== undefined) {
        where.push("t.origin_conversation_id = ?");
        params.push(input.originConversationId);
      }
      if (input.originTaskId !== undefined) {
        where.push("t.origin_task_id = ?");
        params.push(input.originTaskId);
      }
      if (input.originAgentId !== undefined) {
        where.push("t.origin_agent_id = ?");
        params.push(input.originAgentId);
      }
    }

    if (status === "active") {
      where.push(`r.phase IN (${ACTIVE_PHASES_SQL})`);
    } else if (status === "completed") {
      where.push(`r.phase NOT IN (${ACTIVE_PHASES_SQL})`);
    }

    const sql = `
      SELECT t.*, r.generation, r.phase, r.outcome, r.summary, r.error_code,
             r.stop_reason, r.deadline_at, r.settled_at, r.executor_id
      FROM task t
      JOIN worker_round r
        ON r.task_id = t.id
       AND r.generation = (
         SELECT MAX(r2.generation) FROM worker_round r2 WHERE r2.task_id = t.id
       )
      WHERE ${where.join(" AND ")}
      ORDER BY t.created_at DESC, t.rowid DESC
      LIMIT ? OFFSET ?
    `;

    type JoinedRow = TaskWorkerRow & {
      generation: number;
      phase: string;
      outcome: string | null;
      summary: string | null;
      error_code: string | null;
      stop_reason: string | null;
      deadline_at: number | null;
      settled_at: number | null;
      executor_id: string;
    };

    const rows = this.#deps.db
      .query<JoinedRow, (string | number)[]>(sql)
      .all(...params, limit + 1, offset);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    const workers: WorkerSummaryItem[] = page.map((row) => ({
      workerId: row.id,
      number: row.number,
      title: row.title,
      mode: (row.worker_mode as WorkerMode | null) ?? "read",
      role: row.worker_role,
      depth: row.worker_depth ?? 1,
      executorId: row.executor_id,
      originAgentId: row.origin_agent_id ?? row.created_by_agent ?? "",
      originConversationId: row.origin_conversation_id,
      originMessageId: row.origin_message_id,
      originTaskId: row.origin_task_id,
      generation: row.generation,
      phase: row.phase as WorkerPhase,
      outcome: row.outcome as WorkerOutcome | null,
      summary: row.summary,
      errorCode: row.error_code,
      stopReason: row.stop_reason,
      deadlineAt: row.deadline_at,
      settledAt: row.settled_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    const quota =
      caller.kind === "user"
        ? {
            active: this.#countAllActive(),
            limit: WORKER_MAX_MAX_CONCURRENT,
          }
        : {
            active: this.#countActiveForOwner(caller),
            limit: this.#guardrailsOf(this.#deps.agents.get(caller.agentId))
              .maxConcurrentWorkers,
          };

    return {
      workers,
      quota,
      nextCursor: hasMore ? String(offset + limit) : null,
    };
  }

  /* ------------------------------------------------------------------ stop */

  /**
   * Idempotently close a worker and its entire descendant tree (§4.4).
   * - Already settled rounds keep their original terminal outcome.
   * - Queued rounds settle directly to `stopped`.
   * - Active rounds move to `stopping` and request run abort.
   * - Read-only `local` workspaces are never deleted (`cleanupWorktree` is safe no-op).
   */
  stopWorker(caller: WorkerCaller, input: StopWorkerInput): StopWorkerResult {
    const rootTask = this.#resolveWorkerTask(input.workerId);
    this.#assertCanAccess(caller, rootTask);

    const reason =
      input.reason?.trim() ||
      (caller.kind === "user" ? "Stopped by user." : "Stopped by supervisor.");

    const toAbort: {
      workerId: string;
      generation: number;
      runId: string | null;
      ownershipVersion: number;
      alreadySettled: boolean;
    }[] = [];
    const affected: StopWorkerItemResult[] = [];
    let rootDeliveryPending = false;
    let rootGeneration = 1;

    const tx = this.#deps.db.transaction(() => {
      const now = this.#now();
      const rootRound = this.#latestRoundRow(rootTask.id);
      if (rootRound === undefined) {
        throw new WorkerSupervisorError(
          "missing_round",
          `Worker "${rootTask.id}" has no supervision round record.`,
        );
      }
      if (
        input.generation !== undefined &&
        input.generation !== rootRound.generation
      ) {
        throw new WorkerSupervisorError(
          "stale_generation",
          `Worker #${rootTask.number} is on generation ${rootRound.generation}, not ${input.generation}.`,
        );
      }
      rootGeneration = rootRound.generation;

      // Collect root + all descendants via BFS on `origin_task_id`.
      const tree = this.#collectDescendantTree(rootTask);

      for (const node of tree) {
        const round = this.#latestRoundRow(node.id);
        if (round === undefined) continue;
        const phase = round.phase as WorkerPhase;
        const ws = this.#deps.db
          .query<WorkerWorkspaceRow, [string]>(
            "SELECT * FROM worker_workspace WHERE task_id = ?",
          )
          .get(node.id);
        const cleanupState = ws?.cleanup_state ?? "absent";

        if (TERMINAL_PHASE_SET.has(phase)) {
          affected.push({
            workerId: node.id,
            number: node.number,
            generation: round.generation,
            status: "already_settled",
            phase,
            cleanupState,
          });
          continue;
        }

        if (phase === "queued") {
          this.#deps.db
            .query(
              `UPDATE worker_round
                  SET phase = 'stopped', outcome = 'stopped',
                      stop_reason = ?, updated_at = ?, settled_at = ?
                WHERE task_id = ? AND generation = ?`,
            )
            .run(reason, now, now, node.id, round.generation);
          this.#projectTaskStatus(node.id, "stopped", now);
          this.#clearDeadline(node.id, round.generation);

          // User-initiated stop of the root worker notifies its owning agent.
          if (node.id === rootTask.id && caller.kind === "user") {
            const created = this.#insertDeliveryIfAbsent({
              task: node,
              generation: round.generation,
              kind: "result",
              dedupeKey: "settlement",
              payloadRef: JSON.stringify({
                outcome: "stopped",
                stopReason: reason,
              }),
              now,
            });
            if (created) rootDeliveryPending = true;
          }

          affected.push({
            workerId: node.id,
            number: node.number,
            generation: round.generation,
            status: "stopped",
            phase: "stopped",
            cleanupState,
          });
          // Cancel any underlying queued task_run so offline/saturated machines never retain it.
          toAbort.push({
            workerId: node.id,
            generation: round.generation,
            runId: round.current_run_id,
            ownershipVersion: round.ownership_version,
            alreadySettled: true,
          });
          continue;
        }

        // Active run (`starting`, `running`, `waiting_*`, `redirecting`, or already `stopping`).
        this.#deps.db
          .query(
            `UPDATE worker_round
                SET phase = 'stopping', stop_reason = COALESCE(stop_reason, ?), updated_at = ?
              WHERE task_id = ? AND generation = ?`,
          )
          .run(reason, now, node.id, round.generation);
        this.#clearDeadline(node.id, round.generation);
        toAbort.push({
          workerId: node.id,
          generation: round.generation,
          runId: round.current_run_id,
          ownershipVersion: round.ownership_version,
          alreadySettled: false,
        });
        affected.push({
          workerId: node.id,
          number: node.number,
          generation: round.generation,
          status: "stopping",
          phase: "stopping",
          cleanupState,
        });
      }
    });

    tx.immediate();

    for (const item of toAbort) {
      if (!item.alreadySettled) {
        this.#scheduleStopWatchdog(
          item.workerId,
          item.generation,
          item.runId,
          item.ownershipVersion,
          "stopped",
          reason,
        );
      }
      this.#deps.abortWorkerRun?.(item.workerId, item.runId, reason);
    }
    if (rootDeliveryPending) {
      void this.deliverPending(rootTask.id, rootGeneration);
    }
    for (const item of affected) {
      this.#deps.onChanged?.(item.workerId);
    }

    const rootResult = affected.find((a) => a.workerId === rootTask.id);
    return {
      workerId: rootTask.id,
      status: rootResult?.status ?? "already_settled",
      affected,
    };
  }

  /* ------------------------------------------------------------------ lifecycle */

  /** Transition a `queued` round to `starting` and bind its `current_run_id`. */
  markStarting(
    workerId: string,
    generation: number,
    runId: string,
  ): { accepted: boolean; reason?: string | undefined } {
    let accepted = false;
    let reason: string | undefined;
    const tx = this.#deps.db.transaction(() => {
      const round = this.#getRoundRow(workerId, generation);
      if (round === undefined) {
        reason = "missing_round";
        return;
      }
      if (round.phase !== "queued") {
        reason = `invalid_phase:${round.phase}`;
        return;
      }
      const now = this.#now();
      this.#deps.db
        .query(
          `UPDATE worker_round
              SET phase = 'starting', current_run_id = ?, updated_at = ?
            WHERE task_id = ? AND generation = ? AND phase = 'queued'`,
        )
        .run(runId, now, workerId, generation);
      this.#projectTaskStatusRaw(workerId, "in_progress", now);
      accepted = true;
    });
    tx.immediate();
    if (accepted) this.#deps.onChanged?.(workerId);
    return { accepted, reason };
  }

  /** Transition a `starting` round to `running` for its bound `runId`. */
  markRunning(
    workerId: string,
    generation: number,
    runId: string,
  ): { accepted: boolean; reason?: string | undefined } {
    let accepted = false;
    let reason: string | undefined;
    const tx = this.#deps.db.transaction(() => {
      const round = this.#getRoundRow(workerId, generation);
      if (round === undefined) {
        reason = "missing_round";
        return;
      }
      if (round.phase !== "starting" || round.current_run_id !== runId) {
        reason = "stale_or_invalid_phase";
        return;
      }
      this.#deps.db
        .query(
          `UPDATE worker_round
              SET phase = 'running', updated_at = ?
            WHERE task_id = ? AND generation = ? AND current_run_id = ? AND phase = 'starting'`,
        )
        .run(this.#now(), workerId, generation, runId);
      accepted = true;
    });
    tx.immediate();
    if (accepted) this.#deps.onChanged?.(workerId);
    return { accepted, reason };
  }

  /**
   * Atomically settle a round and persist its unique `worker_delivery` intent (§4.1, §4.2).
   * - Rejects stale generations, mismatched `runId`, mismatched `ownershipVersion`, and
   *   already-settled rounds.
   * - If the round is `stopping`, a late `done`/`blocked` report is coerced/rejected so
   *   the round settles as `stopped` (§4.4).
   * - Triggers asynchronous idempotent delivery to the originating owner after commit.
   */
  settleRound(input: SettleRoundInput): SettleRoundResult {
    let res: SettleRoundResult = { accepted: false, reason: "unknown" };
    let shouldDeliver = false;

    const tx = this.#deps.db.transaction(() => {
      const now = this.#now();
      const task = this.#getTaskRow(input.workerId);
      if (task === undefined || task.visibility !== "ephemeral") {
        res = { accepted: false, reason: "not_worker" };
        return;
      }
      const round = this.#getRoundRow(input.workerId, input.generation);
      if (round === undefined) {
        res = { accepted: false, reason: "missing_round" };
        return;
      }
      if (TERMINAL_PHASE_SET.has(round.phase)) {
        res = {
          accepted: false,
          reason: "already_settled",
          phase: round.phase as WorkerPhase,
        };
        return;
      }
      if (
        input.ownershipVersion !== undefined &&
        input.ownershipVersion !== round.ownership_version
      ) {
        res = { accepted: false, reason: "stale_ownership_version" };
        return;
      }
      if (!input.forceWatchdog) {
        if (round.current_run_id !== null) {
          if (input.runId === undefined || input.runId === null) {
            res = { accepted: false, reason: "missing_run_id" };
            return;
          }
          if (input.runId !== round.current_run_id) {
            res = { accepted: false, reason: "stale_run_id" };
            return;
          }
        } else if (input.runId !== undefined && input.runId !== null) {
          res = { accepted: false, reason: "unexpected_run_id" };
          return;
        }
      }

      // §4.4: If stop intent was already committed, late candidate reports cannot claim `done`.
      let finalOutcome: Exclude<WorkerOutcome, "promoted"> = input.outcome;
      let finalStopReason = input.stopReason ?? round.stop_reason;
      let finalErrorCode = input.errorCode ?? round.error_code;
      if (round.phase === "stopping") {
        if (round.error_code === "timeout") {
          finalOutcome = "timed_out";
          finalErrorCode = "timeout";
          finalStopReason = round.stop_reason ?? "Worker round timed out.";
        } else if (finalOutcome !== "stopped") {
          finalOutcome = "stopped";
          finalStopReason =
            round.stop_reason ?? "Stopped before report settled.";
        }
      }

      // §4.4: Explicit phase -> outcome transition matrix.
      // `queued` and `starting` rounds have not completed execution and cannot claim `done` or `blocked`.
      if (
        (round.phase === "queued" || round.phase === "starting") &&
        (finalOutcome === "done" || finalOutcome === "blocked")
      ) {
        res = {
          accepted: false,
          reason: `invalid_phase_transition:${round.phase}->${finalOutcome}`,
        };
        return;
      }

      // §4.1: Reject `done` if candidate report did not consume the latest accepted instruction seq.
      if (
        finalOutcome === "done" &&
        input.lastConsumedSeq !== undefined &&
        input.lastConsumedSeq < round.last_consumed_seq
      ) {
        res = { accepted: false, reason: "unconsumed_instructions" };
        return;
      }

      this.#deps.db
        .query(
          `UPDATE worker_round
              SET phase = ?, outcome = ?,
                  summary = ?, error_code = ?, result_ref = ?,
                  stop_reason = ?, updated_at = ?, settled_at = ?
            WHERE task_id = ? AND generation = ?`,
        )
        .run(
          finalOutcome,
          finalOutcome,
          input.summary ?? null,
          finalErrorCode ?? null,
          input.resultRef ?? null,
          finalStopReason ?? null,
          now,
          now,
          input.workerId,
          input.generation,
        );

      this.#projectTaskStatus(input.workerId, finalOutcome, now);
      this.#clearDeadline(input.workerId, input.generation);
      this.#clearStopWatchdog(input.workerId, input.generation);

      // Do not wake a stopping/terminal ancestor when a descendant finishes (§4.4).
      const skipAncestorWake = this.#isParentClosing(task);
      let deliveryCreated = false;
      if (!skipAncestorWake) {
        deliveryCreated = this.#insertDeliveryIfAbsent({
          task,
          generation: input.generation,
          kind: "result",
          dedupeKey: "settlement",
          payloadRef: JSON.stringify({
            outcome: finalOutcome,
            summary: input.summary ?? null,
            errorCode: input.errorCode ?? null,
            stopReason: finalStopReason ?? null,
          }),
          now,
        });
        shouldDeliver = deliveryCreated;
      }

      res = {
        accepted: true,
        phase: finalOutcome,
        deliveryCreated,
      };
    });

    tx.immediate();

    if (res.accepted) {
      this.#deps.onChanged?.(input.workerId);
    }
    if (shouldDeliver) {
      void this.deliverPending(input.workerId, input.generation);
    }
    return res;
  }

  /** Handle a round deadline expiration (§4.4 timeout). */
  handleTimeout(workerId: string, generation: number): SettleRoundResult {
    const round = this.#getRoundRow(workerId, generation);
    if (round === undefined || TERMINAL_PHASE_SET.has(round.phase)) {
      return { accepted: false, reason: "already_settled" };
    }
    // If an execution attempt is bound and active, transition to `stopping` with timeout intent,
    // abort that exact run, and wait for exit (bounded by stop watchdog) before releasing quota.
    if (round.current_run_id !== null) {
      const now = this.#now();
      this.#deps.db
        .query(
          `UPDATE worker_round
              SET phase = 'stopping',
                  error_code = 'timeout',
                  stop_reason = COALESCE(stop_reason, 'Worker round timed out.'),
                  updated_at = ?
            WHERE task_id = ? AND generation = ? AND settled_at IS NULL`,
        )
        .run(now, workerId, generation);
      this.#clearDeadline(workerId, generation);
      this.#scheduleStopWatchdog(
        workerId,
        generation,
        round.current_run_id,
        round.ownership_version,
        "timed_out",
        "Worker round timed out.",
      );
      this.#deps.abortWorkerRun?.(
        workerId,
        round.current_run_id,
        "Worker round timed out.",
      );
      this.#deps.onChanged?.(workerId);
      return { accepted: true, phase: "stopping", deliveryCreated: false };
    }
    const settled = this.settleRound({
      workerId,
      generation,
      ownershipVersion: round.ownership_version,
      outcome: "timed_out",
      errorCode: "timeout",
      summary: "Worker exceeded its configured round timeout.",
    });
    if (settled.accepted) {
      // Cancel any underlying queued task_run immediately.
      this.#deps.abortWorkerRun?.(workerId, null, "Worker round timed out.");
    }
    return settled;
  }

  /* ------------------------------------------------------------------ delivery */

  /**
   * Deliver all pending `worker_delivery` records (optionally scoped to one worker/generation).
   * Idempotent: already-delivered receipts are skipped; unreachable owners are recorded and
   * never forwarded to other conversation members.
   */
  async deliverPending(
    workerId?: string,
    generation?: number,
  ): Promise<{ delivered: string[]; unreachable: string[] }> {
    const rows =
      workerId !== undefined && generation !== undefined
        ? this.#deps.db
            .query<WorkerDeliveryRow, [string, number]>(
              `SELECT * FROM worker_delivery
                WHERE task_id = ? AND generation = ? AND state = 'pending'
                ORDER BY sequence ASC, created_at ASC`,
            )
            .all(workerId, generation)
        : this.#deps.db
            .query<WorkerDeliveryRow, []>(
              `SELECT * FROM worker_delivery
                WHERE state = 'pending'
                ORDER BY created_at ASC, sequence ASC`,
            )
            .all();

    const delivered: string[] = [];
    const unreachable: string[] = [];

    for (const row of rows) {
      const outcome = await this.#deliverRow(row);
      const key = `${row.task_id}:${row.generation}:${row.kind}:${row.dedupe_key}`;
      if (outcome === "delivered") delivered.push(key);
      else if (outcome === "unreachable") unreachable.push(key);
    }

    return { delivered, unreachable };
  }

  async #deliverRow(
    row: WorkerDeliveryRow,
  ): Promise<"delivered" | "unreachable" | "skipped"> {
    const task = this.#getTaskRow(row.task_id);
    const round = this.#getRoundRow(row.task_id, row.generation);
    if (task === undefined || round === undefined) {
      this.#markDeliveryState(row, "undeliverable", null);
      return "unreachable";
    }

    let target: {
      kind: WorkerOwnerKind;
      conversationId?: string | null;
      taskId?: string | null;
      agentId: string;
    };
    try {
      target = JSON.parse(row.target_owner) as typeof target;
    } catch {
      this.#markDeliveryState(row, "undeliverable", null);
      return "unreachable";
    }

    // M1 Chat owner delivery via internal `Engine.wakeParticipant`.
    if (target.kind === "chat") {
      const convId = target.conversationId ?? null;
      if (convId === null) {
        this.#markDeliveryState(row, "undeliverable", null);
        return "unreachable";
      }
      const conv = this.#deps.conversations.get(convId);
      const agent = this.#deps.agents.get(target.agentId);
      const member =
        conv === undefined
          ? undefined
          : this.#deps.conversations.participant(conv.id, target.agentId);
      if (
        conv === undefined ||
        conv.archived ||
        agent === undefined ||
        member === undefined
      ) {
        this.#markDeliveryState(row, "undeliverable", null);
        return "unreachable";
      }
      if (this.#deps.wakeParticipant === undefined) {
        return "skipped";
      }

      const messageId = workerCallbackMessageId(
        row.task_id,
        row.generation,
        row.kind,
        row.dedupe_key,
      );
      const text = formatCallbackText({
        workerNumber: task.number,
        workerId: task.id,
        title: task.title,
        role: task.worker_role,
        generation: round.generation,
        outcome: (round.outcome as WorkerOutcome | null) ?? "failed",
        summary: round.summary,
        errorCode: round.error_code,
        stopReason: round.stop_reason,
      });

      const reply = await this.#deps.wakeParticipant({
        conversationId: conv.id,
        agentId: target.agentId,
        text,
        messageId,
        data: {
          event: "worker_callback",
          workerCallback: {
            workerId: task.id,
            number: task.number,
            generation: round.generation,
            outcome: round.outcome,
            role: task.worker_role,
            originMessageId: task.origin_message_id,
            deliveryKey: `${row.task_id}:${row.generation}:${row.kind}:${row.dedupe_key}`,
          },
        },
      });

      if (reply === undefined) {
        this.#markDeliveryState(row, "undeliverable", null);
        return "unreachable";
      }
      this.#markDeliveryState(row, "delivered", reply.id);
      return "delivered";
    }

    // Task owner delivery: verify parent task is still open; M2 wires Runner wake injection.
    const parentTask = target.taskId
      ? this.#getTaskRow(target.taskId)
      : undefined;
    if (
      parentTask === undefined ||
      parentTask.status === "done" ||
      parentTask.status === "cancelled"
    ) {
      this.#markDeliveryState(row, "undeliverable", null);
      return "unreachable";
    }
    return "skipped";
  }

  /* ------------------------------------------------------------------ startup reconciliation */

  /**
   * Reconcile persisted supervision state on host startup BEFORE scheduling new runs (§4.5).
   * Safe to invoke multiple times (idempotent): never double-queues or double-delivers.
   */
  async reconcileOnStartup(): Promise<ReconcileReport> {
    const report: ReconcileReport = {
      timedOut: [],
      stoppedAfterExit: [],
      failedOnRestart: [],
      stoppedOrphaned: [],
      redelivered: [],
      unreachable: [],
    };

    const toRequeueTimers: {
      workerId: string;
      generation: number;
      deadlineAt: number;
    }[] = [];
    const toEnqueueWorkers: { workerId: string; generation: number }[] = [];

    const tx = this.#deps.db.transaction(() => {
      const now = this.#now();

      // Fetch all non-terminal rounds.
      const openRounds = this.#deps.db
        .query<WorkerRoundRow, []>(
          `SELECT * FROM worker_round WHERE phase IN (${ACTIVE_PHASES_SQL})`,
        )
        .all();

      for (const round of openRounds) {
        const task = this.#getTaskRow(round.task_id);
        if (task === undefined) continue;

        // 1. `stopping` rounds: preserve committed termination intent (`timed_out` vs `stopped`)
        //    and atomically ensure a deduplicated settlement delivery is created.
        if (round.phase === "stopping") {
          const isTimeout = round.error_code === "timeout";
          const finalPhase = isTimeout ? "timed_out" : "stopped";
          const finalStopReason =
            round.stop_reason ??
            (isTimeout
              ? "Worker round timed out."
              : "Stopped across host restart.");
          const finalSummary = isTimeout
            ? (round.summary ??
              "Worker exceeded its round timeout before host restart.")
            : round.summary;
          this.#deps.db
            .query(
              `UPDATE worker_round
                  SET phase = ?, outcome = ?,
                      error_code = ?,
                      summary = ?,
                      stop_reason = ?,
                      updated_at = ?, settled_at = ?
                WHERE task_id = ? AND generation = ?`,
            )
            .run(
              finalPhase,
              finalPhase,
              isTimeout ? "timeout" : round.error_code,
              finalSummary,
              finalStopReason,
              now,
              now,
              round.task_id,
              round.generation,
            );
          this.#projectTaskStatus(round.task_id, finalPhase, now);
          if (!this.#isParentClosing(task)) {
            this.#insertDeliveryIfAbsent({
              task,
              generation: round.generation,
              kind: "result",
              dedupeKey: "settlement",
              payloadRef: JSON.stringify({
                outcome: finalPhase,
                errorCode: isTimeout ? "timeout" : null,
                stopReason: finalStopReason,
              }),
              now,
            });
          }
          if (isTimeout) report.timedOut.push(round.task_id);
          else report.stoppedAfterExit.push(round.task_id);
          continue;
        }

        // 2. Expired deadlines take precedence; never extend deadlines across restarts.
        if (round.deadline_at !== null && round.deadline_at <= now) {
          this.#deps.db
            .query(
              `UPDATE worker_round
                  SET phase = 'timed_out', outcome = 'timed_out',
                      error_code = 'timeout',
                      summary = COALESCE(summary, 'Worker exceeded its round timeout before host restart.'),
                      updated_at = ?, settled_at = ?
                WHERE task_id = ? AND generation = ?`,
            )
            .run(now, now, round.task_id, round.generation);
          this.#projectTaskStatus(round.task_id, "timed_out", now);
          if (!this.#isParentClosing(task)) {
            this.#insertDeliveryIfAbsent({
              task,
              generation: round.generation,
              kind: "result",
              dedupeKey: "settlement",
              payloadRef: JSON.stringify({
                outcome: "timed_out",
                errorCode: "timeout",
              }),
              now,
            });
          }
          report.timedOut.push(round.task_id);
          continue;
        }

        // 3. In-flight attempts interrupted by restart settle as `failed (restart)` (no blind replay).
        if (
          round.phase === "starting" ||
          round.phase === "running" ||
          round.phase === "redirecting"
        ) {
          this.#deps.db
            .query(
              `UPDATE worker_round
                  SET phase = 'failed', outcome = 'failed',
                      error_code = 'restart',
                      summary = 'Host restarted before this worker attempt finished.',
                      updated_at = ?, settled_at = ?
                WHERE task_id = ? AND generation = ?`,
            )
            .run(now, now, round.task_id, round.generation);
          this.#projectTaskStatus(round.task_id, "failed", now);
          if (!this.#isParentClosing(task)) {
            this.#insertDeliveryIfAbsent({
              task,
              generation: round.generation,
              kind: "result",
              dedupeKey: "settlement",
              payloadRef: JSON.stringify({
                outcome: "failed",
                errorCode: "restart",
              }),
              now,
            });
          }
          report.failedOnRestart.push(round.task_id);
          continue;
        }

        // 4. Unexpired `queued` or `waiting_*` rounds: verify owner is still alive; otherwise cascade-stop.
        if (
          round.phase === "queued" ||
          round.phase === "waiting_answer" ||
          round.phase === "waiting_children" ||
          round.phase === "waiting_external"
        ) {
          if (!this.#isOwnerAlive(task)) {
            this.#deps.db
              .query(
                `UPDATE worker_round
                    SET phase = 'stopped', outcome = 'stopped',
                        stop_reason = 'Origin owner is no longer reachable.',
                        updated_at = ?, settled_at = ?
                  WHERE task_id = ? AND generation = ?`,
              )
              .run(now, now, round.task_id, round.generation);
            this.#projectTaskStatus(round.task_id, "stopped", now);
            report.stoppedOrphaned.push(round.task_id);
            continue;
          }
          if (round.deadline_at !== null) {
            toRequeueTimers.push({
              workerId: round.task_id,
              generation: round.generation,
              deadlineAt: round.deadline_at,
            });
          }
          if (round.phase === "queued") {
            toEnqueueWorkers.push({
              workerId: round.task_id,
              generation: round.generation,
            });
          }
        }
      }

      // 5. Reset `delivered` rows whose chat reply failed with `code: 'restart'` back to `pending`
      //    so they resume against the SAME deterministic trigger message id (no duplicate callback).
      if (this.#deps.getMessage !== undefined) {
        const deliveredRows = this.#deps.db
          .query<WorkerDeliveryRow, []>(
            "SELECT * FROM worker_delivery WHERE state = 'delivered' AND receipt_id IS NOT NULL",
          )
          .all();
        for (const row of deliveredRows) {
          const msg = this.#deps.getMessage(row.receipt_id!);
          if (
            msg !== undefined &&
            msg.status === "failed" &&
            msg.data.code === "restart"
          ) {
            this.#deps.db
              .query(
                `UPDATE worker_delivery
                    SET state = 'pending', updated_at = ?
                  WHERE id = ?`,
              )
              .run(now, row.id);
          }
        }
      }
    });

    tx.immediate();

    // Re-arm deadline timers for surviving non-terminal rounds and re-enqueue surviving queued rounds.
    for (const item of toRequeueTimers) {
      this.#scheduleDeadline(item.workerId, item.generation, item.deadlineAt);
    }
    for (const item of toEnqueueWorkers) {
      this.#deps.enqueueWorker?.(item.workerId, item.generation);
    }

    // Re-deliver all pending deliveries (idempotently).
    const deliveryResult = await this.deliverPending();
    report.redelivered.push(...deliveryResult.delivered);
    report.unreachable.push(...deliveryResult.unreachable);

    return report;
  }

  /* ------------------------------------------------------------------ internals */

  #resolveExecutor(
    _caller: TrustedWorkerCaller,
    callerAgent: AgentRecord,
    requested: string | undefined,
  ): AgentRecord {
    const trimmed = requested?.trim();
    if (!trimmed) return callerAgent;
    const byId = this.#deps.agents.get(trimmed);
    const matched =
      byId ??
      this.#deps.agents
        .list()
        .find((a) => a.name.toLowerCase() === trimmed.toLowerCase());
    if (matched === undefined) {
      throw new WorkerSupervisorError(
        "unknown_executor",
        `Target executor agent "${trimmed}" was not found.`,
      );
    }
    if (matched.systemRole === "captain") {
      throw new WorkerSupervisorError(
        "captain_forbidden",
        "Captain cannot be assigned as a supervised worker executor.",
      );
    }
    return matched;
  }

  #guardrailsOf(agent: AgentRecord | undefined): AgentGuardrails {
    if (agent === undefined) {
      return {
        allowSpawnWorkers: false,
        maxConcurrentWorkers: WORKER_DEFAULT_MAX_CONCURRENT,
        maxWorkerDepth: WORKER_DEFAULT_MAX_DEPTH,
      };
    }
    // Read persisted columns directly when present, falling back to §2.2 defaults.
    const row = this.#deps.db
      .query<
        {
          allow_spawn_workers?: number | null;
          max_concurrent_workers?: number | null;
          max_worker_depth?: number | null;
        },
        [string]
      >(
        `SELECT allow_spawn_workers, max_concurrent_workers, max_worker_depth
           FROM agent WHERE id = ?`,
      )
      .get(agent.id);
    return {
      allowSpawnWorkers: (row?.allow_spawn_workers ?? 1) !== 0,
      maxConcurrentWorkers: clampInt(
        row?.max_concurrent_workers,
        WORKER_DEFAULT_MAX_CONCURRENT,
        WORKER_MIN_MAX_CONCURRENT,
        WORKER_MAX_MAX_CONCURRENT,
      ),
      maxWorkerDepth: clampInt(
        row?.max_worker_depth,
        WORKER_DEFAULT_MAX_DEPTH,
        WORKER_MIN_MAX_DEPTH,
        WORKER_MAX_MAX_DEPTH,
      ),
    };
  }

  #getTaskRow(taskId: string): TaskWorkerRow | undefined {
    const row = this.#deps.db
      .query<TaskWorkerRow, [string]>("SELECT * FROM task WHERE id = ?")
      .get(taskId);
    return row ?? undefined;
  }

  #resolveWorkerTask(idOrNumber: string): TaskWorkerRow {
    const trimmed = idOrNumber.trim();
    const numMatch = /^#?(\d+)$/.exec(trimmed);
    const row =
      numMatch !== null
        ? this.#deps.db
            .query<TaskWorkerRow, [number]>(
              "SELECT * FROM task WHERE number = ?",
            )
            .get(Number(numMatch[1]))
        : this.#deps.db
            .query<TaskWorkerRow, [string]>("SELECT * FROM task WHERE id = ?")
            .get(trimmed);
    if (row === null || row.visibility !== "ephemeral") {
      throw new WorkerSupervisorError(
        "worker_not_found",
        `No supervised worker found for "${idOrNumber}".`,
      );
    }
    return row;
  }

  #assertCanAccess(caller: WorkerCaller, task: TaskWorkerRow): void {
    if (caller.kind === "user") return;
    const ownerAgent = task.origin_agent_id ?? task.created_by_agent;
    // §2.2: When `origin_task_id` is set, ALWAYS enforce Task-owner routing even if `origin_conversation_id` is also present.
    if (task.origin_task_id !== null) {
      if (
        caller.kind === "task" &&
        caller.taskId === task.origin_task_id &&
        caller.agentId === ownerAgent
      ) {
        return;
      }
      throw new WorkerSupervisorError(
        "unauthorized_worker_access",
        `Access denied for worker #${task.number}: caller is not its direct task owner.`,
      );
    }
    if (
      caller.kind === "conversation" &&
      caller.conversationId === task.origin_conversation_id &&
      caller.agentId === ownerAgent
    ) {
      return;
    }
    throw new WorkerSupervisorError(
      "unauthorized_worker_access",
      `Access denied for worker #${task.number}: caller is not its direct conversation owner.`,
    );
  }

  #getRoundRow(taskId: string, generation: number): WorkerRoundRow | undefined {
    const row = this.#deps.db
      .query<WorkerRoundRow, [string, number]>(
        "SELECT * FROM worker_round WHERE task_id = ? AND generation = ?",
      )
      .get(taskId, generation);
    return row ?? undefined;
  }

  #latestRoundRow(taskId: string): WorkerRoundRow | undefined {
    const row = this.#deps.db
      .query<WorkerRoundRow, [string]>(
        `SELECT * FROM worker_round
          WHERE task_id = ?
          ORDER BY generation DESC
          LIMIT 1`,
      )
      .get(taskId);
    return row ?? undefined;
  }

  #findReplayedSpawn(
    ownerScope: string,
    requestId: string,
  ): { task: TaskWorkerRow; round: WorkerRoundRow } | undefined {
    const round = this.#deps.db
      .query<WorkerRoundRow, [string, string]>(
        `SELECT * FROM worker_round
          WHERE owner_scope = ? AND request_id = ?
          LIMIT 1`,
      )
      .get(ownerScope, requestId);
    if (round === null) return undefined;
    const task = this.#getTaskRow(round.task_id);
    if (task === undefined) return undefined;
    return { task, round };
  }

  /**
   * Resolve the causal user-instruction `root_id` for a conversation spawn.
   * When walking back through `worker_callback` triggers, resolves directly to the
   * originating worker round's persisted `root_id` so autonomous callback chains of any
   * length never reset the cumulative delegation budget.
   */
  #resolveCausalConversationRoot(
    conversationId: string,
    originMessageId: string | null,
    fallbackAgentId: string,
  ): string {
    if (originMessageId === null)
      return `conv:${conversationId}:${fallbackAgentId}`;
    let currentId: string | null = originMessageId;
    const visited = new Set<string>();
    for (let hops = 0; hops < 64 && currentId !== null; hops++) {
      if (visited.has(currentId)) break;
      visited.add(currentId);
      const msg = this.#lookupMessage(currentId);
      if (msg === undefined) return `conv:${conversationId}:${currentId}`;
      if (msg.author === "user") return `conv:${conversationId}:${msg.id}`;
      const cb = msg.data?.workerCallback as
        | {
            workerId?: unknown;
            generation?: unknown;
            originMessageId?: unknown;
          }
        | undefined;
      if (msg.data?.event === "worker_callback") {
        // Direct O(1) lookup of the originating round's persisted causal root_id.
        if (typeof cb?.workerId === "string" && cb.workerId.trim() !== "") {
          const gen =
            typeof cb.generation === "number" && Number.isFinite(cb.generation)
              ? Math.trunc(cb.generation)
              : null;
          const persisted =
            gen !== null
              ? this.#getRoundRow(cb.workerId, gen)
              : this.#latestRoundRow(cb.workerId);
          if (persisted !== undefined && persisted.root_id.trim() !== "") {
            return persisted.root_id;
          }
        }
        if (
          typeof cb?.originMessageId === "string" &&
          cb.originMessageId.trim() !== ""
        ) {
          currentId = cb.originMessageId;
          continue;
        }
      }
      if (
        typeof msg.replyToId === "string" &&
        msg.replyToId !== "" &&
        !visited.has(msg.replyToId)
      ) {
        currentId = msg.replyToId;
        continue;
      }
      if (
        typeof msg.rootMessageId === "string" &&
        msg.rootMessageId !== "" &&
        !visited.has(msg.rootMessageId)
      ) {
        currentId = msg.rootMessageId;
        continue;
      }
      return `conv:${conversationId}:${msg.id}`;
    }
    return `conv:${conversationId}:${originMessageId || fallbackAgentId}`;
  }

  #lookupMessage(id: string): MessageView | undefined {
    const fromDep = this.#deps.getMessage?.(id);
    if (fromDep !== undefined) return fromDep;
    try {
      const row = this.#deps.db
        .query<
          {
            id: string;
            author: string;
            root_message_id: string | null;
            reply_to_id: string | null;
            data: string;
          },
          [string]
        >(
          `SELECT id, author, root_message_id, reply_to_id, data
             FROM message
            WHERE id = ?`,
        )
        .get(id);
      if (row === null) return undefined;
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(row.data) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
      return {
        id: row.id,
        author: row.author,
        rootMessageId: row.root_message_id,
        replyToId: row.reply_to_id,
        data: parsed,
      } as MessageView;
    } catch {
      return undefined;
    }
  }

  #latestUserTaskActivityId(taskId: string): string | null {
    const row = this.#deps.db
      .query<{ id: string }, [string]>(
        `SELECT id FROM task_activity
          WHERE task_id = ? AND actor = 'user'
          ORDER BY created_at DESC, rowid DESC
          LIMIT 1`,
      )
      .get(taskId);
    return row?.id ?? null;
  }

  #countActiveForOwner(caller: TrustedWorkerCaller): number {
    if (caller.kind === "conversation") {
      return (
        this.#deps.db
          .query<{ n: number }, [string, string]>(
            `SELECT COUNT(*) AS n
               FROM task t
               JOIN worker_round r ON r.task_id = t.id
              WHERE t.visibility = 'ephemeral'
                AND t.origin_task_id IS NULL
                AND t.origin_conversation_id = ?
                AND t.origin_agent_id = ?
                AND r.phase IN (${ACTIVE_PHASES_SQL})`,
          )
          .get(caller.conversationId, caller.agentId)?.n ?? 0
      );
    }
    return (
      this.#deps.db
        .query<{ n: number }, [string, string]>(
          `SELECT COUNT(*) AS n
             FROM task t
             JOIN worker_round r ON r.task_id = t.id
            WHERE t.visibility = 'ephemeral'
              AND t.origin_task_id = ?
              AND t.origin_agent_id = ?
              AND r.phase IN (${ACTIVE_PHASES_SQL})`,
        )
        .get(caller.taskId, caller.agentId)?.n ?? 0
    );
  }

  #countActiveForOriginAgent(agentId: string): number {
    return (
      this.#deps.db
        .query<{ n: number }, [string]>(
          `SELECT COUNT(*) AS n
             FROM task t
             JOIN worker_round r ON r.task_id = t.id
            WHERE t.visibility = 'ephemeral'
              AND t.origin_agent_id = ?
              AND r.phase IN (${ACTIVE_PHASES_SQL})`,
        )
        .get(agentId)?.n ?? 0
    );
  }

  #countActiveForExecutor(executorId: string): number {
    return (
      this.#deps.db
        .query<{ n: number }, [string]>(
          `SELECT COUNT(*) AS n
             FROM worker_round
            WHERE executor_id = ?
              AND phase IN (${ACTIVE_PHASES_SQL})`,
        )
        .get(executorId)?.n ?? 0
    );
  }

  #countAllActive(): number {
    return (
      this.#deps.db
        .query<{ n: number }, []>(
          `SELECT COUNT(*) AS n FROM worker_round WHERE phase IN (${ACTIVE_PHASES_SQL})`,
        )
        .get()?.n ?? 0
    );
  }

  #countRootRounds(rootId: string): number {
    return (
      this.#deps.db
        .query<{ n: number }, [string]>(
          "SELECT COUNT(*) AS n FROM worker_round WHERE root_id = ?",
        )
        .get(rootId)?.n ?? 0
    );
  }

  #collectDescendantTree(root: TaskWorkerRow): TaskWorkerRow[] {
    const result: TaskWorkerRow[] = [root];
    const visited = new Set<string>([root.id]);
    const queue: string[] = [root.id];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const children = this.#deps.db
        .query<TaskWorkerRow, [string]>(
          `SELECT * FROM task
            WHERE visibility = 'ephemeral' AND origin_task_id = ?`,
        )
        .all(current);
      for (const child of children) {
        if (visited.has(child.id)) continue;
        visited.add(child.id);
        result.push(child);
        queue.push(child.id);
      }
    }
    return result;
  }

  #isParentClosing(task: TaskWorkerRow): boolean {
    if (task.origin_task_id === null) return false;
    const parentRound = this.#latestRoundRow(task.origin_task_id);
    if (parentRound === undefined) return false;
    return (
      parentRound.phase === "stopping" ||
      TERMINAL_PHASE_SET.has(parentRound.phase)
    );
  }

  #isOwnerAlive(task: TaskWorkerRow): boolean {
    const ownerAgent = task.origin_agent_id ?? task.created_by_agent;
    if (ownerAgent === null || this.#deps.agents.get(ownerAgent) === undefined)
      return false;
    if (task.origin_task_id !== null) {
      const parent = this.#getTaskRow(task.origin_task_id);
      if (parent === undefined) return false;
      if (parent.status === "done" || parent.status === "cancelled")
        return false;
      if (parent.visibility === "ephemeral" && this.#isParentClosing(task))
        return false;
      return true;
    }
    if (task.origin_conversation_id === null) return false;
    const conv = this.#deps.conversations.get(task.origin_conversation_id);
    if (conv === undefined || conv.archived) return false;
    return (
      this.#deps.conversations.participant(conv.id, ownerAgent) !== undefined
    );
  }

  #projectTaskStatus(
    workerId: string,
    outcome: WorkerOutcome,
    now: number,
  ): void {
    this.#projectTaskStatusRaw(workerId, projectedTaskStatusFor(outcome), now);
  }

  #projectTaskStatusRaw(
    workerId: string,
    status: BoardTaskStatus,
    now: number,
  ): void {
    this.#deps.db
      .query(
        `UPDATE task
            SET status = ?, updated_at = ?
          WHERE id = ? AND visibility = 'ephemeral'`,
      )
      .run(status, now, workerId);
  }

  #insertDeliveryIfAbsent(input: {
    task: TaskWorkerRow;
    generation: number;
    kind: string;
    dedupeKey: string;
    payloadRef: string;
    now: number;
  }): boolean {
    const ownerAgent =
      input.task.origin_agent_id ?? input.task.created_by_agent ?? "";
    const targetOwner =
      input.task.origin_task_id !== null
        ? JSON.stringify({
            kind: "task",
            taskId: input.task.origin_task_id,
            agentId: ownerAgent,
          })
        : JSON.stringify({
            kind: "chat",
            conversationId: input.task.origin_conversation_id,
            agentId: ownerAgent,
          });
    const nextSeq =
      this.#deps.db
        .query<{ n: number }, [string, number]>(
          `SELECT COALESCE(MAX(sequence), 0) + 1 AS n
             FROM worker_delivery
            WHERE task_id = ? AND generation = ?`,
        )
        .get(input.task.id, input.generation)?.n ?? 1;
    const changes = this.#deps.db
      .query(
        `INSERT OR IGNORE INTO worker_delivery (
           id, task_id, generation, kind, dedupe_key, sequence,
           target_owner, payload_ref, state, receipt_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        input.task.id,
        input.generation,
        input.kind,
        input.dedupeKey,
        nextSeq,
        targetOwner,
        input.payloadRef,
        input.now,
        input.now,
      );
    return changes.changes > 0;
  }

  #markDeliveryState(
    row: WorkerDeliveryRow,
    state: WorkerDeliveryState,
    receiptId: string | null,
  ): void {
    this.#deps.db
      .query(
        `UPDATE worker_delivery
            SET state = ?, receipt_id = COALESCE(?, receipt_id), updated_at = ?
          WHERE id = ?`,
      )
      .run(state, receiptId, this.#now(), row.id);
  }

  #scheduleDeadline(
    workerId: string,
    generation: number,
    deadlineAt: number,
  ): void {
    const key = `${workerId}:${generation}`;
    this.#clearDeadline(workerId, generation);
    const delayMs = Math.max(0, deadlineAt - this.#now());
    // Cap setTimeout to 32-bit signed max (~24.8 days); worker max timeout is 3600s.
    const timer = setTimeout(() => {
      this.#deadlines.delete(key);
      this.handleTimeout(workerId, generation);
    }, delayMs);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
    this.#deadlines.set(key, timer);
  }

  #clearDeadline(workerId: string, generation: number): void {
    const key = `${workerId}:${generation}`;
    const existing = this.#deadlines.get(key);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.#deadlines.delete(key);
    }
  }

  #scheduleStopWatchdog(
    workerId: string,
    generation: number,
    runId: string | null,
    ownershipVersion: number,
    outcome: "stopped" | "timed_out",
    reason: string,
  ): void {
    const key = `${workerId}:${generation}`;
    this.#clearStopWatchdog(workerId, generation);
    const timer = setTimeout(() => {
      this.#stopWatchdogs.delete(key);
      this.settleRound({
        workerId,
        generation,
        runId,
        ownershipVersion,
        outcome,
        errorCode: outcome === "timed_out" ? "timeout" : null,
        stopReason: reason,
        summary:
          outcome === "timed_out"
            ? "Worker exceeded its configured round timeout."
            : undefined,
        forceWatchdog: true,
      });
    }, this.#stopWatchdogMs);
    if (typeof timer === "object" && "unref" in timer) timer.unref();
    this.#stopWatchdogs.set(key, timer);
  }

  #clearStopWatchdog(workerId: string, generation: number): void {
    const key = `${workerId}:${generation}`;
    const existing = this.#stopWatchdogs.get(key);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.#stopWatchdogs.delete(key);
    }
  }
}
