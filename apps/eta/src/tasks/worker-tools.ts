/**
 * M1 Supervised Worker session tools (`spawn_worker`, `read_worker`, `list_workers`, `stop_worker`).
 *
 * All caller ownership and nesting depth are resolved strictly from the host's trusted
 * `SessionOwner` and `SessionMeta.agentId` — never from model-supplied parameters (§2.2, §3.1).
 *
 * M1 supports `mode: "read"` only; write mode and unconstrained runtimes are rejected by
 * `WorkerSupervisor`.
 */
import type { KernelTool } from "@eta/core";
import type { ToolResult } from "@eta/harness";
import type { AgentStore } from "../agents/store";
import type { SessionHooks } from "../session-hooks";
import type { TaskRunStore } from "./runs";
import type { TaskStore } from "./store";
import type {
  TrustedWorkerCaller,
  WorkerDetail,
  WorkerSummaryItem,
  WorkerSupervisor,
} from "./worker-supervisor";
import { defineTool, text, toKernelTool, toolError } from "@eta/harness";
import { Type } from "typebox";
import { ownerOf } from "../session-owner";
import {
  WORKER_DEFAULT_TIMEOUT_SEC,
  WORKER_MAX_TIMEOUT_SEC,
  WORKER_MIN_TIMEOUT_SEC,
  WORKER_RECENT_EVENTS_DEFAULT,
  WORKER_RECENT_EVENTS_MAX,
  WORKER_TITLE_MAX_LEN,
} from "./worker-supervisor";

export interface WorkerToolDeps {
  supervisor: WorkerSupervisor;
  agents: Pick<AgentStore, "get">;
  tasks: Pick<TaskStore, "get">;
  runs?: Pick<TaskRunStore, "get"> | undefined;
  /** Resolve the active reply message ID in a conversation (used as collapse anchor). */
  activeReplyMessageId?:
    | ((conversationId: string, agentId: string) => string | null | undefined)
    | undefined;
  captain?:
    | {
        isCaptain: (agentId: string) => boolean;
      }
    | undefined;
}

function failure(error: unknown): ToolResult {
  return toolError(error instanceof Error ? error.message : String(error));
}

function formatSummaryLine(item: WorkerSummaryItem): string {
  const role = item.role ? ` (${item.role})` : "";
  const outcome = item.outcome ? `, outcome=${item.outcome}` : "";
  const err = item.errorCode ? `, error=${item.errorCode}` : "";
  return `#${item.number} [${item.phase}] ${item.title}${role} — id=${item.workerId}, gen=${item.generation}, mode=${item.mode}${outcome}${err}`;
}

function formatDetail(detail: WorkerDetail): string {
  const lines: string[] = [
    `Worker #${detail.number} (${detail.workerId})`,
    `Title: ${detail.title}`,
    `Mode: ${detail.mode}${detail.role ? ` | Role: ${detail.role}` : ""} | Depth: ${detail.depth}`,
    `Generation: ${detail.round.generation} | Phase: ${detail.round.phase}${detail.round.outcome ? ` | Outcome: ${detail.round.outcome}` : ""}`,
    `Executor: ${detail.executorId} | Current Run: ${detail.round.currentRunId ?? "(none)"}`,
  ];
  if (detail.round.deadlineAt !== null) {
    lines.push(`Deadline: ${new Date(detail.round.deadlineAt).toISOString()}`);
  }
  if (detail.round.settledAt !== null) {
    lines.push(`Settled: ${new Date(detail.round.settledAt).toISOString()}`);
  }
  if (detail.round.errorCode !== null) {
    lines.push(`Error code: ${detail.round.errorCode}`);
  }
  if (detail.round.stopReason !== null) {
    lines.push(`Stop reason: ${detail.round.stopReason}`);
  }
  if (detail.round.summary !== null && detail.round.summary.trim() !== "") {
    lines.push("", "Summary:", detail.round.summary.trim());
  }
  if (detail.workspace !== null) {
    lines.push(
      "",
      `Workspace: delivery=${detail.workspace.deliveryState}, cleanup=${detail.workspace.cleanupState}`,
    );
  }
  if (detail.deliveries.length > 0) {
    lines.push(
      "",
      "Deliveries:",
      ...detail.deliveries.map(
        (d) =>
          `- gen ${d.generation} [${d.kind}/${d.dedupeKey}]: ${d.state}${d.receiptId ? ` (receipt=${d.receiptId})` : ""}`,
      ),
    );
  }
  if (detail.recentEvents.length > 0) {
    lines.push(
      "",
      "Recent events:",
      ...detail.recentEvents.map(
        (e) =>
          `- ${new Date(e.createdAt).toISOString()} [${e.kind}]${e.body ? `: ${e.body}` : ""}`,
      ),
    );
  }
  return lines.join("\n");
}

