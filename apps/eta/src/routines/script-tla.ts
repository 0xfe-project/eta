/**
 * Gate 1: TLA+/TLC formal verification for Code-First `execution.mode = "script"` routines.
 *
 * Uses the in-process `tla` (`tla-ts`) model checker with zero JVM dependency:
 * 1. Compiles declarative `RoutineWorkflowGraph` specs into TLA+ + `.cfg` covering
 *    BoundedTermination, BudgetUpperBounds, IdempotentWrites (under restart/concurrent ticks),
 *    NoBlackHoleStates, and NoSelfTriggerCycle.
 * 2. Model-checks `.tla` + `.cfg` specs directly in Bun via `tla`'s `check()`.
 */
import type {
  NormalizedRoutineScriptBudgets,
  RoutineTlaSpec,
  RoutineWorkflowGraph,
  ScriptTlaResult,
  TlcCounterexampleStep,
} from "@eta/client-contracts";
import type { TraceStep, Value } from "tla";
import { check, formatValue } from "tla";

const DEFAULT_GRAPH_MAX_ITEMS = 5;
const MAX_GRAPH_ITEMS = 50;
const IDENT_RE = /^[A-Z_]\w*$/i;

const KNOWN_INVARIANTS = [
  "BudgetUpperBounds",
  "IdempotentWrites",
  "NoBlackHoleStates",
  "NoSelfTriggerCycle",
] as const;

const tlaString = (value: string): string =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

const tlaSet = (items: readonly string[]): string =>
  items.length === 0 ? "{}" : `{${items.map(tlaString).join(", ")}}`;

const sanitizeActionIdent = (raw: string): string =>
  raw.replaceAll(/\W+/g, "_").replace(/^(\d)/, "S_$1");

