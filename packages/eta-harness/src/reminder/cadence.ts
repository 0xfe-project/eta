/**
 * Transient task-reminder cadence — full port of eta-agent's
 * harness/cadence.ts (pi-tasks' reminder-cadence.ts).
 *
 * Pure decisions owned by the harness reminder service. It owns the
 * signal — when a reminder is due — and the prompts module owns the text and
 * the injection; nothing lands in the transcript, and the cache prefix stays
 * intact.
 */

export interface CadenceState {
  currentTurn: number;
  lastTaskToolUseTurn: number;
  reminderInjectedThisCycle: boolean;
  reminderDue: boolean;
}

export interface CadenceConfig {
  /** Turns without a task-tool call before a reminder is considered due. */
  reminderInterval: number;
  /** Tool names that count as step-tool usage and reset the cadence. */
  stepToolNames: ReadonlySet<string>;
}

/** The default set: the step tools, as the prompts plugin will register them. */
export const DEFAULT_STEP_TOOL_NAMES: ReadonlySet<string> = new Set([
  "create_step",
  "list_steps",
  "get_step",
  "update_step",
  "delete_step",
]);

export const DEFAULT_REMINDER_INTERVAL = 5;

export function createCadenceState(): CadenceState {
  return {
    currentTurn: 0,
    lastTaskToolUseTurn: 0,
    reminderInjectedThisCycle: false,
    reminderDue: false,
  };
}

/** Call at turn start. */
export function onTurnStart(state: CadenceState): void {
  state.currentTurn += 1;
}

/** Decide what a tool result implies for the cadence; mutates state. */
export function evaluateToolResult(
  state: CadenceState,
  toolName: string,
  hasTasks: boolean,
  config: CadenceConfig,
): { markDue: boolean } {
  return evaluateToolBatch(state, [toolName], hasTasks, config);
}

/**
 * Decide what a settled tool batch implies for the cadence; mutates state once
 * for the whole turn batch. Any step-tool call or step-ledger mutation in the
 * batch resets the cadence without marking a reminder due.
 */
export function evaluateToolBatch(
  state: CadenceState,
  toolNames: readonly string[],
  hasTasks: boolean,
  config: CadenceConfig,
  options: { stepsTouched?: boolean } = {},
): { markDue: boolean } {
  if (
    options.stepsTouched === true ||
    toolNames.some((name) => config.stepToolNames.has(name))
  ) {
    state.lastTaskToolUseTurn = state.currentTurn;
    state.reminderInjectedThisCycle = false;
    state.reminderDue = false;
    return { markDue: false };
  }
  if (toolNames.length === 0) return { markDue: false };
  if (state.currentTurn - state.lastTaskToolUseTurn < config.reminderInterval)
    return { markDue: false };
  if (state.reminderInjectedThisCycle) return { markDue: false };
  if (!hasTasks) return { markDue: false };
  state.reminderDue = true;
  return { markDue: true };
}

/** Drain a pending reminder before a request; true = inject it this time. */
export function drainReminderForContext(state: CadenceState): boolean {
  if (!state.reminderDue) return false;
  state.reminderDue = false;
  state.reminderInjectedThisCycle = true;
  state.lastTaskToolUseTurn = state.currentTurn;
  return true;
}
