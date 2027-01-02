import type {
  BoardTaskStatus,
  TaskRunStatus,
  TaskUsageBrief,
} from "@eta/client-contracts";
import { uiText } from "../i18n";

export type TaskVisibility = "board" | "ephemeral";
export type WorkerMode = "read" | "write";
export type WorkerPhase =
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

export type WorkerWorkspaceCleanupState =
  | "retained"
  | "kept"
  | "removed"
  | "absent"
  | "failed";

export type WorkerListScope = "active" | "completed" | "all";

/** Structurally identical to `@eta/client-contracts` `WorkerSummaryView`. */
export interface WorkerSummaryView {
  workerId: string;
  number: number;
  title: string;
  visibility: TaskVisibility;
  mode: WorkerMode;
  role: string | null;
  depth: number;
  originAgentId: string | null;
  originConversationId: string | null;
  originMessageId: string | null;
  originTaskId: string | null;
  executorAgentId: string | null;
  generation: number;
  phase: WorkerPhase;
  status: BoardTaskStatus;
  runId: string | null;
  runStatus: TaskRunStatus | null;
  deadlineAt: number | null;
  stopReason: string | null;
  summary: string | null;
  errorCode: string | null;
  cleanupState?: WorkerWorkspaceCleanupState;
  createdAt: number;
  updatedAt: number;
  settledAt: number | null;
  usage?: TaskUsageBrief | null;
}

export interface WorkerStopItemResult {
  workerId: string;
  generation: number;
  phase: WorkerPhase;
  accepted: boolean;
  alreadySettled: boolean;
  cleanupState?: WorkerWorkspaceCleanupState;
  cleanupReason?: string | null;
}

export interface WorkerStopReceipt {
  workerId: string;
  accepted: boolean;
  phase: WorkerPhase;
  affectedIds: string[];
  items: WorkerStopItemResult[];
}

export interface WorkerListArgs {
  scope?: WorkerListScope;
  originConversationId?: string;
  originMessageId?: string;
  originTaskId?: string;
  originAgentId?: string;
  visibility?: "ephemeral" | "all";
  limit?: number;
  cursor?: string;
}

export interface WorkerListResult {
  workers: WorkerSummaryView[];
  activeCount: number;
  totalCount: number;
  nextCursor: string | null;
}

export interface WorkerStopArgs {
  workerId: string;
  generation?: number;
  reason?: string;
  cleanupWorktree?: boolean;
}

export interface WorkerStopResult {
  receipt: WorkerStopReceipt;
}

export const AGENT_WORKER_LIMITS = {
  maxConcurrent: { min: 1, max: 16, default: 4 },
  maxDepth: { min: 1, max: 3, default: 1 },
} as const;

const TERMINAL_PHASES = new Set<WorkerPhase>([
  "blocked",
  "done",
  "failed",
  "timed_out",
  "stopped",
  "promoted",
]);

/** Whether a worker is still unsettled (can be stopped and still ticks elapsed time). */
export function isWorkerActivePhase(phase: WorkerPhase): boolean {
  return !TERMINAL_PHASES.has(phase);
}

/** Whether the supervised Stop button should be offered for a worker. */
export function canStopWorker(
  worker: Pick<WorkerSummaryView, "phase">,
): boolean {
  return isWorkerActivePhase(worker.phase) && worker.phase !== "stopping";
}

export function workerPhaseLabel(phase: WorkerPhase): string {
  switch (phase) {
    case "queued":
      return uiText("workerPhaseQueued");
    case "starting":
      return uiText("workerPhaseStarting");
    case "running":
      return uiText("workerPhaseRunning");
    case "waiting_answer":
      return uiText("workerPhaseWaitingAnswer");
    case "waiting_children":
      return uiText("workerPhaseWaitingChildren");
    case "waiting_external":
      return uiText("workerPhaseWaitingExternal");
    case "redirecting":
      return uiText("workerPhaseRedirecting");
    case "stopping":
      return uiText("workerPhaseStopping");
    case "blocked":
      return uiText("workerPhaseBlocked");
    case "done":
      return uiText("workerPhaseDone");
    case "failed":
      return uiText("workerPhaseFailed");
    case "timed_out":
      return uiText("workerPhaseTimedOut");
    case "stopped":
      return uiText("workerPhaseStopped");
    case "promoted":
      return uiText("workerPhasePromoted");
  }
}

export type WorkerPhaseTone = "blue" | "green" | "warningInk" | "red" | "muted";

export function workerPhaseTone(phase: WorkerPhase): WorkerPhaseTone {
  switch (phase) {
    case "done":
    case "promoted":
      return "green";
    case "failed":
    case "timed_out":
    case "blocked":
      return "red";
    case "waiting_answer":
    case "waiting_children":
    case "waiting_external":
    case "redirecting":
    case "stopping":
      return "warningInk";
    case "starting":
    case "running":
      return "blue";
    default:
      return "muted";
  }
}

