import type { BoardTaskView, InteractionView } from "@eta/client-contracts";
import type { Inbox } from "../inbox/inbox";
import type { MachineStore } from "../machines/store";
import type { TaskBoard } from "../tasks/board";
import type { TaskRunStore } from "../tasks/runs";
import type { CaptainAudit } from "./audit";
import type { CaptainService } from "./service";
import type { CaptainStore } from "./store";
import { isActive } from "../tasks/status";

export interface CaptainSupervisorDeps {
  store: CaptainStore;
  audit: CaptainAudit;
  captain: CaptainService;
  board: TaskBoard;
  runs: TaskRunStore;
  machines: MachineStore;
  inbox: Inbox;
  now?: (() => number) | undefined;
  timer?: boolean | undefined;
  warn?: ((message: string) => void) | undefined;
  /** Redraw the Captain surface after an operation or alert was recorded. */
  changed?: (() => void) | undefined;
}

const MINUTE = 60_000;
const TICK = MINUTE;
const CHANGE_DEBOUNCE_MS = 150;

/** Each transition has a stable identity even if comments or edits arrive later. */
export function taskReviewKey(
  board: TaskBoard,
  taskId: string,
  status: "blocked" | "in_review",
): string {
  const entry =
    board.lastStatusEntry(taskId) ??
    board.activity(taskId).find((row) => row.kind === "created");
  return `task-${status}:${taskId}:${entry?.id ?? "legacy"}`;
}

export class CaptainSupervisor {
  readonly #deps: CaptainSupervisorDeps;
  readonly #now: () => number;
  #timer: ReturnType<typeof setInterval> | undefined;
  #requestTimer: ReturnType<typeof setTimeout> | undefined;
  #running = false;
  #requested = false;
  #stopped = true;
  #lastPatrol = 0;

