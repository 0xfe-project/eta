/**
 * Gate 2: Pre-execution validation for Code-First `execution.mode = "script"` routines.
 *
 * Parses the ESM source with `acorn` (pure JS, zero native FFI overhead, clean single-binary
 * bundling across macOS/Linux/Windows) and walks the real ESTree AST to check imports, exports
 * (`hasCheck`, `hasRun`), forbidden `"eta"` imports, static escape hatches (`eval`, `Function`,
 * `process`, `Bun`, `Deno`, `require`, `with`, dynamic `import()`), capability writes
 * (`detectedWrites` vs `execution.writes`), dynamic capability access, `check()` purity, AI call
 * counts, loops, and an extracted `RoutineWorkflowGraph` for opt-in Gate 1 verification.
 */
import type {
  NormalizedRoutineScriptBudgets,
  RoutineScriptBudgets,
  RoutineScriptExecution,
  RoutineScriptWrite,
  RoutineWorkflowGraph,
  RoutineWorkflowState,
  ScriptAstAuditResult,
  ScriptAstIssue,
} from "@eta/client-contracts";
import type * as acorn from "acorn";
import { ROUTINE_SCRIPT_WRITES } from "@eta/client-contracts";
import { parse } from "acorn";

const ALLOWED_ROUTINE_IMPORTS = new Set(["eta:watch", "eta:routine", "eta:ai"]);

const DEFAULT_SCRIPT_MAX_AI_CALLS = 10;
const HARD_MAX_AI_CALLS = 50;
const DEFAULT_SCRIPT_MAX_WRITES = 20;
const HARD_MAX_WRITES = 100;
const DEFAULT_SCRIPT_MAX_DURATION_MS = 5 * 60_000;
const HARD_MAX_DURATION_MS = 15 * 60_000;
const MIN_SCRIPT_DURATION_MS = 1_000;
const MAX_ROUTINE_SCRIPT_BYTES = 128 * 1024;
const DEFAULT_EXTRACTED_MAX_ITEMS = 3;

const VALID_WRITES = new Set<string>(ROUTINE_SCRIPT_WRITES);
const encoder = new TextEncoder();

const ROUTINE_WRITE_METHODS = new Map<string, RoutineScriptWrite>([
  ["tasks.comment", "tasks.comment"],
  ["tasks.update", "tasks.update"],
  ["conversations.post", "conversations.post"],
  ["artifacts.publish", "artifacts.publish"],
]);
const ROUTINE_SUB_NAMESPACES = new Set(["tasks", "conversations", "artifacts"]);
const ROUTINE_CHECK_FORBIDDEN = new Set(["report", "noNews", "handoff"]);
const AI_METHODS = new Set(["ask", "plan", "delegate", "agent"]);
const FORBIDDEN_GLOBALS = new Set(["process", "Bun", "Deno", "require"]);
const FORBIDDEN_CALL_GLOBALS = new Set(["eval", "Function"]);

const SKIP_KEYS = new Set([
  "loc",
  "range",
  "start",
  "end",
  "type",
  "raw",
  "regex",
  "bigint",
  "value",
]);

interface Loc {
  line: number;
  column: number;
}

/** Convert acorn's 1-based line / 0-based column position into 1-based line & column. */
function locOf(node: acorn.AnyNode | null | undefined): Loc {
  const start = node?.loc?.start;
  return start === undefined
    ? { line: 1, column: 1 }
    : { line: start.line, column: start.column + 1 };
}

function isAstNode(value: unknown): value is acorn.AnyNode {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof (value as { type: unknown }).type === "string"
  );
}

