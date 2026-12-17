/**
 * Gate 2: Pre-execution validation for Code-First `execution.mode = "script"` routines.
 *
 * Mirrors `validateWatchScript` in `watches/realm.ts`: parses the ESM source in a
 * fresh `Realm` via `vm.SourceTextModule` to validate syntax and check static imports
 * against `ALLOWED_ROUTINE_IMPORTS`, normalizes budgets, and validates `writes`.
 * Runtime capability enforcement (undeclared writes, read-only `check()`, closed
 * module mounts, isolated globals) is handled directly by `Realm` in `script-realm.ts`.
 */
import type {
  NormalizedRoutineScriptBudgets,
  RoutineScriptBudgets,
  RoutineScriptExecution,
  RoutineScriptWrite,
  ScriptAstAuditResult,
  ScriptAstIssue,
} from "@eta/client-contracts";
import * as vm from "node:vm";
import { ROUTINE_SCRIPT_WRITES } from "@eta/client-contracts";
import { Realm } from "@eta/harness";

const ALLOWED_ROUTINE_IMPORTS = new Set(["eta:watch", "eta:routine", "eta:ai"]);

const DEFAULT_SCRIPT_MAX_AI_CALLS = 10;
const HARD_MAX_AI_CALLS = 50;
const DEFAULT_SCRIPT_MAX_WRITES = 20;
const HARD_MAX_WRITES = 100;
const DEFAULT_SCRIPT_MAX_DURATION_MS = 5 * 60_000;
const HARD_MAX_DURATION_MS = 15 * 60_000;
const MIN_SCRIPT_DURATION_MS = 1_000;
const MAX_ROUTINE_SCRIPT_BYTES = 128 * 1024;

const VALID_WRITES = new Set<string>(ROUTINE_SCRIPT_WRITES);
const encoder = new TextEncoder();

export function normalizeScriptBudgets(raw: RoutineScriptBudgets | undefined): {
  budgets: NormalizedRoutineScriptBudgets;
  issues: ScriptAstIssue[];
} {
  const issues: ScriptAstIssue[] = [];
  let maxAiCalls = DEFAULT_SCRIPT_MAX_AI_CALLS;
  let maxWrites = DEFAULT_SCRIPT_MAX_WRITES;
  let maxDurationMs = DEFAULT_SCRIPT_MAX_DURATION_MS;

  const checkInt = (
    val: unknown,
    name: string,
    min: number,
    max: number,
    fallback: number,
  ): number => {
    if (val === undefined) return fallback;
    if (
      typeof val !== "number" ||
      !Number.isInteger(val) ||
      val < min ||
      val > max
    ) {
      issues.push({
        code: "budget_out_of_range",
        message: `budgets.${name} must be an integer between ${min} and ${max}`,
      });
      return fallback;
    }
    return val;
  };

  if (raw !== undefined) {
    maxAiCalls = checkInt(
      raw.maxAiCalls,
      "maxAiCalls",
      0,
      HARD_MAX_AI_CALLS,
      DEFAULT_SCRIPT_MAX_AI_CALLS,
    );
    maxWrites = checkInt(
      raw.maxWrites,
      "maxWrites",
      0,
      HARD_MAX_WRITES,
      DEFAULT_SCRIPT_MAX_WRITES,
    );
    maxDurationMs = checkInt(
      raw.maxDurationMs,
      "maxDurationMs",
      MIN_SCRIPT_DURATION_MS,
      HARD_MAX_DURATION_MS,
      DEFAULT_SCRIPT_MAX_DURATION_MS,
    );
  }

  return { budgets: { maxAiCalls, maxWrites, maxDurationMs }, issues };
}

export function auditRoutineScript(
  execution: RoutineScriptExecution,
): ScriptAstAuditResult {
  const issues: ScriptAstIssue[] = [];
  const { budgets, issues: budgetIssues } = normalizeScriptBudgets(
    execution.budgets,
  );
  issues.push(...budgetIssues);

  const declaredWrites: RoutineScriptWrite[] = [];
  const declaredSet = new Set<RoutineScriptWrite>();
  for (const rawPerm of execution.writes ?? []) {
    if (!VALID_WRITES.has(rawPerm)) {
      issues.push({
        code: "unknown_write_permission",
        message: `unknown write permission "${rawPerm}"; allowed: ${ROUTINE_SCRIPT_WRITES.join(", ")}`,
      });
    } else if (!declaredSet.has(rawPerm)) {
      declaredSet.add(rawPerm);
      declaredWrites.push(rawPerm);
    }
  }

  const script = execution.script;
  const imports: string[] = [];
  if (typeof script !== "string" || script.trim() === "") {
    issues.push({
      code: "syntax",
      message: "script must be a non-empty ESM source string",
      line: 1,
      column: 1,
    });
  } else {
    if (encoder.encode(script).byteLength > MAX_ROUTINE_SCRIPT_BYTES) {
      issues.push({
        code: "size_limit",
        message: `script exceeds ${MAX_ROUTINE_SCRIPT_BYTES} bytes`,
        line: 1,
        column: 1,
      });
    }
    const parser = new Realm({ name: "routine-parse", onConsole: () => {} });
    try {
      const mod = new vm.SourceTextModule(script, {
        context: parser.context,
        identifier: "routine-user.mjs",
      });
      for (const specifier of mod.dependencySpecifiers) {
        if (!imports.includes(specifier)) imports.push(specifier);
        if (!ALLOWED_ROUTINE_IMPORTS.has(specifier)) {
          issues.push({
            code: "forbidden_import",
            specifier,
            line: 1,
            column: 1,
            message: `import "${specifier}" is not allowed in scripted routines (allowed: ${[...ALLOWED_ROUTINE_IMPORTS].join(", ")})`,
          });
        }
      }
    } catch (error) {
      issues.push({
        code: "syntax",
        message: `script failed ESM syntax check: ${error instanceof Error ? error.message : String(error)}`,
        line: 1,
        column: 1,
      });
    } finally {
      parser.kill();
    }
  }

  return {
    ok: issues.length === 0,
    imports,
    declaredWrites,
    detectedWrites: [],
    detectedAiCalls: 0,
    detectedLoops: 0,
    hasCheck: true,
    hasRun: true,
    requiresTla: declaredWrites.length > 0,
    budgets,
    issues,
  };
}