/**
 * Build the supervised worker toolset bound to a trusted caller resolver.
 * `allowSpawn` hides `spawn_worker` at registration time when disabled on the agent, while
 * keeping `read_worker`, `list_workers`, and `stop_worker` available so existing workers
 * can still be inspected and stopped (§3.1).
 */
function buildWorkerTools(input: {
  supervisor: WorkerSupervisor;
  resolveCaller: () => TrustedWorkerCaller;
  allowSpawn: boolean;
}): KernelTool[] {
  const { supervisor, resolveCaller, allowSpawn } = input;
  const none = (): undefined => undefined;

  const spawnTool = defineTool({
    name: "spawn_worker",
    label: "spawn_worker",
    description:
      "Spawn a short-lived, read-only supervised worker in a fresh session to investigate, " +
      "inspect code, or gather evidence in parallel without blocking this conversation. " +
      `Title must be at most ${WORKER_TITLE_MAX_LEN} characters. ` +
      "Write a self-contained `spec` with exact goal, scope, constraints, and acceptance criteria " +
      "(the worker does not see this conversation). Returns immediately with workerId, number, " +
      "generation, phase, and quota usage; the final result is delivered back only to you. " +
      'M1 supports `mode: "read"` only.',
    parameters: Type.Object({
      title: Type.String({
        description: `Short title for the worker (max ${WORKER_TITLE_MAX_LEN} chars)`,
      }),
      spec: Type.String({
        description:
          "Self-contained instructions: goal, context, allowed scope, constraints, and acceptance criteria",
      }),
      mode: Type.Optional(
        Type.Union([Type.Literal("read"), Type.Literal("write")], {
          description:
            'Execution mode (default "read"; M1 supports "read" only)',
        }),
      ),
      role: Type.Optional(
        Type.String({
          description:
            'Optional short role label (e.g. "investigator", "reviewer", "researcher")',
        }),
      ),
      agent: Type.Optional(
        Type.String({
          description:
            "Optional target executor agent (name or id) within allowed scope; defaults to you",
        }),
      ),
      model: Type.Optional(
        Type.String({
          description:
            "Optional model override (`provider:modelId`), supported for built-in Eta runtime only",
        }),
      ),
      timeoutSec: Type.Optional(
        Type.Number({
          description: `Single-round timeout in seconds (${WORKER_MIN_TIMEOUT_SEC}..${WORKER_MAX_TIMEOUT_SEC}, default ${WORKER_DEFAULT_TIMEOUT_SEC})`,
        }),
      ),
      requestId: Type.Optional(
        Type.String({
          description:
            "Optional idempotency key for safe retries; replaying the same requestId returns the original worker",
        }),
      ),
    }),
    execute(args, call) {
      try {
        const caller = resolveCaller();
        // Use explicit requestId if provided; otherwise fall back to the tool call id when available.
        const rawCall = call as unknown as
          | { id?: unknown; toolCallId?: unknown }
          | undefined;
        const callId =
          typeof rawCall?.toolCallId === "string"
            ? rawCall.toolCallId
            : typeof rawCall?.id === "string"
              ? rawCall.id
              : undefined;
        const result = supervisor.spawnWorker(caller, {
          title: args.title,
          spec: args.spec,
          mode: args.mode,
          role: args.role,
          agent: args.agent,
          model: args.model,
          timeoutSec: args.timeoutSec,
          requestId: args.requestId ?? callId,
        });
        const replayNote = result.replayed
          ? " (replayed existing request)"
          : "";
        return text(
          `Spawned read-only worker #${result.number} (${result.workerId}), generation ${result.generation}, ` +
            `phase=${result.phase}${replayNote}. Quota: ${result.quota.active}/${result.quota.limit} active. ` +
            `Deadline: ${new Date(result.deadlineAt).toISOString()}.`,
          { ...result },
        );
      } catch (error) {
        return failure(error);
      }
    },
  });

  const readTool = defineTool({
    name: "read_worker",
    label: "read_worker",
    description:
      "Read the current round, phase, summary, error, deadline, delivery receipts, workspace " +
      "state, and recent events of a supervised worker that you own.",
    parameters: Type.Object({
      workerId: Type.String({
        description: "The worker's ID or task number (e.g. `12` or `#12`)",
      }),
      recentEventsLimit: Type.Optional(
        Type.Number({
          description: `Maximum recent events to include (default ${WORKER_RECENT_EVENTS_DEFAULT}, max ${WORKER_RECENT_EVENTS_MAX})`,
        }),
      ),
    }),
    execute(args) {
      try {
        const caller = resolveCaller();
        const detail = supervisor.readWorker(caller, {
          workerId: args.workerId,
          recentEventsLimit: args.recentEventsLimit,
        });
        return text(formatDetail(detail), {
          workerId: detail.workerId,
          number: detail.number,
          generation: detail.round.generation,
          phase: detail.round.phase,
          outcome: detail.round.outcome,
        });
      } catch (error) {
        return failure(error);
      }
    },
  });

  const listTool = defineTool({
    name: "list_workers",
    label: "list_workers",
    description:
      "List supervised workers directly owned by your current conversation or task session, " +
      "along with active quota usage.",
    parameters: Type.Object({
      status: Type.Optional(
        Type.Union(
          [
            Type.Literal("active"),
            Type.Literal("completed"),
            Type.Literal("all"),
          ],
          { description: 'Filter by lifecycle state (default "all")' },
        ),
      ),
      limit: Type.Optional(
        Type.Number({ description: "Page size (default 20, max 100)" }),
      ),
      cursor: Type.Optional(
        Type.String({ description: "Pagination cursor from a previous call" }),
      ),
    }),
    execute(args) {
      try {
        const caller = resolveCaller();
        const res = supervisor.listWorkers(caller, {
          status: args.status,
          limit: args.limit,
          cursor: args.cursor,
        });
        const header = `Workers (${res.quota.active}/${res.quota.limit} active):`;
        const body =
          res.workers.length === 0
            ? `${header}\n(none)`
            : `${header}\n${res.workers.map(formatSummaryLine).join("\n")}${res.nextCursor ? `\nNext cursor: ${res.nextCursor}` : ""}`;
        return text(body, {
          count: res.workers.length,
          quota: res.quota,
          nextCursor: res.nextCursor,
          workers: res.workers.map((w) => ({
            workerId: w.workerId,
            number: w.number,
            generation: w.generation,
            phase: w.phase,
          })),
        });
      } catch (error) {
        return failure(error);
      }
    },
  });

  const stopTool = defineTool({
    name: "stop_worker",
    label: "stop_worker",
    description:
      "Idempotently stop a supervised worker you own and close its descendant tree. " +
      "Already-settled workers keep their original outcome. Read-only workspaces are never deleted.",
    parameters: Type.Object({
      workerId: Type.String({
        description: "The worker's ID or task number (e.g. `12` or `#12`)",
      }),
      generation: Type.Optional(
        Type.Number({
          description:
            "Optional expected generation; rejected if the worker has moved to another generation",
        }),
      ),
      reason: Type.Optional(
        Type.String({ description: "Optional reason for stopping the worker" }),
      ),
      cleanupWorktree: Type.Optional(
        Type.Boolean({
          description:
            "Request workspace cleanup inspection (default false; never force-deletes shared or dirty directories)",
        }),
      ),
    }),
    execute(args) {
      try {
        const caller = resolveCaller();
        const res = supervisor.stopWorker(caller, {
          workerId: args.workerId,
          generation: args.generation,
          reason: args.reason,
          cleanupWorktree: args.cleanupWorktree,
        });
        const lines = res.affected.map(
          (item) =>
            `- #${item.number} (${item.workerId}, gen ${item.generation}): ${item.status} (phase=${item.phase}, cleanup=${item.cleanupState})`,
        );
        return text(
          `Stop request for ${res.workerId}: ${res.status}.\n${lines.join("\n")}`,
          { ...res },
        );
      } catch (error) {
        return failure(error);
      }
    },
  });

  return [
    ...(allowSpawn ? [toKernelTool(spawnTool, none)] : []),
    toKernelTool(readTool, none),
    toKernelTool(listTool, none),
    toKernelTool(stopTool, none),
  ] as KernelTool[];
}

