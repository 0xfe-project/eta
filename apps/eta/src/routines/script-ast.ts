/**
 * Gate 2: Static AST, import whitelist, write-permission, and budget audit for
 * Code-First `execution.mode = "script"` routines.
 *
 * Uses TypeScript's `ts.createSourceFile` AST + `Realm.parses()` to enforce
 * closed module imports (`eta:watch`, `eta:routine`, `eta:ai`), forbid dynamic
 * capability access or sandbox escapes, verify declared write permissions, and
 * normalize per-run budgets.
 */
import type {
  NormalizedRoutineScriptBudgets,
  RoutineScriptBudgets,
  RoutineScriptExecution,
  RoutineScriptWrite,
  ScriptAstAuditResult,
  ScriptAstIssue,
} from "@eta/client-contracts";
import { ROUTINE_SCRIPT_WRITES } from "@eta/client-contracts";
import * as ts from "typescript";

const ALLOWED_ROUTINE_IMPORTS: Record<string, readonly string[]> = {
  "eta:routine": ["routine"],
  "eta:ai": ["ai"],
  "eta:watch": ["github", "http", "board"],
};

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

const FORBIDDEN_GLOBALS = new Set([
  "eval",
  "Function",
  "require",
  "process",
  "Bun",
  "Deno",
  "window",
  "global",
  "Reflect",
  "Proxy",
]);

const ROUTINE_WRITE_MAP = new Map<string, RoutineScriptWrite>([
  ["tasks.comment", "tasks.comment"],
  ["tasks.update", "tasks.update"],
  ["conversations.post", "conversations.post"],
  ["artifacts.publish", "artifacts.publish"],
]);

const AI_METHODS = new Set(["ask", "plan", "delegate"]);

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

function locOf(
  sf: ts.SourceFile,
  node: ts.Node,
): { line: number; column: number } {
  const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return { line: pos.line + 1, column: pos.character + 1 };
}

