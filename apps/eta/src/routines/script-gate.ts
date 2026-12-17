/**
 * Pre-Creation Verification Gate for Code-First `execution.mode = "script"` routines.
 *
 * Orchestrates the 3 mandatory gates before a scripted routine can be saved or activated:
 * - Gate 2: Static AST, import whitelist (`eta:watch`, `eta:routine`, `eta:ai`), write permissions, and budgets.
 * - Gate 1: TLA+/TLC formal verification (requires companion `tlaSpec` or `workflowGraph` when the script
 *   performs writes, loops, or AI calls; pure read-only pre-filters skip TLA+).
 * - Gate 3: Read-only Dry-Run execution of `check(ctx)` + `run(ctx)` against live read-only data with all
 *   writes captured by the dry-run recorder (0 real side effects).
 */
import type {
  RoutineExecution,
  RoutineScriptExecution,
  RoutineScriptWrite,
  RoutineTrigger,
  ScriptTlaResult,
  ScriptVerificationReport,
  TlcCounterexampleStep,
} from "@eta/client-contracts";
import type { PromptTriggerBatch } from "./prompts";
import type { RoutineScriptRuntimeDeps } from "./script-realm";
import type { TlcRunnerOptions } from "./script-tla";
import { auditRoutineScript } from "./script-ast";
import { executeRoutineScript } from "./script-realm";
import { verifyRoutineTla } from "./script-tla";

export class ScriptGateError extends Error {
  readonly report: ScriptVerificationReport;