function isFunctionNode(
  node: acorn.AnyNode | null | undefined,
): node is
  | acorn.FunctionDeclaration
  | acorn.FunctionExpression
  | acorn.ArrowFunctionExpression {
  return (
    node !== null &&
    node !== undefined &&
    (node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression")
  );
}

function isLoopNode(node: acorn.AnyNode): boolean {
  return (
    node.type === "ForStatement" ||
    node.type === "ForInStatement" ||
    node.type === "ForOfStatement" ||
    node.type === "WhileStatement" ||
    node.type === "DoWhileStatement"
  );
}

function unwrapChain(node: acorn.AnyNode): acorn.AnyNode {
  return node.type === "ChainExpression" ? node.expression : node;
}

function moduleExportName(node: acorn.Identifier | acorn.Literal): string {
  return node.type === "Identifier" ? node.name : String(node.value);
}

function staticPropName(member: acorn.MemberExpression): string | undefined {
  if (!member.computed && member.property.type === "Identifier") {
    return member.property.name;
  }
  if (
    member.computed &&
    member.property.type === "Literal" &&
    typeof member.property.value === "string"
  ) {
    return member.property.value;
  }
  return undefined;
}

function staticKeyName(
  prop: acorn.Property | acorn.AssignmentProperty,
): string | undefined {
  if (!prop.computed && prop.key.type === "Identifier") return prop.key.name;
  if (prop.key.type === "Literal" && typeof prop.key.value === "string") {
    return prop.key.value;
  }
  return undefined;
}

function collectPatternNames(
  pattern: acorn.AnyNode | null | undefined,
  out: Set<string>,
): void {
  if (pattern === null || pattern === undefined) return;
  switch (pattern.type) {
    case "Identifier":
      out.add(pattern.name);
      break;
    case "ObjectPattern":
      for (const prop of pattern.properties) {
        if (prop.type === "RestElement") {
          collectPatternNames(prop.argument, out);
        } else {
          collectPatternNames(prop.value, out);
        }
      }
      break;
    case "ArrayPattern":
      for (const el of pattern.elements) {
        if (el !== null) collectPatternNames(el, out);
      }
      break;
    case "AssignmentPattern":
      collectPatternNames(pattern.left, out);
      break;
    case "RestElement":
      collectPatternNames(pattern.argument, out);
      break;
    default:
      break;
  }
}

function collectChildNodes(node: acorn.AnyNode): acorn.AnyNode[] {
  const children: acorn.AnyNode[] = [];
  for (const [key, val] of Object.entries(node)) {
    if (SKIP_KEYS.has(key) || val === null || val === undefined) continue;
    if (Array.isArray(val)) {
      for (const item of val) {
        if (isAstNode(item)) children.push(item);
      }
    } else if (isAstNode(val)) {
      children.push(val);
    }
  }
  return children;
}

function sanitizeStateSegment(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "")
    .slice(0, 24);
  return cleaned === "" ? "step" : cleaned;
}

interface AliasState {
  routineRoots: Set<string>;
  aiRoots: Set<string>;
  routineModuleNamespaces: Set<string>;
  aiModuleNamespaces: Set<string>;
  routineSubAliases: Map<string, string>;
  aiMethodAliases: Map<string, string>;
  writeMethodAliases: Map<string, RoutineScriptWrite>;
  routineCheckForbiddenAliases: Set<string>;
  routineStepAliases: Set<string>;
}

type ObjectRefKind =
  | { kind: "routine" }
  | { kind: "ai" }
  | { kind: "routine_sub"; sub: string };

function resolveObjectRef(
  rawNode: acorn.AnyNode,
  aliases: AliasState,
): ObjectRefKind | undefined {
  const node = unwrapChain(rawNode);
  if (node.type === "Identifier") {
    if (aliases.routineRoots.has(node.name)) return { kind: "routine" };
    if (aliases.aiRoots.has(node.name)) return { kind: "ai" };
    const sub = aliases.routineSubAliases.get(node.name);
    if (sub !== undefined) return { kind: "routine_sub", sub };
    return undefined;
  }
  if (node.type === "MemberExpression") {
    const prop = staticPropName(node);
    if (prop === undefined) return undefined;
    const obj = unwrapChain(node.object);
    if (obj.type === "Identifier") {
      if (aliases.routineModuleNamespaces.has(obj.name) && prop === "routine") {
        return { kind: "routine" };
      }
      if (aliases.aiModuleNamespaces.has(obj.name) && prop === "ai") {
        return { kind: "ai" };
      }
    }
    const parentRef = resolveObjectRef(obj, aliases);
    if (parentRef?.kind === "routine" && ROUTINE_SUB_NAMESPACES.has(prop)) {
      return { kind: "routine_sub", sub: prop };
    }
  }
  return undefined;
}

type ResolvedCall =
  | {
      kind: "write";
      permission: RoutineScriptWrite;
      locNode: acorn.AnyNode;
    }
  | {
      kind: "ai";
      method: string;
      locNode: acorn.AnyNode;
    }
  | {
      kind: "routine_check_forbidden";
      method: string;
      locNode: acorn.AnyNode;
    }
  | {
      kind: "routine_step";
      locNode: acorn.AnyNode;
    }
  | {
      kind: "routine_skip_or_no_news";
      locNode: acorn.AnyNode;
    };