/** Format elapsed duration for a worker (`<1s` -> `0s`, `45s`, `2m 05s`, `1h 12m`). */
export function formatWorkerElapsed(
  worker: Pick<WorkerSummaryView, "createdAt" | "settledAt" | "phase">,
  now: number,
): string {
  const end =
    worker.settledAt !== null && !isWorkerActivePhase(worker.phase)
      ? worker.settledAt
      : now;
  const elapsedMs = Math.max(0, end - worker.createdAt);
  const totalSeconds = Math.floor(elapsedMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  if (totalSeconds < 3600) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return secs > 0 ? `${mins}m ${String(secs).padStart(2, "0")}s` : `${mins}m`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const remMins = Math.floor((totalSeconds % 3600) / 60);
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

/** Compact collapsed trigger text beneath the originating agent reply. */
export function replyWorkersTriggerText(
  workers: readonly Pick<WorkerSummaryView, "phase">[],
): string {
  const total = workers.length;
  const active = workers.filter((w) => isWorkerActivePhase(w.phase)).length;
  if (active > 0 && active < total) {
    return uiText("workerReplyMixed", { active, total });
  }
  if (active > 0) {
    return active === 1
      ? uiText("workerReplyRunningOne")
      : uiText("workerReplyRunningMany", { count: active });
  }
  return total === 1
    ? uiText("workerReplyCountOne")
    : uiText("workerReplyCountMany", { count: total });
}

export interface WorkerDetailLine {
  text: string;
  tone: "muted" | "red" | "warningInk";
  mono: boolean;
  lines?: number;
}

/** Detail lines disclosed when a worker row is expanded in `NextReplyWorkers`. */
export function workerDetailLines(
  worker: WorkerSummaryView,
): WorkerDetailLine[] {
  const lines: WorkerDetailLine[] = [];
  const metaParts: string[] = [
    `#${worker.number}`,
    uiText("workerGeneration", { gen: worker.generation }),
    worker.mode === "write"
      ? uiText("workerModeWrite")
      : uiText("workerModeRead"),
  ];
  if (worker.role?.trim()) metaParts.push(worker.role.trim());
  lines.push({
    text: metaParts.join(" · "),
    tone: "muted",
    mono: true,
  });

  if (worker.summary?.trim()) {
    lines.push({
      text: worker.summary.trim(),
      tone: "muted",
      mono: false,
      lines: 2,
    });
  }

  const failureReason = worker.errorCode?.trim() || worker.stopReason?.trim();
  if (
    failureReason &&
    (worker.phase === "failed" ||
      worker.phase === "timed_out" ||
      worker.phase === "blocked" ||
      worker.phase === "stopped" ||
      worker.phase === "stopping")
  ) {
    lines.push({
      text: uiText("workerFailureReason", { reason: failureReason }),
      tone:
        worker.phase === "stopped" || worker.phase === "stopping"
          ? "warningInk"
          : "red",
      mono: true,
      lines: 2,
    });
  }

  if (
    worker.cleanupState === "retained" ||
    worker.cleanupState === "kept" ||
    worker.cleanupState === "failed"
  ) {
    lines.push({
      text: uiText("workerRetainReason", { reason: worker.cleanupState }),
      tone: worker.cleanupState === "failed" ? "red" : "warningInk",
      mono: true,
    });
  }

  return lines;
}

/**
 * Group supervised workers by their originating chat reply (`originMessageId`).
 * Workers without an `originMessageId` are skipped. Items within each reply are
 * sorted active-first, then newest-first.
 */
export function groupWorkersByOriginMessageId(
  workers: readonly WorkerSummaryView[],
): Map<string, WorkerSummaryView[]> {
  const grouped = new Map<string, WorkerSummaryView[]>();
  for (const worker of workers) {
    const msgId = worker.originMessageId?.trim();
    if (!msgId) continue;
    const list = grouped.get(msgId);
    if (list) list.push(worker);
    else grouped.set(msgId, [worker]);
  }
  for (const list of grouped.values()) {
    list.sort((a, b) => {
      const aActive = isWorkerActivePhase(a.phase) ? 1 : 0;
      const bActive = isWorkerActivePhase(b.phase) ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return b.createdAt - a.createdAt || b.workerId.localeCompare(a.workerId);
    });
  }
  return grouped;
}

/** Filter ephemeral workers for the Tasks audit view without touching default board tasks. */
export function filterAuditWorkers(
  workers: readonly WorkerSummaryView[],
  opts: { agentId?: string; query?: string },
): WorkerSummaryView[] {
  const q = opts.query?.trim().toLowerCase() ?? "";
  return workers.filter((w) => {
    if (opts.agentId) {
      const matchesAgent =
        w.executorAgentId === opts.agentId || w.originAgentId === opts.agentId;
      if (!matchesAgent) return false;
    }
    if (q) {
      const num = `#${w.number}`;
      const hay =
        `${num} ${w.title} ${w.role ?? ""} ${w.phase} ${w.summary ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