/** Compiles a declarative `RoutineWorkflowGraph` into TLA+ source and a `.cfg` model config. */
function compileWorkflowGraphToTla(
  graph: RoutineWorkflowGraph,
  budgets: NormalizedRoutineScriptBudgets,
  options: { triggerTarget?: string | undefined } = {},
): { tla: string; cfg: string; moduleName: string } {
  if (
    typeof graph !== "object" ||
    graph === null ||
    typeof graph.initial !== "string" ||
    typeof graph.states !== "object" ||
    graph.states === null
  ) {
    throw new TypeError("workflowGraph must specify initial and states");
  }
  const stateNames = Object.keys(graph.states);
  if (stateNames.length === 0) {
    throw new Error("workflowGraph.states must contain at least one state");
  }
  for (const name of stateNames) {
    if (!IDENT_RE.test(name.replaceAll("-", "_"))) {
      throw new Error(`invalid workflowGraph state name "${name}"`);
    }
  }
  if (!Object.hasOwn(graph.states, graph.initial)) {
    throw new Error(
      `workflowGraph.initial "${graph.initial}" is not declared in workflowGraph.states`,
    );
  }
  const maxItems =
    graph.maxItems === undefined ? DEFAULT_GRAPH_MAX_ITEMS : graph.maxItems;
  if (
    typeof maxItems !== "number" ||
    !Number.isInteger(maxItems) ||
    maxItems < 1 ||
    maxItems > MAX_GRAPH_ITEMS
  ) {
    throw new Error(
      `workflowGraph.maxItems must be an integer between 1 and ${MAX_GRAPH_ITEMS}`,
    );
  }

  for (const [name, state] of Object.entries(graph.states)) {
    for (const target of state.next ?? []) {
      if (!Object.hasOwn(graph.states, target)) {
        throw new Error(
          `workflowGraph state "${name}" transitions to unknown state "${target}"`,
        );
      }
    }
  }

  const moduleName = "RoutineWorkflow";
  const terminalStates = stateNames.filter(
    (name) => graph.states[name]!.terminal !== undefined,
  );
  const initialState = graph.states[graph.initial]!;
  const initialAiCalls = initialState.aiCalls ?? 0;
  const initialWrites = initialState.writes ?? 0;
  const initialTargets =
    initialState.mutates && initialState.mutates.length > 0
      ? initialState.mutates
      : initialWrites > 0
        ? [`state:${graph.initial}`]
        : [];
  const initialOutcome = initialState.terminal ?? "pending";
  const initialTriggersSelf =
    initialState.triggersSelf === true ||
    (options.triggerTarget !== undefined &&
      initialTargets.includes(options.triggerTarget) &&
      initialState.idempotent !== true);

  const actionNames: string[] = [];
  const actionDefs: string[] = [];

  for (const [fromName, fromState] of Object.entries(graph.states)) {
    if (fromState.terminal !== undefined) continue;
    for (const toName of fromState.next ?? []) {
      const toState = graph.states[toName]!;
      const actionName = `Step_${sanitizeActionIdent(fromName)}_to_${sanitizeActionIdent(toName)}`;
      actionNames.push(actionName);

      const addAi = toState.aiCalls ?? 0;
      const addWrites = toState.writes ?? 0;
      const rawTargets =
        toState.mutates && toState.mutates.length > 0
          ? toState.mutates
          : addWrites > 0
            ? [`state:${toName}`]
            : [];
      const targetsLit = tlaSet(rawTargets);
      const nextOutcome = toState.terminal ?? "pending";
      const triggersSelfExpr =
        toState.triggersSelf === true ||
        (options.triggerTarget !== undefined &&
          rawTargets.includes(options.triggerTarget) &&
          toState.idempotent !== true)
          ? "TRUE"
          : "triggeredSelf";

      const lines: string[] = [
        `${actionName} ==`,
        `  /\\ pc = ${tlaString(fromName)}`,
      ];
      if (fromState.loopGuard === "items" && toState.terminal === undefined) {
        lines.push(`  /\\ itemsLeft > 0`, `  /\\ itemsLeft' = itemsLeft - 1`);
      } else if (
        fromState.loopGuard === "items" &&
        toState.terminal !== undefined
      ) {
        lines.push(`  /\\ itemsLeft = 0`, `  /\\ itemsLeft' = itemsLeft`);
      } else {
        lines.push(`  /\\ UNCHANGED itemsLeft`);
      }
      lines.push(
        `  /\\ pc' = ${tlaString(toName)}`,
        `  /\\ aiCalls' = aiCalls + ${addAi}`,
      );

      if (rawTargets.length === 0) {
        lines.push(
          `  /\\ writes' = writes + ${addWrites}`,
          `  /\\ UNCHANGED <<writtenTargets, duplicateWrites>>`,
        );
      } else if (toState.idempotent === true) {
        lines.push(
          `  /\\ IF ${targetsLit} \\subseteq writtenTargets`,
          `     THEN /\\ writes' = writes`,
          `          /\\ UNCHANGED <<writtenTargets, duplicateWrites>>`,
          `     ELSE /\\ writes' = writes + ${addWrites}`,
          `          /\\ writtenTargets' = writtenTargets \\cup ${targetsLit}`,
          `          /\\ UNCHANGED duplicateWrites`,
        );
      } else {
        lines.push(
          `  /\\ writes' = writes + ${addWrites}`,
          `  /\\ writtenTargets' = writtenTargets \\cup ${targetsLit}`,
          `  /\\ duplicateWrites' = IF (${targetsLit} \\cap writtenTargets) # {} THEN duplicateWrites + 1 ELSE duplicateWrites`,
        );
      }

      lines.push(
        `  /\\ triggeredSelf' = ${triggersSelfExpr}`,
        `  /\\ outcome' = ${tlaString(nextOutcome)}`,
        `  /\\ UNCHANGED restarted`,
      );
      actionDefs.push(lines.join("\n"));
    }
  }

  const restartAction = [
    "RestartOrConcurrentTick ==",
    "  /\\ ~restarted",
    "  /\\ writtenTargets # {}",
    "  /\\ restarted' = TRUE",
    `  /\\ pc' = ${tlaString(graph.initial)}`,
    `  /\\ aiCalls' = ${initialAiCalls}`,
    `  /\\ writes' = ${initialWrites}`,
    `  /\\ itemsLeft' = MaxItems`,
    `  /\\ outcome' = ${tlaString(initialOutcome)}`,
    "  /\\ UNCHANGED <<writtenTargets, duplicateWrites, triggeredSelf>>",
  ].join("\n");

  const terminalStutter = [
    "TerminalStutter ==",
    `  /\\ pc \\in TerminalStates`,
    "  /\\ UNCHANGED vars",
  ].join("\n");

  const tla = [
    `---- MODULE ${moduleName} ----`,
    "EXTENDS Naturals, FiniteSets",
    "",
    "CONSTANTS MaxAiCalls, MaxWrites, MaxItems",
    "",
    "VARIABLES pc, aiCalls, writes, itemsLeft, writtenTargets, duplicateWrites, restarted, triggeredSelf, outcome",
    "",
    "vars == <<pc, aiCalls, writes, itemsLeft, writtenTargets, duplicateWrites, restarted, triggeredSelf, outcome>>",
    "",
    `TerminalStates == ${tlaSet(terminalStates)}`,
    "",
    "Init ==",
    `  /\\ pc = ${tlaString(graph.initial)}`,
    `  /\\ aiCalls = ${initialAiCalls}`,
    `  /\\ writes = ${initialWrites}`,
    `  /\\ itemsLeft = MaxItems`,
    `  /\\ writtenTargets = ${tlaSet(initialTargets)}`,
    `  /\\ duplicateWrites = 0`,
    `  /\\ restarted = FALSE`,
    `  /\\ triggeredSelf = ${initialTriggersSelf ? "TRUE" : "FALSE"}`,
    `  /\\ outcome = ${tlaString(initialOutcome)}`,
    "",
    ...actionDefs.map((def) => `${def}\n`),
    restartAction,
    "",
    terminalStutter,
    "",
    "Next ==",
    ...[...actionNames, "RestartOrConcurrentTick", "TerminalStutter"].map(
      (arm) => `  \\/ ${arm}`,
    ),
    "",
    "Spec == Init /\\ [][Next]_vars /\\ WF_vars(Next)",
    "",
    `BudgetUpperBounds == aiCalls <= MaxAiCalls /\\ writes <= MaxWrites`,
    `IdempotentWrites == duplicateWrites = 0`,
    `NoBlackHoleStates == pc \\in TerminalStates => outcome \\in {"done", "no_news", "blocked"}`,
    `NoSelfTriggerCycle == ~triggeredSelf`,
    `BoundedTermination == <>(outcome \\in {"done", "no_news", "blocked"})`,
    "",
    "====",
    "",
  ].join("\n");

  const cfg = [
    "SPECIFICATION Spec",
    "CONSTANTS",
    `  MaxAiCalls = ${budgets.maxAiCalls}`,
    `  MaxWrites = ${budgets.maxWrites}`,
    `  MaxItems = ${maxItems}`,
    "INVARIANTS",
    ...KNOWN_INVARIANTS.map((inv) => `  ${inv}`),
    "PROPERTIES",
    "  BoundedTermination",
    "",
  ].join("\n");

  return { tla, cfg, moduleName };
}

