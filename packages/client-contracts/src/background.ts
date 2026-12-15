/**
 * Work an agent's runtime runs in the background (a backgrounded build, a subagent): what keeps a
 * run or a member pending after its turn ended. The runtime wakes the agent when it ends.
 */

/** One piece of that work, as its runtime last told it. */
export interface BackgroundTaskView {
  /** The runtime's id for it: what `sessions.stopTask` takes. */
  id: string;
  /** What the runtime called it when it started (its description), else its kind. */
  name: string;
  /** When it started, epoch milliseconds. */
  startedAt: number;
  status: "pending" | "running" | "paused";
  /** The runtime's latest word on it (a progress description), when it gave one. */
  detail?: string | undefined;
}

/**
 * What a run or a member waits on with no turn of its own: the background count and each task.
 * The session's own `background` section lists the same tasks, for the run panel.
 */
export interface PendingView {
  background: number;
  tasks: BackgroundTaskView[];
}

/** A task run's pending work: which of the task's runs it is. */
export interface RunPendingView extends PendingView {
  runId: string;
}