function resolveCallTarget(
  rawCallee: acorn.AnyNode,
  aliases: AliasState,
): ResolvedCall | undefined {
  const callee = unwrapChain(rawCallee);
  if (callee.type === "Identifier") {
    const writePerm = aliases.writeMethodAliases.get(callee.name);
    if (writePerm !== undefined) {
      return { kind: "write", permission: writePerm, locNode: callee };
    }
    const aiMethod = aliases.aiMethodAliases.get(callee.name);
    if (aiMethod !== undefined) {
      return { kind: "ai", method: aiMethod, locNode: callee };
    }
    if (aliases.routineCheckForbiddenAliases.has(callee.name)) {
      return {
        kind: "routine_check_forbidden",
        method: callee.name,
        locNode: callee,
      };
    }
    if (aliases.routineStepAliases.has(callee.name)) {
      return { kind: "routine_step", locNode: callee };
    }
    return undefined;
  }
  if (callee.type !== "MemberExpression") return undefined;
  const method = staticPropName(callee);
  if (method === undefined) return undefined;
  const objRef = resolveObjectRef(callee.object, aliases);
  if (objRef === undefined) return undefined;
  if (objRef.kind === "routine_sub") {
    const perm = ROUTINE_WRITE_METHODS.get(`${objRef.sub}.${method}`);
    if (perm !== undefined) {
      return { kind: "write", permission: perm, locNode: callee.property };
    }
    return undefined;
  }
  if (objRef.kind === "ai" && AI_METHODS.has(method)) {
    return { kind: "ai", method, locNode: callee.property };
  }
  if (objRef.kind === "routine") {
    if (method === "step") {
      return { kind: "routine_step", locNode: callee.property };
    }
    if (method === "skip" || method === "noNews") {
      return { kind: "routine_skip_or_no_news", locNode: callee.property };
    }
    if (ROUTINE_CHECK_FORBIDDEN.has(method)) {
      return {
        kind: "routine_check_forbidden",
        method,
        locNode: callee.property,
      };
    }
  }
  return undefined;
}

function registerAliases(
  decl: acorn.VariableDeclarator,
  aliases: AliasState,
): void {
  if (decl.init === null || decl.init === undefined) return;
  const initRef = resolveObjectRef(decl.init, aliases);
  if (initRef === undefined) return;
  if (decl.id.type === "Identifier") {
    if (initRef.kind === "routine") aliases.routineRoots.add(decl.id.name);
    else if (initRef.kind === "ai") aliases.aiRoots.add(decl.id.name);
    else aliases.routineSubAliases.set(decl.id.name, initRef.sub);
    return;
  }
  if (decl.id.type !== "ObjectPattern") return;
  for (const prop of decl.id.properties) {
    if (prop.type !== "Property") continue;
    const key = staticKeyName(prop);
    const localNode =
      prop.value.type === "AssignmentPattern" ? prop.value.left : prop.value;
    if (key === undefined || localNode.type !== "Identifier") continue;
    const localName = localNode.name;
    if (initRef.kind === "routine") {
      if (ROUTINE_SUB_NAMESPACES.has(key)) {
        aliases.routineSubAliases.set(localName, key);
      }
      if (ROUTINE_CHECK_FORBIDDEN.has(key)) {
        aliases.routineCheckForbiddenAliases.add(localName);
      }
      if (key === "step") {
        aliases.routineStepAliases.add(localName);
      }
    } else if (initRef.kind === "routine_sub") {
      const perm = ROUTINE_WRITE_METHODS.get(`${initRef.sub}.${key}`);
      if (perm !== undefined) aliases.writeMethodAliases.set(localName, perm);
    } else if (AI_METHODS.has(key)) {
      aliases.aiMethodAliases.set(localName, key);
    }
  }
}

interface ExtractedStep {
  name: string;
  inLoop: boolean;
  aiCalls: number;
  writes: number;
  mutates: string[];
  idempotent: boolean;
}

function hasObjectOptionKey(
  arg: acorn.AnyNode | undefined,
  key: string,
): boolean {
  if (arg === undefined || arg.type !== "ObjectExpression") return false;
  return arg.properties.some(
    (prop) => prop.type === "Property" && staticKeyName(prop) === key,
  );
}

function scanEffectsInSubtree(
  root: acorn.AnyNode,
  aliases: AliasState,
): { aiCalls: number; writes: number; mutates: string[]; hasSkip: boolean } {
  let aiCalls = 0;
  let writes = 0;
  const mutates: string[] = [];
  const seenMutates = new Set<string>();
  let hasSkip = false;

  const walk = (node: acorn.AnyNode): void => {
    if (node.type === "CallExpression") {
      const target = resolveCallTarget(node.callee, aliases);
      if (target?.kind === "ai") {
        aiCalls += 1;
        if (target.method === "delegate") {
          writes += 1;
          if (!seenMutates.has("ai.delegate")) {
            seenMutates.add("ai.delegate");
            mutates.push("ai.delegate");
          }
        }
      } else if (target?.kind === "write") {
        writes += 1;
        if (!seenMutates.has(target.permission)) {
          seenMutates.add(target.permission);
          mutates.push(target.permission);
        }
      } else if (target?.kind === "routine_skip_or_no_news") {
        hasSkip = true;
      }
    } else if (
      node.type === "Property" &&
      staticKeyName(node) === "when" &&
      node.value !== undefined
    ) {
      hasSkip = true;
    }
    for (const child of collectChildNodes(node)) walk(child);
  };

  walk(root);
  return { aiCalls, writes, mutates, hasSkip };
}