  constructor(message: string, report: ScriptVerificationReport) {
    super(message);
    this.name = "ScriptGateError";
    this.report = report;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseExecutionInput(raw: unknown): RoutineExecution | null {
  if (raw === undefined || raw === null) return null;
  if (!isPlainObject(raw)) {
    throw new TypeError("execution must be an object or null");
  }
  if (raw.mode === "prompt") {
    return { mode: "prompt" };
  }
  if (raw.mode !== "script") {
    throw new TypeError('execution.mode must be "prompt" or "script"');
  }
  if (typeof raw.script !== "string") {
    throw new TypeError("execution.script must be a string");
  }

  const out: RoutineScriptExecution = {
    mode: "script",
    script: raw.script,
  };

  if (raw.budgets !== undefined) {
    if (!isPlainObject(raw.budgets)) {
      throw new TypeError("execution.budgets must be an object");
    }
    out.budgets = raw.budgets as RoutineScriptExecution["budgets"];
  }

  if (raw.writes !== undefined) {
    if (
      !Array.isArray(raw.writes) ||
      !raw.writes.every((item) => typeof item === "string")
    ) {
      throw new TypeError(
        "execution.writes must be an array of permission strings",
      );
    }
    out.writes = raw.writes as readonly RoutineScriptWrite[];
  }

  if (raw.tlaSpec !== undefined) {
    if (!isPlainObject(raw.tlaSpec) || typeof raw.tlaSpec.tla !== "string") {
      throw new TypeError(
        "execution.tlaSpec must be { tla: string, cfg?: string }",
      );
    }
    if (raw.tlaSpec.cfg !== undefined && typeof raw.tlaSpec.cfg !== "string") {
      throw new TypeError("execution.tlaSpec.cfg must be a string");
    }
    out.tlaSpec = {
      tla: raw.tlaSpec.tla,
      ...(raw.tlaSpec.cfg === undefined ? {} : { cfg: raw.tlaSpec.cfg }),
    };
  }

  if (raw.workflowGraph !== undefined) {
    if (!isPlainObject(raw.workflowGraph)) {
      throw new TypeError("execution.workflowGraph must be an object");
    }
    out.workflowGraph = raw.workflowGraph as unknown as NonNullable<
      RoutineScriptExecution["workflowGraph"]
    >;
  }

  if (raw.triggerTarget !== undefined) {
    if (typeof raw.triggerTarget !== "string") {
      throw new TypeError("execution.triggerTarget must be a string");
    }
    out.triggerTarget = raw.triggerTarget;
  }

  return out;
}

function formatCounterexample(
  steps: readonly TlcCounterexampleStep[] | undefined,
): string {
  if (steps === undefined || steps.length === 0) return "";
  return steps
    .map(
      (step) =>
        `  State ${step.stateNumber} <${step.action}>: ${JSON.stringify(step.variables)}`,
    )
    .join("\n");
}

function inferTriggerTarget(
  execution: RoutineScriptExecution,
  trigger: RoutineTrigger | null | undefined,
): string | undefined {
  if (execution.triggerTarget !== undefined) return execution.triggerTarget;
  if (
    trigger?.provider === "eta-events" &&
    trigger.source === "tasks" &&
    trigger.trigger === "task.status.changed"
  ) {
    return "tasks.update";
  }
  return undefined;
}

function sampleDryRunTriggerBatch(
  trigger: RoutineTrigger | null | undefined,
  now: number,
): PromptTriggerBatch | undefined {
  if (trigger === undefined || trigger === null) return undefined;
  return {
    droppedCount: 0,
    events: [
      {
        eventId: "dry-run-sample",
        occurredAt: now,
        triggerSlug: trigger.trigger,
        source: trigger.source,
        payload: { dryRun: true, trigger: trigger.trigger },
      },
    ],
  };
}

export interface VerifyRoutineScriptInput {
  routineId?: string;
  routineName?: string;
  timezone?: string;
  trigger?: RoutineTrigger | null;
  execution: RoutineExecution;
  runtimeDeps: RoutineScriptRuntimeDeps;
  tlc?: TlcRunnerOptions | undefined;
  dryRunLiveAi?: boolean | undefined;
}

export async function verifyRoutineScript(
  input: VerifyRoutineScriptInput,
): Promise<ScriptVerificationReport> {
  if (input.execution.mode !== "script") {
    throw new Error('verifyRoutineScript requires execution.mode === "script"');
  }

  // Gate 2: Static AST, import whitelist, write permissions, and budgets.
  const ast = auditRoutineScript(input.execution);
  if (!ast.ok) {
    const errors = ast.issues.map((issue) => issue.message);
    return {
      ok: false,
      ast,
      tla: {
        ok: false,
        skipped: true,
        engine: "skipped",
        statesExplored: 0,
        distinctStates: 0,
      },
      errors,
    };
  }

  // Gate 1: TLA+/TLC model checking (skipped only for pure read-only scripts with no spec).
  const tla: ScriptTlaResult = await verifyRoutineTla({
    requiresTla: ast.requiresTla,
    tlaSpec: input.execution.tlaSpec,
    workflowGraph: input.execution.workflowGraph,
    budgets: ast.budgets,
    triggerTarget: inferTriggerTarget(input.execution, input.trigger),
    options: input.tlc,
  });

  if (!tla.ok) {
    const trace = formatCounterexample(tla.counterexample);
    const headline = tla.violatedProperty
      ? `TLA+/TLC failed invariant/property "${tla.violatedProperty}": ${tla.error ?? "violation"}`
      : `TLA+/TLC verification failed: ${tla.error ?? "unknown error"}`;
    const fullMessage = trace
      ? `${headline}\nCounterexample trace:\n${trace}`
      : headline;
    return {
      ok: false,
      ast,
      tla,
      errors: [fullMessage],
    };
  }

  // Gate 3: Read-only Dry-Run execution against live host state (0 side effects).
  const now = (input.runtimeDeps.now ?? Date.now)();
  const dryRunResult = await executeRoutineScript(input.runtimeDeps, {
    routineId: input.routineId ?? "dry-run",
    routineName: input.routineName ?? "Dry-Run Routine",
    timezone: input.timezone ?? "UTC",
    script: input.execution.script,
    hasCheck: ast.hasCheck,
    declaredWrites: ast.declaredWrites,
    budgets: ast.budgets,
    triggerEvents: sampleDryRunTriggerBatch(input.trigger, now),
    dryRun: true,
    dryRunLiveAi: input.dryRunLiveAi,
  });

  const dryRun = dryRunResult.dryRun!;
  if (!dryRun.ok) {
    return {
      ok: false,
      ast,
      tla,
      dryRun,
      errors: [`Dry-run failed: ${dryRun.error ?? "unknown execution error"}`],
    };
  }

  return {
    ok: true,
    ast,
    tla,
    dryRun,
    errors: [],
  };
}