const WORKER_TOOL_NAMES = new Set([
  "spawn_worker",
  "read_worker",
  "list_workers",
  "stop_worker",
]);

/**
 * Reconcile persisted `activeToolNames` on session attach:
 * - Strip stale worker tool pins (e.g. `spawn_worker` after `allowSpawnWorkers` is revoked)
 *   so existing sessions never fail with `configured_tools_unavailable`.
 * - For read-only supervised worker sessions, enforce the deny-by-default allowlist by
 *   unregistering any disallowed tool (including `esmrun`/`esmrunandkeep`, `memory_write`,
 *   `memory_archive`, `publish_artifact`, and arbitrary plugins) and filtering `activeToolNames`.
 */
export function workerSessionAttach(deps: {
  tasks: Pick<TaskStore, "get">;
  runs?: Pick<TaskRunStore, "get"> | undefined;
  isReadOnlyToolAllowed: (name: string) => boolean;
}): NonNullable<SessionHooks["sessionAttach"]> {
  return async ({ meta, session }) => {
    const pinned = session.kernel.config.read("activeToolNames");
    const staleWorkerPins = pinned.filter(
      (name) =>
        WORKER_TOOL_NAMES.has(name) &&
        session.kernel.tools.get(name) === undefined,
    );
    if (staleWorkerPins.length > 0) {
      session.kernel.config.update({
        activeToolNames: pinned.filter(
          (name) => !staleWorkerPins.includes(name),
        ),
      });
    }

    if (meta.conversationId === undefined) return;
    const owner = ownerOf(
      meta.conversationId,
      (runId) => deps.runs?.get(runId)?.taskId,
    );
    if (owner?.kind !== "task" || owner.taskId === undefined) return;
    const task = deps.tasks.get(owner.taskId);
    if (
      task === undefined ||
      task.visibility !== "ephemeral" ||
      task.workerMode !== "read"
    ) {
      return;
    }

    // Deny-by-default: remove every tool not explicitly in the read-only allowlist.
    for (const tool of session.kernel.tools.list()) {
      if (!deps.isReadOnlyToolAllowed(tool.name)) {
        session.kernel.tools.unregister(tool.name);
      }
    }
    const allowedActive = session.kernel.config
      .read("activeToolNames")
      .filter(
        (name) =>
          deps.isReadOnlyToolAllowed(name) &&
          session.kernel.tools.get(name) !== undefined,
      );
    session.kernel.config.update({ activeToolNames: allowedActive });
  };
}