function extractWorkflowGraph(
  runBodyNodes: readonly acorn.AnyNode[],
  aliases: AliasState,
  hasCheck: boolean,
  budgets: NormalizedRoutineScriptBudgets,
): RoutineWorkflowGraph {
  const extractedSteps: ExtractedStep[] = [];
  const usedNames = new Set<string>(["check", "done", "no_news", "run"]);
  let hasSkipOrNoNews = hasCheck;

  const uniqueStateName = (base: string): string => {
    const cleaned = sanitizeStateSegment(base);
    let candidate = cleaned;
    let suffix = 2;
    while (usedNames.has(candidate)) {
      candidate = `${cleaned}_${suffix}`;
      suffix += 1;
    }
    usedNames.add(candidate);
    return candidate;
  };

  const walkRun = (node: acorn.AnyNode, inLoop: boolean): void => {
    const nextInLoop = inLoop || isLoopNode(node);
    if (node.type === "CallExpression") {
      const target = resolveCallTarget(node.callee, aliases);
      if (target?.kind === "routine_skip_or_no_news") {
        hasSkipOrNoNews = true;
      } else if (target?.kind === "routine_step") {
        const titleArg = node.arguments[0];
        const rawTitle =
          titleArg?.type === "Literal" && typeof titleArg.value === "string"
            ? titleArg.value
            : `step_${extractedSteps.length + 1}`;
        const secondArg = node.arguments[1];
        const thirdArg = node.arguments[2];
        const optsArg =
          secondArg?.type === "ObjectExpression" ? secondArg : undefined;
        const callbackArg = isFunctionNode(secondArg)
          ? secondArg
          : isFunctionNode(thirdArg)
            ? thirdArg
            : undefined;
        const effects =
          callbackArg === undefined
            ? { aiCalls: 0, writes: 0, mutates: [], hasSkip: false }
            : scanEffectsInSubtree(callbackArg.body, aliases);
        if (effects.hasSkip || hasObjectOptionKey(optsArg, "when")) {
          hasSkipOrNoNews = true;
        }
        extractedSteps.push({
          name: uniqueStateName(
            `step_${extractedSteps.length + 1}_${rawTitle}`,
          ),
          inLoop: nextInLoop,
          aiCalls: effects.aiCalls,
          writes: effects.writes,
          mutates: effects.mutates,
          idempotent: hasObjectOptionKey(optsArg, "idempotencyKey"),
        });
        return;
      } else if (target?.kind === "ai" && target.method === "agent") {
        const optsArg = node.arguments[1];
        if (hasObjectOptionKey(optsArg, "when")) hasSkipOrNoNews = true;
        let label = `agent_${extractedSteps.length + 1}`;
        if (optsArg?.type === "ObjectExpression") {
          for (const prop of optsArg.properties) {
            if (
              prop.type === "Property" &&
              staticKeyName(prop) === "title" &&
              prop.value.type === "Literal" &&
              typeof prop.value.value === "string"
            ) {
              label = prop.value.value;
              break;
            }
          }
        }
        extractedSteps.push({
          name: uniqueStateName(`step_${extractedSteps.length + 1}_${label}`),
          inLoop: nextInLoop,
          aiCalls: 1,
          writes: 0,
          mutates: [],
          idempotent: hasObjectOptionKey(optsArg, "idempotencyKey"),
        });
        return;
      }
    }
    for (const child of collectChildNodes(node)) walkRun(child, nextInLoop);
  };

  for (const bodyNode of runBodyNodes) walkRun(bodyNode, false);

  const states: Record<string, RoutineWorkflowState> = {};
  let firstRunState: string;
  let maxItems: number | undefined;

  if (extractedSteps.length === 0) {
    let totalAiCalls = 0;
    let totalWrites = 0;
    const totalMutates: string[] = [];
    const seenMutates = new Set<string>();
    for (const bodyNode of runBodyNodes) {
      const effects = scanEffectsInSubtree(bodyNode, aliases);
      totalAiCalls += effects.aiCalls;
      totalWrites += effects.writes;
      if (effects.hasSkip) hasSkipOrNoNews = true;
      for (const perm of effects.mutates) {
        if (!seenMutates.has(perm)) {
          seenMutates.add(perm);
          totalMutates.push(perm);
        }
      }
    }
    firstRunState = "run";
    states.run = {
      ...(totalAiCalls > 0 ? { aiCalls: totalAiCalls } : {}),
      ...(totalWrites > 0
        ? { writes: totalWrites, mutates: totalMutates, idempotent: false }
        : {}),
      next: ["done"],
    };
  } else {
    // Group consecutive looped steps into a bounded loop header matching `script-tla.ts`.
    type Segment =
      | { kind: "single"; step: ExtractedStep }
      | { kind: "loop"; header: string; steps: ExtractedStep[] };
    const segments: Segment[] = [];
    let loopCount = 0;
    let loopAiPerIter = 0;

    for (const step of extractedSteps) {
      if (!step.inLoop) {
        segments.push({ kind: "single", step });
      } else {
        loopAiPerIter += step.aiCalls;
        const prev = segments[segments.length - 1];
        if (prev?.kind === "loop") {
          prev.steps.push(step);
        } else {
          loopCount += 1;
          segments.push({
            kind: "loop",
            header: uniqueStateName(`loop_${loopCount}`),
            steps: [step],
          });
        }
      }
    }

    const entryOf = (seg: Segment): string =>
      seg.kind === "loop" ? seg.header : seg.step.name;

    firstRunState = entryOf(segments[0]!);
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      const after =
        i + 1 < segments.length ? entryOf(segments[i + 1]!) : "done";
      if (seg.kind === "single") {
        const s = seg.step;
        states[s.name] = {
          ...(s.aiCalls > 0 ? { aiCalls: s.aiCalls } : {}),
          ...(s.writes > 0
            ? {
                writes: s.writes,
                mutates: s.mutates,
                ...(s.idempotent
                  ? { idempotent: true }
                  : { idempotent: false }),
              }
            : {}),
          next: [after],
        };
      } else {
        states[seg.header] = {
          loopGuard: "items",
          next: [seg.steps[0]!.name, after],
        };
        for (let j = 0; j < seg.steps.length; j += 1) {
          const s = seg.steps[j]!;
          const next =
            j + 1 < seg.steps.length ? seg.steps[j + 1]!.name : seg.header;
          states[s.name] = {
            ...(s.aiCalls > 0 ? { aiCalls: s.aiCalls } : {}),
            ...(s.writes > 0
              ? {
                  writes: s.writes,
                  mutates: s.mutates,
                  ...(s.idempotent
                    ? { idempotent: true }
                    : { idempotent: false }),
                }
              : {}),
            next: [next],
          };
        }
      }
    }
    if (loopCount > 0) {
      maxItems = Math.max(
        1,
        Math.min(
          DEFAULT_EXTRACTED_MAX_ITEMS,
          loopAiPerIter > 0
            ? Math.floor(budgets.maxAiCalls / loopAiPerIter)
            : DEFAULT_EXTRACTED_MAX_ITEMS,
        ),
      );
    }
  }

  states.done = { terminal: "done" };
  if (hasSkipOrNoNews) states.no_news = { terminal: "no_news" };

  let initial = firstRunState;
  if (hasCheck) {
    initial = "check";
    states.check = { next: [firstRunState, "no_news"] };
  } else {
    const firstState = states[firstRunState];
    if (
      firstState !== undefined &&
      ((firstState.writes ?? 0) > 0 || (firstState.aiCalls ?? 0) > 0)
    ) {
      const startName = uniqueStateName("start");
      states[startName] = { next: [firstRunState] };
      initial = startName;
    }
  }

  return {
    initial,
    states,
    ...(maxItems === undefined ? {} : { maxItems }),
  };
}

