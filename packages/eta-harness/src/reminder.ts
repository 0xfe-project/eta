/**
 * TaskReminderService — the task-reminder cadence as a subscriber (ported from
 * eta-agent's createReminderHooks + cadence.ts).
 *
 * The cadence is pure arithmetic over two facts: how many turns have passed,
 * and when a task tool was last used. Both are already on the bus, so nothing
 * about it belongs in the turn loop — the runner counts turns for its own
 * reasons, not for this.
 *
 * The service only says when a reminder is due (`drain()`); the text and the
 * injection belong to the session assembler, which drains it while it builds a
 * request. Nothing here lands in the transcript: a reminder is transient by
 * design, so the cache prefix stays intact.
 */

import type { TaskService } from "@eta/core";
import type { Context } from "cordis";
import type { CadenceConfig, CadenceState } from "./reminder/cadence";
import { kernelOn } from "@eta/core";
import { Service } from "cordis";
import {
  createCadenceState,
  DEFAULT_REMINDER_INTERVAL,
  DEFAULT_STEP_TOOL_NAMES,
  drainReminderForContext,
  evaluateToolBatch,
  evaluateToolResult,
  onTurnStart,
} from "./reminder/cadence";

export interface TaskReminderServiceOptions {
  /** The task ledger: a reminder is only due when there is something to review. */
  tasks: TaskService;
  /** Turns without a task-tool call before a reminder is considered due. */
  reminderInterval?: number;
  /** Tool names that reset the cadence. Defaults to the step tools. */
  stepToolNames?: ReadonlySet<string>;
}

export class TaskReminderService extends Service {
  static readonly provide = "taskReminder";

  private readonly tasks: TaskService;
  private readonly config: CadenceConfig;
  private readonly state: CadenceState = createCadenceState();
  private batchEvaluatedTurn = -1;
  private readonly offs: (() => boolean)[] = [];

  constructor(ctx: Context, options: TaskReminderServiceOptions) {
    super(ctx, "taskReminder");
    this.tasks = options.tasks;
    this.config = {
      reminderInterval: options.reminderInterval ?? DEFAULT_REMINDER_INTERVAL,
      stepToolNames: options.stepToolNames ?? DEFAULT_STEP_TOOL_NAMES,
    };
    const on = kernelOn(ctx);
    this.offs.push(
      on("turn:start", () => {
        onTurnStart(this.state);
      }),
      on("tool:end", (event) => {
        if (this.batchEvaluatedTurn === this.state.currentTurn) return;
        evaluateToolResult(
          this.state,
          event.toolName,
          this.tasks.list().length > 0,
          this.config,
        );
      }),
    );
  }

  /** Whether a tool name counts as step-tool activity that resets the cadence. */
  isStepTool(toolName: string): boolean {
    return this.config.stepToolNames.has(toolName);
  }

  /**
   * Evaluate a settled tool batch once and immediately drain if a reminder is due.
   * Used by the post-batch finalizer so reminders attach directly onto the batch's
   * trailing `tool_result` (append-only, preserving interleaved CoT and prompt-cache
   * breakpoints) without per-call ordering hazards or `tool:end` double-firing.
   */
  consumeForBatch(
    toolNames: readonly string[],
    options?: { stepsTouched?: boolean },
  ): boolean {
    this.batchEvaluatedTurn = this.state.currentTurn;
    evaluateToolBatch(
      this.state,
      toolNames,
      this.tasks.list().length > 0,
      this.config,
      options,
    );
    return drainReminderForContext(this.state);
  }

  /**
   * Take a pending reminder. True once per cycle: the prompts plugin asks for
   * it when it assembles a request, and the cadence goes quiet until a task
   * tool is used again.
   */
  drain(): boolean {
    return drainReminderForContext(this.state);
  }

  /** Stop listening (a host that takes the session over). */
  stop(): void {
    for (const off of this.offs.splice(0)) off();
  }
}