/**
 * Session hook registering M1 supervised worker tools for ordinary agents in conversations.
 * Excludes Captain, routines, and task sessions (M1 restricts delegation to chat owners only
 * because task-lane callback delivery is M2).
 */
export function workerSessionTools(
  deps: WorkerToolDeps,
): NonNullable<SessionHooks["sessionTools"]> {
  return ({ meta }) => {
    if (meta.agentId === undefined || meta.conversationId === undefined)
      return [];
    if (deps.captain?.isCaptain(meta.agentId)) return [];

    const agent = deps.agents.get(meta.agentId);
    if (agent === undefined || agent.systemRole === "captain") return [];

    const owner = ownerOf(
      meta.conversationId,
      (runId) => deps.runs?.get(runId)?.taskId,
    );
    if (owner === undefined || owner.kind !== "conversation") return [];

    const agentId = meta.agentId;
    const allowSpawn =
      (agent as { allowSpawnWorkers?: boolean }).allowSpawnWorkers !== false;

    const conversationId = owner.conversationId;
    return buildWorkerTools({
      supervisor: deps.supervisor,
      allowSpawn,
      resolveCaller: () => ({
        kind: "conversation",
        conversationId,
        agentId,
        originMessageId:
          deps.activeReplyMessageId?.(conversationId, agentId) ?? null,
      }),
    });
  };
}