  constructor(deps: CaptainSupervisorDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  start(): void {
    if (this.#timer !== undefined) return;
    this.#stopped = false;
    this.tick();
    this.#lastPatrol = this.#now();
    this.#timer = setInterval(() => this.tick(), TICK);
    this.#timer.unref?.();
    if (this.#deps.timer === false) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) clearInterval(this.#timer);
    if (this.#requestTimer !== undefined) clearTimeout(this.#requestTimer);
    this.#timer = undefined;
    this.#requestTimer = undefined;
    this.#requested = false;
  }

  /** A domain change happened: coalesce work instead of scanning product state on every write. */
  requestTick(delayMs = CHANGE_DEBOUNCE_MS): void {
    if (this.#stopped) return;
    this.#requested = true;
    if (this.#requestTimer !== undefined) return;
    this.#requestTimer = setTimeout(() => {
      this.#requestTimer = undefined;
      if (!this.#requested) return;
      this.#requested = false;
      this.tick();
    }, delayMs);
    this.#requestTimer.unref?.();
  }

  /**
   * Look at inactivity, blocked tasks, Inbox age and the patrol interval. Re-entrant calls
   * coalesce. A failed run is not Captain's to retry: the runner tries an infrastructure failure
   * once and blocks the task otherwise, and a blocked task is raised here like any other.
   */
  tick = (): void => {
    if (this.#stopped) return;
    if (this.#requestTimer !== undefined) {
      clearTimeout(this.#requestTimer);
      this.#requestTimer = undefined;
    }
    this.#requested = false;
    if (this.#running) {
      this.#requested = true;
      return;
    }
    this.#running = true;
    try {
      const settings = this.#deps.store.settings();
      if (!settings.supervisorEnabled) return;
      const tasks = this.#deps.board.list();
      const inbox = this.#deps.inbox.list();
      this.#reviewTasks(tasks, settings.stuckMinutes);
      this.#handleInbox(inbox, settings.inboxMinutes);
      void this.#deps.captain
        .observeReviews({ inbox, settings })
        .catch((error: unknown) => {
          this.#deps.warn?.(
            `[eta] Captain review observer failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      const now = this.#now();
      if (now - this.#lastPatrol >= settings.patrolMinutes * MINUTE) {
        this.#lastPatrol = now;
        void this.#deps.audit.record({
          action: "captain.patrol",
          data: {
            tasks: tasks.length,
            pendingInbox: inbox.filter((item) => item.status === "pending")
              .length,
            pendingOperations: this.#deps.store
              .operations()
              .filter((operation) => operation.status === "pending").length,
          },
        });
      }
    } catch (error) {
      this.#deps.warn?.(
        `[eta] CaptainSupervisor: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.#running = false;
      this.#deps.changed?.();
      if (this.#requested) this.requestTick(0);
    }
  };

  #reviewTasks(tasks: readonly BoardTaskView[], minutes: number): void {
    const now = this.#now();
    for (const task of tasks) {
      if (task.status === "blocked" || task.status === "in_review") {
        const blocked = task.status === "blocked";
        const dedupeKey = taskReviewKey(this.#deps.board, task.id, task.status);
        if (this.#deps.store.reviewByDedupe(dedupeKey)) continue;
        const openGroupRequest = this.#deps.captain.openGroupRequestForTask(
          task.id,
        );
        this.#deps.store.createReview({
          kind: blocked ? "task_blocked" : "task_in_review",
          dedupeKey,
          taskId: task.id,
          body: `Task #${task.number} “${task.title}” is ${blocked ? "blocked" : "ready for review"}.${
            openGroupRequest === undefined
              ? ""
              : ` Open group request ${openGroupRequest.requestId} (from ${openGroupRequest.fromAgentName} in “${openGroupRequest.fromConversationName}”) awaits resolve_group_request.`
          }`,
          data: {
            taskId: task.id,
            updatedAt: task.updatedAt,
            ...(openGroupRequest === undefined ? {} : { openGroupRequest }),
          },
        });
        continue;
      }
      if (!isActive(task.status)) continue;
      const open = this.#deps.runs.openOf(task.id);
      if (open.length > 0) {
        const offline = open.filter((run) => {
          if (run.queueReason === "machine_offline") return true;
          return (
            run.machineId !== null &&
            this.#deps.machines.get(run.machineId)?.status === "offline"
          );
        });
        if (offline.length > 0) {
          const machineDetails = offline.flatMap((run) => {
            if (run.machineId === null) return [];
            const machine = this.#deps.machines.get(run.machineId);
            return [
              {
                runId: run.id,
                machineId: run.machineId,
                machineName: machine?.name ?? run.machineId,
                machineStatus: machine?.status ?? "missing",
                lastSeenAt: machine?.lastSeenAt ?? null,
                queueReason: run.queueReason,
                status: run.status,
              },
            ];
          });
          const ids = offline.map((run) => run.id).sort();
          const machineState = machineDetails
            .map(
              (entry) =>
                `${entry.machineId}:${entry.lastSeenAt ?? 0}:${entry.machineStatus}`,
            )
            .sort()
            .join(",");
          this.#deps.store.createReview({
            kind: "task_run_offline",
            dedupeKey: `task-run-offline:${task.id}:${ids.join(",")}:${machineState}`,
            taskId: task.id,
            body: `Task #${task.number} “${task.title}” is waiting for an offline machine, not stuck. Reconnecting the machine is the safe next step; interrupting the run would discard it.`,
            data: {
              taskId: task.id,
              runIds: ids,
              runs: machineDetails,
              queueReason: offline.some(
                (run) => run.queueReason === "machine_offline",
              )
                ? "machine_offline"
                : null,
              updatedAt: task.updatedAt,
            },
          });
        }
        const online = open.filter((run) => !offline.includes(run));
        if (online.length === 0) continue;
        const lastEvent = online
          .map((run) => run.lastEventAt ?? run.startedAt ?? run.createdAt)
          .reduce((left, right) => Math.max(left, right), 0);
        if (now - lastEvent < minutes * MINUTE) continue;
        const ids = online.map((run) => run.id).sort();
        this.#deps.store.createReview({
          kind: "task_run_stuck",
          dedupeKey: `task-run-stuck:${task.id}:${ids.join(",")}:${lastEvent}`,
          taskId: task.id,
          body: `Task #${task.number} “${task.title}” has an open run with no progress for ${minutes} minutes.`,
          data: {
            taskId: task.id,
            runIds: ids,
            lastEventAt: lastEvent,
            updatedAt: task.updatedAt,
          },
        });
        continue;
      }
      if (now - task.updatedAt < minutes * MINUTE) continue;
      this.#deps.store.createReview({
        kind: "task_stalled",
        dedupeKey: `task-stalled:${task.id}:${task.updatedAt}`,
        taskId: task.id,
        body: `Task #${task.number} “${task.title}” stopped without an open run and has had no activity for ${minutes} minutes.`,
        data: { taskId: task.id, updatedAt: task.updatedAt },
      });
    }
  }

  #handleInbox(inbox: readonly InteractionView[], minutes: number): void {
    const now = this.#now();
    for (const item of inbox) {
      if (item.status !== "pending") continue;
      // A question Captain already relayed waits in the user's Inbox, where they answer it.
      if (this.#deps.inbox.relayOf(item.id) !== null) continue;
      // Captain-assigned questions are relayed immediately and tracked as their own review.
      if (this.#deps.captain.assignmentForInbox(item) !== undefined) continue;
      if (now - item.createdAt < minutes * MINUTE) continue;
      this.#deps.store.createReview({
        kind: "inbox_pending",
        dedupeKey: `inbox:${item.id}`,
        conversationId: item.conversationId,
        body: `An Inbox question has waited more than ${minutes} minutes: ${item.prompt}`,
        data: {
          interactionId: item.id,
          sessionId: item.sessionId,
          agentId: item.agentId,
          conversationId: item.conversationId,
        },
      });
    }
  }
}
