import type {
  BoardTaskView,
  MemberView,
  RunBlock,
} from "@eta/client-contracts";
import type { LifecycleStateId } from "./etavatar";
import { cleanup, effect, signal, untracked } from "nsh";
import { activeReply } from "./member-status";

/** How long a face shows how its reply ended before it rests. */
const outcomeMs = 3200;

const held: Record<string, LifecycleStateId> = {
  queued: "queued",
  waiting_for_input: "waiting",
  stopping: "stopping",
};

/** What a member's face acts out while one of its replies is in flight. */
export function memberFaceState(
  status: MemberView["status"],
  compacting = false,
): LifecycleStateId {
  if (compacting) return "thinking";
  if (status === "working") return "working";
  return held[status] ?? "idle";
}

/** What the face of a task's executor acts out: stuck while the task is, at rest otherwise. */
export function taskFaceState(
  task: Pick<BoardTaskView, "status" | "archivedAt">,
): LifecycleStateId {
  return task.status === "blocked" && !task.archivedAt ? "blocked" : "idle";
}

/** What the face of a reply acts out: what the newest of its steps is doing. */
export function replyFaceState(
  status: string,
  steps: readonly RunBlock[],
): LifecycleStateId {
  if (status !== "working") return held[status] ?? "idle";
  const newest = steps.findLast((step) => step.type !== "steer");
  if (newest?.type === "tool") return "working";
  return newest?.type === "text" ? "streaming" : "thinking";
}

/**
 * How a reply that was in flight when it was first shown has just ended, for as long as its face
 * shows it; undefined at any other time, so a transcript opened later is at rest.
 */
export function createReplyOutcome(status: () => string) {
  const outcome = signal<"finished" | "failed" | undefined>(undefined);
  let live = activeReply(untracked(status));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = (next: "finished" | "failed" | undefined) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      outcome.set(next);
      if (next) timer = setTimeout(() => outcome.set(undefined), outcomeMs);
    });
  };
  cleanup(() => clearTimeout(timer));
  effect(() => {
    const now = status();
    const wasLive = live;
    live = activeReply(now);
    if (!wasLive || live) return;
    if (now === "done") show("finished");
    if (now === "failed") show("failed");
  });
  return outcome;
}