interface StaticAnalysis {
  imports: string[];
  hasCheck: boolean;
  hasRun: boolean;
  detectedWrites: {
    permission: RoutineScriptWrite;
    line: number;
    column: number;
  }[];
  detectedAiCalls: number;
  detectedLoops: number;
  workflowGraph?: RoutineWorkflowGraph;
  issues: ScriptAstIssue[];
}

function analyzeProgram(
  program: acorn.Program,
  declaredSet: ReadonlySet<RoutineScriptWrite>,
  budgets: NormalizedRoutineScriptBudgets,
): StaticAnalysis {
  const imports: string[] = [];
  const issues: ScriptAstIssue[] = [];
  const detectedWrites: StaticAnalysis["detectedWrites"] = [];
  let detectedAiCalls = 0;
  let detectedLoops = 0;
  let hasCheck = false;
  let hasRun = false;

  const aliases: AliasState = {
    routineRoots: new Set(),
    aiRoots: new Set(),
    routineModuleNamespaces: new Set(),
    aiModuleNamespaces: new Set(),
    routineSubAliases: new Map(),
    aiMethodAliases: new Map(),
    writeMethodAliases: new Map(),
    routineCheckForbiddenAliases: new Set(),
    routineStepAliases: new Set(),
  };

  const checkBodyNodes = new Set<acorn.AnyNode>();
  const runBodyNodes: acorn.AnyNode[] = [];
  const namedBodyNodes = new Map<string, acorn.AnyNode>();

  const recordImport = (specifier: string, node: acorn.AnyNode): boolean => {
    if (!imports.includes(specifier)) imports.push(specifier);
    if (!ALLOWED_ROUTINE_IMPORTS.has(specifier)) {
      issues.push({
        code: "forbidden_import",
        specifier,
        ...locOf(node),
        message: `import "${specifier}" is not allowed in scripted routines (allowed: ${[...ALLOWED_ROUTINE_IMPORTS].join(", ")})`,
      });
      return false;
    }
    return true;
  };

  // Pass 1: module-level imports, exports, and top-level declarations.
  for (const stmt of program.body) {
    if (stmt.type === "ImportDeclaration") {
      const specifier = String(stmt.source.value);
      if (!recordImport(specifier, stmt.source)) continue;
      for (const spec of stmt.specifiers) {
        if (spec.type === "ImportDefaultSpecifier") {
          issues.push({
            code: "forbidden_import_name",
            specifier,
            ...locOf(spec),
            message: `default import "${spec.local.name}" from "${specifier}" is not allowed; use named imports`,
          });
        } else if (spec.type === "ImportNamespaceSpecifier") {
          if (specifier === "eta:routine") {
            aliases.routineModuleNamespaces.add(spec.local.name);
          } else if (specifier === "eta:ai") {
            aliases.aiModuleNamespaces.add(spec.local.name);
          }
        } else if (spec.type === "ImportSpecifier") {
          const importedName = moduleExportName(spec.imported);
          const localName = spec.local.name;
          if (importedName === "eta" || localName === "eta") {
            issues.push({
              code: "forbidden_import_name",
              specifier,
              ...locOf(spec),
              message: `importing "eta" from "${specifier}" is forbidden`,
            });
            continue;
          }
          if (specifier === "eta:routine" && importedName === "routine") {
            aliases.routineRoots.add(localName);
          } else if (specifier === "eta:ai" && importedName === "ai") {
            aliases.aiRoots.add(localName);
          }
        }
      }
      continue;
    }

    if (stmt.type === "ExportAllDeclaration") {
      recordImport(String(stmt.source.value), stmt.source);
      continue;
    }

    if (stmt.type === "FunctionDeclaration" && stmt.id !== null) {
      namedBodyNodes.set(stmt.id.name, stmt.body);
      continue;
    }

    if (stmt.type === "VariableDeclaration") {
      for (const decl of stmt.declarations) {
        registerAliases(decl, aliases);
        if (
          decl.id.type === "Identifier" &&
          decl.init !== null &&
          decl.init !== undefined
        ) {
          namedBodyNodes.set(
            decl.id.name,
            isFunctionNode(decl.init) ? decl.init.body : decl.init,
          );
        }
      }
      continue;
    }

    if (stmt.type === "ExportDefaultDeclaration") {
      hasRun = true;
      runBodyNodes.push(
        isFunctionNode(stmt.declaration)
          ? stmt.declaration.body
          : stmt.declaration,
      );
      continue;
    }

    if (stmt.type === "ExportNamedDeclaration") {
      if (stmt.source !== null && stmt.source !== undefined) {
        recordImport(String(stmt.source.value), stmt.source);
      }
      const decl = stmt.declaration;
      if (decl !== null && decl !== undefined) {
        if (decl.type === "FunctionDeclaration" && decl.id !== null) {
          const name = decl.id.name;
          namedBodyNodes.set(name, decl.body);
          if (name === "run") {
            hasRun = true;
            runBodyNodes.push(decl.body);
          } else if (name === "check") {
            hasCheck = true;
            checkBodyNodes.add(decl.body);
          }
        } else if (decl.type === "VariableDeclaration") {
          for (const vdecl of decl.declarations) {
            registerAliases(vdecl, aliases);
            if (
              vdecl.id.type === "Identifier" &&
              vdecl.init !== null &&
              vdecl.init !== undefined
            ) {
              const name = vdecl.id.name;
              const body = isFunctionNode(vdecl.init)
                ? vdecl.init.body
                : vdecl.init;
              namedBodyNodes.set(name, body);
              if (name === "run") {
                hasRun = true;
                runBodyNodes.push(body);
              } else if (name === "check") {
                hasCheck = true;
                checkBodyNodes.add(body);
              }
            }
          }
        }
      }
      for (const spec of stmt.specifiers) {
        const exportedName = moduleExportName(spec.exported);
        const localName = moduleExportName(spec.local);
        const body = namedBodyNodes.get(localName);
        if (exportedName === "run" || exportedName === "default") {
          hasRun = true;
          if (body !== undefined) runBodyNodes.push(body);
        } else if (exportedName === "check") {
          hasCheck = true;
          if (body !== undefined) checkBodyNodes.add(body);
        }
      }
    }
  }

  const recordWrite = (
    permission: RoutineScriptWrite,
    locNode: acorn.AnyNode,
    inCheck: boolean,
    skipCheckIssue = false,
  ): void => {
    const loc = locOf(locNode);
    detectedWrites.push({ permission, ...loc });
    if (inCheck && !skipCheckIssue) {
      issues.push({
        code: "check_side_effect",
        ...loc,
        message: `write "${permission}" is not allowed inside check(ctx) at ${loc.line}:${loc.column}`,
      });
    }
    if (!declaredSet.has(permission)) {
      issues.push({
        code: "undeclared_write",
        ...loc,
        message: `write permission "${permission}" used at ${loc.line}:${loc.column} is not declared in execution.writes`,
      });
    }
  };

  // Pass 2: recursive ESTree walk with lexical scoping for shadows & check() purity.
  const scopes: Set<string>[] = [new Set()];
  const isShadowed = (name: string): boolean => {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      if (scopes[i]!.has(name)) return true;
    }
    return false;
  };
  const currentScope = (): Set<string> => scopes[scopes.length - 1]!;

  const visitPatternDefaults = (
    pattern: acorn.AnyNode | null | undefined,
    inCheck: boolean,
    visitExpr: (
      node: acorn.AnyNode | null | undefined,
      inCheck: boolean,
    ) => void,
  ): void => {
    if (pattern === null || pattern === undefined) return;
    if (pattern.type === "AssignmentPattern") {
      visitPatternDefaults(pattern.left, inCheck, visitExpr);
      visitExpr(pattern.right, inCheck);
    } else if (pattern.type === "ObjectPattern") {
      for (const prop of pattern.properties) {
        if (prop.type === "RestElement") {
          visitPatternDefaults(prop.argument, inCheck, visitExpr);
        } else {
          if (prop.computed) visitExpr(prop.key, inCheck);
          visitPatternDefaults(prop.value, inCheck, visitExpr);
        }
      }
    } else if (pattern.type === "ArrayPattern") {
      for (const el of pattern.elements) {
        if (el !== null) visitPatternDefaults(el, inCheck, visitExpr);
      }
    } else if (pattern.type === "RestElement") {
      visitPatternDefaults(pattern.argument, inCheck, visitExpr);
    }
  };

  const visit = (
    node: acorn.AnyNode | null | undefined,
    inCheck: boolean,
  ): void => {
    if (node === null || node === undefined) return;
    const nextInCheck = inCheck || checkBodyNodes.has(node);

    if (isLoopNode(node)) {
      detectedLoops += 1;
    }

    switch (node.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
        return;

      case "ExportSpecifier":
        return;

      case "WithStatement": {
        const loc = locOf(node);
        issues.push({
          code: "forbidden_escape",
          ...loc,
          message: `"with" statements are not allowed in scripted routines at ${loc.line}:${loc.column}`,
        });
        visit(node.object, nextInCheck);
        visit(node.body, nextInCheck);
        return;
      }

      case "ImportExpression": {
        if (
          node.source.type === "Literal" &&
          typeof node.source.value === "string"
        ) {
          recordImport(node.source.value, node.source);
        } else {
          const loc = locOf(node);
          issues.push({
            code: "forbidden_escape",
            ...loc,
            message: `dynamic import() expressions are not allowed in scripted routines at ${loc.line}:${loc.column}`,
          });
          visit(node.source, nextInCheck);
        }
        return;
      }

      case "Identifier": {
        if (FORBIDDEN_GLOBALS.has(node.name) && !isShadowed(node.name)) {
          const loc = locOf(node);
          issues.push({
            code: "forbidden_escape",
            ...loc,
            message: `global "${node.name}" is not allowed in scripted routines at ${loc.line}:${loc.column}`,
          });
        }
        return;
      }

      case "MemberExpression": {
        if (node.computed && staticPropName(node) === undefined) {
          const objRef = resolveObjectRef(node.object, aliases);
          if (objRef !== undefined) {
            const label =
              objRef.kind === "routine_sub"
                ? `routine.${objRef.sub}`
                : objRef.kind;
            const loc = locOf(node.property);
            issues.push({
              code: "dynamic_capability_access",
              ...loc,
              message: `dynamic property access on ${label} is not allowed at ${loc.line}:${loc.column}`,
            });
          }
        }
        visit(node.object, nextInCheck);
        if (node.computed) visit(node.property, nextInCheck);
        return;
      }

      case "CallExpression":
      case "NewExpression": {
        const callee = unwrapChain(node.callee);
        if (
          callee.type === "Identifier" &&
          FORBIDDEN_CALL_GLOBALS.has(callee.name) &&
          !isShadowed(callee.name)
        ) {
          const loc = locOf(callee);
          issues.push({
            code: "forbidden_escape",
            ...loc,
            message: `"${callee.name}" is not allowed in scripted routines at ${loc.line}:${loc.column}`,
          });
        }
        const resolved = resolveCallTarget(callee, aliases);
        if (resolved !== undefined) {
          if (resolved.kind === "write") {
            recordWrite(resolved.permission, resolved.locNode, nextInCheck);
          } else if (resolved.kind === "ai") {
            detectedAiCalls += 1;
            const loc = locOf(resolved.locNode);
            if (nextInCheck) {
              issues.push({
                code: "check_side_effect",
                ...loc,
                message: `ai.${resolved.method}() is not allowed inside check(ctx) at ${loc.line}:${loc.column}`,
              });
            }
            if (resolved.method === "delegate") {
              recordWrite("ai.delegate", resolved.locNode, nextInCheck, true);
            }
          } else if (
            resolved.kind === "routine_check_forbidden" &&
            nextInCheck
          ) {
            const loc = locOf(resolved.locNode);
            issues.push({
              code: "check_side_effect",
              ...loc,
              message: `routine.${resolved.method}() is not allowed inside check(ctx) at ${loc.line}:${loc.column}`,
            });
          }
        }
        visit(node.callee, nextInCheck);
        for (const arg of node.arguments) visit(arg, nextInCheck);
        return;
      }

      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression": {
        if (node.type === "FunctionDeclaration" && node.id !== null) {
          currentScope().add(node.id.name);
        }
        const fnScope = new Set<string>();
        if (
          node.type === "FunctionExpression" &&
          node.id !== null &&
          node.id !== undefined
        ) {
          fnScope.add(node.id.name);
        }
        for (const param of node.params) collectPatternNames(param, fnScope);
        scopes.push(fnScope);
        for (const param of node.params) {
          visitPatternDefaults(param, inCheck, visit);
        }
        visit(node.body, inCheck);
        scopes.pop();
        return;
      }

      case "BlockStatement": {
        scopes.push(new Set());
        for (const stmt of node.body) visit(stmt, nextInCheck);
        scopes.pop();
        return;
      }

      case "CatchClause": {
        const catchScope = new Set<string>();
        collectPatternNames(node.param, catchScope);
        scopes.push(catchScope);
        visitPatternDefaults(node.param, nextInCheck, visit);
        visit(node.body, nextInCheck);
        scopes.pop();
        return;
      }

      case "ClassDeclaration":
      case "ClassExpression": {
        if (node.type === "ClassDeclaration" && node.id !== null) {
          currentScope().add(node.id.name);
        }
        const classScope = new Set<string>();
        if (
          node.type === "ClassExpression" &&
          node.id !== null &&
          node.id !== undefined
        ) {
          classScope.add(node.id.name);
        }
        scopes.push(classScope);
        if (node.superClass !== null && node.superClass !== undefined) {
          visit(node.superClass, nextInCheck);
        }
        visit(node.body, nextInCheck);
        scopes.pop();
        return;
      }

      case "VariableDeclarator": {
        registerAliases(node, aliases);
        collectPatternNames(node.id, currentScope());
        visitPatternDefaults(node.id, nextInCheck, visit);
        if (node.init !== null && node.init !== undefined) {
          visit(node.init, nextInCheck);
        }
        return;
      }

      case "Property":
      case "MethodDefinition":
      case "PropertyDefinition": {
        if (node.computed) visit(node.key, nextInCheck);
        visit(node.value, nextInCheck);
        return;
      }

      case "LabeledStatement": {
        visit(node.body, nextInCheck);
        return;
      }

      case "BreakStatement":
      case "ContinueStatement":
        return;

      case "UpdateExpression":
      case "AssignmentExpression": {
        if (node.type === "AssignmentExpression") {
          visitPatternDefaults(node.left, nextInCheck, visit);
          if (
            node.left.type === "MemberExpression" ||
            node.left.type === "Identifier"
          ) {
            visit(node.left, nextInCheck);
          }
          visit(node.right, nextInCheck);
        } else {
          visit(node.argument, nextInCheck);
        }
        return;
      }

      default:
        for (const child of collectChildNodes(node)) visit(child, nextInCheck);
    }
  };

  visit(program, false);

  const workflowGraph = hasRun
    ? extractWorkflowGraph(runBodyNodes, aliases, hasCheck, budgets)
    : undefined;

  return {
    imports,
    hasCheck,
    hasRun,
    detectedWrites,
    detectedAiCalls,
    detectedLoops,
    ...(workflowGraph === undefined ? {} : { workflowGraph }),
    issues,
  };
}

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
  let program: acorn.Program | undefined;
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
    try {
      program = parse(script, {
        ecmaVersion: "latest",
        sourceType: "module",
        locations: true,
      });
    } catch (error) {
      const errLoc = (error as { loc?: { line: number; column: number } }).loc;
      issues.push({
        code: "syntax",
        message: `script failed ESM syntax check: ${error instanceof Error ? error.message : String(error)}`,
        line: errLoc?.line ?? 1,
        column: errLoc === undefined ? 1 : errLoc.column + 1,
      });
    }
  }

  let imports: string[] = [];
  let hasCheck = false;
  let hasRun = false;
  let detectedWrites: ScriptAstAuditResult["detectedWrites"] = [];
  let detectedAiCalls = 0;
  let detectedLoops = 0;
  let workflowGraph: RoutineWorkflowGraph | undefined;

  if (program !== undefined) {
    const analysis = analyzeProgram(program, declaredSet, budgets);
    imports = analysis.imports;
    hasCheck = analysis.hasCheck;
    hasRun = analysis.hasRun;
    detectedWrites = analysis.detectedWrites;
    detectedAiCalls = analysis.detectedAiCalls;
    detectedLoops = analysis.detectedLoops;
    workflowGraph = analysis.workflowGraph;
    issues.push(...analysis.issues);
    if (!hasRun) {
      issues.push({
        code: "missing_run_export",
        line: 1,
        column: 1,
        message: "scripted routine must export a run(ctx) or default function",
      });
    }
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
      execution.tlaSpec !== undefined || execution.workflowGraph !== undefined,
    ...(workflowGraph === undefined ? {} : { workflowGraph }),
    budgets,
    issues,
  };
}