function hasExportModifier(node: ts.Node): boolean {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

function isPropertyNameOrDecl(node: ts.Identifier): boolean {
  const p = node.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === node) return true;
  if (ts.isPropertyAssignment(p) && p.name === node) return true;
  if (ts.isMethodDeclaration(p) && p.name === node) return true;
  if (ts.isBindingElement(p) && p.propertyName === node) return true;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) return true;
  return false;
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
  if (typeof script !== "string" || script.trim() === "") {
    issues.push({
      code: "syntax",
      message: "script must be a non-empty ESM source string",
      line: 1,
      column: 1,
    });
    return {
      ok: false,
      imports: [],
      declaredWrites,
      detectedWrites: [],
      detectedAiCalls: 0,
      detectedLoops: 0,
      hasCheck: false,
      hasRun: false,
      requiresTla: declaredWrites.length > 0,
      budgets,
      issues,
    };
  }

  if (encoder.encode(script).byteLength > MAX_ROUTINE_SCRIPT_BYTES) {
    issues.push({
      code: "size_limit",
      message: `script exceeds ${MAX_ROUTINE_SCRIPT_BYTES} bytes`,
      line: 1,
      column: 1,
    });
  }

  const sf = ts.createSourceFile(
    "routine.mjs",
    script,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const parseDiags =
    (sf as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] })
      .parseDiagnostics ?? [];
  const parses = parseDiags.length === 0;
  if (!parses) {
    const first = parseDiags[0]!;
    const loc =
      first.start !== undefined
        ? sf.getLineAndCharacterOfPosition(first.start)
        : { line: 0, character: 0 };
    issues.push({
      code: "syntax",
      message: `script failed ESM syntax check: ${ts.flattenDiagnosticMessageText(first.messageText, " ")}`,
      line: loc.line + 1,
      column: loc.character + 1,
    });
  }

  const imports: string[] = [];
  const seenImports = new Set<string>();
  const detectedWrites: ScriptAstAuditResult["detectedWrites"] = [];
  const routineRoots = new Set<string>();
  const aiRoots = new Set<string>();
  const subCapRoots = new Map<string, string>();
  const writeFnRoots = new Map<string, RoutineScriptWrite>();
  const aiFnRoots = new Map<string, string>();
  let detectedAiCalls = 0;
  let detectedLoops = 0;
  let hasCheck = false;
  let hasRun = false;

  const addImport = (
    specifier: string,
    loc: { line: number; column: number },
  ) => {
    if (!seenImports.has(specifier)) {
      seenImports.add(specifier);
      imports.push(specifier);
    }
    if (!Object.hasOwn(ALLOWED_ROUTINE_IMPORTS, specifier)) {
      issues.push({
        code: "forbidden_import",
        specifier,
        ...loc,
        message: `import "${specifier}" is not allowed in scripted routines (allowed: ${Object.keys(ALLOWED_ROUTINE_IMPORTS).join(", ")})`,
      });
    }
  };

  const recordWrite = (
    perm: RoutineScriptWrite,
    inCheck: boolean,
    loc: { line: number; column: number },
  ) => {
    detectedWrites.push({ permission: perm, ...loc });
    if (inCheck) {
      issues.push({
        code: "check_side_effect",
        ...loc,
        message: `check(ctx) must be read-only and cannot call ${perm}`,
      });
    } else if (!declaredSet.has(perm)) {
      issues.push({
        code: "undeclared_write",
        ...loc,
        message: `script calls ${perm} without declaring "${perm}" in execution.writes`,
      });
    }
  };

  const recordAiCall = (
    method: string,
    inCheck: boolean,
    loc: { line: number; column: number },
  ) => {
    detectedAiCalls += 1;
    if (inCheck) {
      issues.push({
        code: "check_side_effect",
        ...loc,
        message: `check(ctx) must be read-only and cannot call ai.${method}`,
      });
    }
  };

  const visit = (node: ts.Node, inCheck: boolean): void => {
    // 1. Static imports & allowed named bindings
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const spec = node.moduleSpecifier.text;
      const loc = locOf(sf, node);
      addImport(spec, loc);
      const allowedNames = ALLOWED_ROUTINE_IMPORTS[spec];
      const clause = node.importClause;
      if (clause !== undefined && allowedNames !== undefined) {
        if (clause.name !== undefined) {
          issues.push({
            code: "forbidden_import_name",
            specifier: spec,
            ...locOf(sf, clause.name),
            message: `default import from "${spec}" is not allowed; use named import { ${allowedNames.join(", ")} }`,
          });
        }
        const nb = clause.namedBindings;
        if (nb !== undefined && ts.isNamedImports(nb)) {
          for (const el of nb.elements) {
            const imported = (el.propertyName ?? el.name).text;
            const local = el.name.text;
            if (!allowedNames.includes(imported)) {
              issues.push({
                code: "forbidden_import_name",
                specifier: spec,
                ...locOf(sf, el),
                message: `"${imported}" is not exported by "${spec}" (allowed: ${allowedNames.join(", ")})`,
              });
            } else if (spec === "eta:routine" && imported === "routine") {
              routineRoots.add(local);
            } else if (spec === "eta:ai" && imported === "ai") {
              aiRoots.add(local);
            }
          }
        }
      }
      return;
    }

    // 2. Exports (check / run / default)
    if (ts.isFunctionDeclaration(node) && hasExportModifier(node)) {
      if (node.name?.text === "check") hasCheck = true;
      if (node.name?.text === "run") hasRun = true;
    } else if (ts.isVariableStatement(node) && hasExportModifier(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          if (decl.name.text === "check") hasCheck = true;
          if (decl.name.text === "run") hasRun = true;
        }
      }
    } else if (ts.isExportAssignment(node)) {
      hasRun = true;
    } else if (
      ts.isExportDeclaration(node) &&
      node.exportClause !== undefined &&
      ts.isNamedExports(node.exportClause)
    ) {
      for (const el of node.exportClause.elements) {
        const exported = el.name.text;
        if (exported === "check") hasCheck = true;
        if (exported === "run" || exported === "default") hasRun = true;
      }
    }

    // 3. Track capability aliasing (e.g. const t = routine.tasks; const { ask } = ai)
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const init = node.initializer;
      if (ts.isIdentifier(node.name)) {
        const local = node.name.text;
        if (ts.isIdentifier(init)) {
          if (routineRoots.has(init.text)) routineRoots.add(local);
          if (aiRoots.has(init.text)) aiRoots.add(local);
        } else if (
          ts.isPropertyAccessExpression(init) &&
          ts.isIdentifier(init.expression)
        ) {
          const obj = init.expression.text;
          const prop = init.name.text;
          if (routineRoots.has(obj)) subCapRoots.set(local, prop);
          else if (aiRoots.has(obj) && AI_METHODS.has(prop)) {
            aiFnRoots.set(local, prop);
          } else if (subCapRoots.has(obj)) {
            const write = ROUTINE_WRITE_MAP.get(
              `${subCapRoots.get(obj)}.${prop}`,
            );
            if (write !== undefined) writeFnRoots.set(local, write);
          }
        }
      } else if (
        ts.isObjectBindingPattern(node.name) &&
        ts.isIdentifier(init)
      ) {
        const obj = init.text;
        for (const el of node.name.elements) {
          if (!ts.isIdentifier(el.name)) continue;
          const prop = (
            el.propertyName && ts.isIdentifier(el.propertyName)
              ? el.propertyName
              : el.name
          ).text;
          const local = el.name.text;
          if (routineRoots.has(obj)) subCapRoots.set(local, prop);
          else if (aiRoots.has(obj) && AI_METHODS.has(prop)) {
            aiFnRoots.set(local, prop);
          } else if (subCapRoots.has(obj)) {
            const write = ROUTINE_WRITE_MAP.get(
              `${subCapRoots.get(obj)}.${prop}`,
            );
            if (write !== undefined) writeFnRoots.set(local, write);
          }
        }
      }
    }

    // 4. Dynamic import() and import.meta
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const arg = node.arguments[0];
      if (arg !== undefined && ts.isStringLiteral(arg)) {
        addImport(arg.text, locOf(sf, node));
      } else {
        issues.push({
          code: "forbidden_escape",
          ...locOf(sf, node),
          message: "dynamic import() with non-literal specifier is not allowed",
        });
      }
    } else if (ts.isMetaProperty(node)) {
      issues.push({
        code: "forbidden_escape",
        ...locOf(sf, node),
        message: "import.meta is not allowed in scripted routines",
      });
    } else if (ts.isWithStatement(node)) {
      issues.push({
        code: "forbidden_escape",
        ...locOf(sf, node),
        message: "with statement is not allowed in scripted routines",
      });
    }

    // 5. Forbidden globals
    if (
      ts.isIdentifier(node) &&
      FORBIDDEN_GLOBALS.has(node.text) &&
      !isPropertyNameOrDecl(node)
    ) {
      issues.push({
        code: "forbidden_escape",
        ...locOf(sf, node),
        message: `forbidden global or escape "${node.text}" is not allowed in scripted routines`,
      });
    }

    // 6. Loops
    if (
      ts.isForStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node)
    ) {
      detectedLoops += 1;
    }

    // 7. Dynamic bracket access on capabilities
    if (ts.isElementAccessExpression(node)) {
      const target = node.expression;
      const isCap =
        (ts.isIdentifier(target) &&
          (routineRoots.has(target.text) ||
            aiRoots.has(target.text) ||
            subCapRoots.has(target.text))) ||
        (ts.isPropertyAccessExpression(target) &&
          ts.isIdentifier(target.expression) &&
          routineRoots.has(target.expression.text));
      if (isCap) {
        issues.push({
          code: "dynamic_capability_access",
          ...locOf(sf, node),
          message:
            "dynamic bracket property access on capability is not allowed",
        });
      }
    }

    // 8. Capability calls (routine.tasks.comment, ai.ask, aliased calls, check side effects)
    if (ts.isPropertyAccessExpression(node)) {
      const loc = locOf(sf, node.name);
      if (ts.isIdentifier(node.expression)) {
        const obj = node.expression.text;
        const prop = node.name.text;
        if (aiRoots.has(obj) && AI_METHODS.has(prop)) {
          recordAiCall(prop, inCheck, loc);
        } else if (
          routineRoots.has(obj) &&
          (prop === "report" || prop === "noNews" || prop === "handoff") &&
          inCheck
        ) {
          issues.push({
            code: "check_side_effect",
            ...loc,
            message: `check(ctx) must be read-only and cannot call routine.${prop}`,
          });
        } else if (subCapRoots.has(obj)) {
          const write = ROUTINE_WRITE_MAP.get(
            `${subCapRoots.get(obj)}.${prop}`,
          );
          if (write !== undefined) recordWrite(write, inCheck, loc);
        }
      } else if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        routineRoots.has(node.expression.expression.text)
      ) {
        const sub = node.expression.name.text;
        const write = ROUTINE_WRITE_MAP.get(`${sub}.${node.name.text}`);
        if (write !== undefined) recordWrite(write, inCheck, loc);
      }
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const fn = node.expression.text;
      const loc = locOf(sf, node.expression);
      const aliasedWrite = writeFnRoots.get(fn);
      if (aliasedWrite !== undefined) recordWrite(aliasedWrite, inCheck, loc);
      const aliasedAi = aiFnRoots.get(fn);
      if (aliasedAi !== undefined) recordAiCall(aliasedAi, inCheck, loc);
    }

    const nextInCheck =
      inCheck ||
      (ts.isFunctionDeclaration(node) &&
        hasExportModifier(node) &&
        node.name?.text === "check") ||
      (ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === "check" &&
        ts.isVariableStatement(node.parent.parent) &&
        hasExportModifier(node.parent.parent));

    ts.forEachChild(node, (child) => visit(child, nextInCheck));
  };

  visit(sf, false);

  if (parses && !hasRun) {
    issues.push({
      code: "missing_run_export",
      line: 1,
      column: 1,
      message: "scripted routine must export a run(ctx) (or default) function",
    });
  }

  if (detectedWrites.length > 0 && budgets.maxWrites === 0) {
    issues.push({
      code: "budget_out_of_range",
      message:
        "budgets.maxWrites cannot be 0 when script performs write operations",
    });
  }
  if (detectedAiCalls > 0 && budgets.maxAiCalls === 0) {
    issues.push({
      code: "budget_out_of_range",
      message: "budgets.maxAiCalls cannot be 0 when script performs AI calls",
    });
  }

  return {
    ok: issues.length === 0,
    imports,
    declaredWrites,
    detectedWrites,
    detectedAiCalls,
    detectedLoops,
    hasCheck,
    hasRun,
    requiresTla:
      detectedWrites.length > 0 ||
      declaredWrites.length > 0 ||
      detectedLoops > 0 ||
      detectedAiCalls > 0,
    budgets,
    issues,
  };
}