function buildDefaultCfg(
  tla: string,
  budgets: NormalizedRoutineScriptBudgets,
): string {
  const lines: string[] = [];
  if (/^\s*Spec\s*==/m.test(tla)) {
    lines.push("SPECIFICATION Spec");
  } else {
    lines.push("INIT Init", "NEXT Next");
  }

  const constants: string[] = [];
  if (/\bMaxAiCalls\b/.test(tla))
    constants.push(`  MaxAiCalls = ${budgets.maxAiCalls}`);
  if (/\bMaxWrites\b/.test(tla))
    constants.push(`  MaxWrites = ${budgets.maxWrites}`);
  if (/\bMaxItems\b/.test(tla))
    constants.push(`  MaxItems = ${DEFAULT_GRAPH_MAX_ITEMS}`);
  if (constants.length > 0) {
    lines.push("CONSTANTS", ...constants);
  }

  const invariants = KNOWN_INVARIANTS.filter((inv) =>
    new RegExp(`^\\s*${inv}\\s*==`, "m").test(tla),
  );
  if (invariants.length > 0) {
    lines.push("INVARIANTS", ...invariants.map((inv) => `  ${inv}`));
  }

  if (/^\s*BoundedTermination\s*==/m.test(tla)) {
    lines.push("PROPERTIES", "  BoundedTermination");
  }

  return `${lines.join("\n")}\n`;
}

function formatTraceState(
  state: Record<string, Value>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(state)) {
    out[key] = formatValue(val);
  }
  return out;
}

function mapTrace(
  trace: readonly TraceStep[] | undefined,
  loopStart: number | undefined,
): TlcCounterexampleStep[] | undefined {
  if (trace === undefined || trace.length === 0) return undefined;
  const steps: TlcCounterexampleStep[] = trace.map((step, index) => ({
    stateNumber: index + 1,
    action: step.action ?? "Initial predicate",
    variables: formatTraceState(step.state),
  }));
  if (loopStart !== undefined && loopStart >= 0 && loopStart < trace.length) {
    steps.push({
      stateNumber: steps.length + 1,
      action: `Back to state ${loopStart + 1}`,
      variables: formatTraceState(trace[loopStart]!.state),
    });
  }
  return steps;
}

/** Runs `tla` (`tla-ts`) model checking directly in-process in Bun. */
async function checkTlaSpec(input: {
  tla: string;
  cfg?: string | undefined;
  budgets: NormalizedRoutineScriptBudgets;
}): Promise<ScriptTlaResult> {
  const cfg = input.cfg ?? buildDefaultCfg(input.tla, input.budgets);
  try {
    const res = await check({
      source: input.tla,
      config: cfg,
    });
    if (res.status === "success") {
      return {
        ok: true,
        skipped: false,
        engine: "tlc",
        tla: input.tla,
        cfg,
        statesExplored: res.generatedStates,
        distinctStates: res.distinctStates,
      };
    }

    const violatedProperty =
      res.status === "deadlock"
        ? "NoBlackHoleStates"
        : (res.violation?.name ??
          (res.status === "liveness-violation"
            ? "BoundedTermination"
            : "TlaError"));
    const counterexample = mapTrace(
      res.violation?.trace ?? res.failure?.trace,
      res.violation?.loopStart,
    );
    const error =
      res.violation?.message ??
      res.failure?.message ??
      (res.status === "deadlock"
        ? "Deadlock reached: non-terminal state has no outgoing transition"
        : `${violatedProperty} violated (${res.status})`);

    return {
      ok: false,
      skipped: false,
      engine: "tlc",
      tla: input.tla,
      cfg,
      statesExplored: res.generatedStates,
      distinctStates: res.distinctStates,
      violatedProperty,
      error,
      ...(counterexample === undefined ? {} : { counterexample }),
    };
  } catch (error) {
    return {
      ok: false,
      skipped: false,
      engine: "tlc",
      tla: input.tla,
      cfg,
      statesExplored: 0,
      distinctStates: 0,
      violatedProperty: "TlaError",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Verifies Gate 1 TLA+/TLC requirements for a scripted routine. */
export async function verifyRoutineTla(input: {
  requiresTla: boolean;
  tlaSpec?: RoutineTlaSpec | undefined;
  workflowGraph?: RoutineWorkflowGraph | undefined;
  budgets: NormalizedRoutineScriptBudgets;
  triggerTarget?: string | undefined;
}): Promise<ScriptTlaResult> {
  if (
    !input.requiresTla &&
    input.tlaSpec === undefined &&
    input.workflowGraph === undefined
  ) {
    return {
      ok: true,
      skipped: true,
      engine: "skipped",
      statesExplored: 0,
      distinctStates: 0,
    };
  }

  if (input.tlaSpec === undefined && input.workflowGraph === undefined) {
    return {
      ok: false,
      skipped: false,
      engine: "skipped",
      statesExplored: 0,
      distinctStates: 0,
      error:
        "Script performs writes, AI calls, or loops and must provide `tlaSpec` or `workflowGraph` for Gate 1 verification.",
    };
  }

  if (input.tlaSpec !== undefined) {
    return await checkTlaSpec({
      tla: input.tlaSpec.tla,
      cfg: input.tlaSpec.cfg,
      budgets: input.budgets,
    });
  }

  const compiled = compileWorkflowGraphToTla(
    input.workflowGraph!,
    input.budgets,
    { triggerTarget: input.triggerTarget },
  );
  return await checkTlaSpec({
    tla: compiled.tla,
    cfg: compiled.cfg,
    budgets: input.budgets,
  });
}
