/**
 * Gate 2: Static AST, import whitelist, write-permission, and budget audit for
 * Code-First `execution.mode = "script"` routines.
 *
 * Uses `Realm.parses()` + `Bun.Transpiler.scan()` + a token-level ESM analyzer
 * with exact 1-based line and column locations. Zero external parser dependencies.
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
import { Realm } from "@eta/harness";

const ALLOWED_ROUTINE_IMPORTS = new Set<string>([
  "eta:watch",
  "eta:routine",
  "eta:ai",
]);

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

// ---- Budgets ------------------------------------------------------------------------------------

export function normalizeScriptBudgets(raw: RoutineScriptBudgets | undefined): {
  budgets: NormalizedRoutineScriptBudgets;
  issues: ScriptAstIssue[];
} {
  const issues: ScriptAstIssue[] = [];
  let maxAiCalls = DEFAULT_SCRIPT_MAX_AI_CALLS;
  let maxWrites = DEFAULT_SCRIPT_MAX_WRITES;
  let maxDurationMs = DEFAULT_SCRIPT_MAX_DURATION_MS;

  if (raw !== undefined) {
    if (raw.maxAiCalls !== undefined) {
      if (
        typeof raw.maxAiCalls !== "number" ||
        !Number.isInteger(raw.maxAiCalls) ||
        raw.maxAiCalls < 0 ||
        raw.maxAiCalls > HARD_MAX_AI_CALLS
      ) {
        issues.push({
          code: "budget_out_of_range",
          message: `budgets.maxAiCalls must be an integer between 0 and ${HARD_MAX_AI_CALLS}`,
        });
      } else {
        maxAiCalls = raw.maxAiCalls;
      }
    }

    if (raw.maxWrites !== undefined) {
      if (
        typeof raw.maxWrites !== "number" ||
        !Number.isInteger(raw.maxWrites) ||
        raw.maxWrites < 0 ||
        raw.maxWrites > HARD_MAX_WRITES
      ) {
        issues.push({
          code: "budget_out_of_range",
          message: `budgets.maxWrites must be an integer between 0 and ${HARD_MAX_WRITES}`,
        });
      } else {
        maxWrites = raw.maxWrites;
      }
    }

    if (raw.maxDurationMs !== undefined) {
      if (
        typeof raw.maxDurationMs !== "number" ||
        !Number.isInteger(raw.maxDurationMs) ||
        raw.maxDurationMs < MIN_SCRIPT_DURATION_MS ||
        raw.maxDurationMs > HARD_MAX_DURATION_MS
      ) {
        issues.push({
          code: "budget_out_of_range",
          message: `budgets.maxDurationMs must be an integer between ${MIN_SCRIPT_DURATION_MS} and ${HARD_MAX_DURATION_MS}`,
        });
      } else {
        maxDurationMs = raw.maxDurationMs;
      }
    }
  }

  return {
    budgets: { maxAiCalls, maxWrites, maxDurationMs },
    issues,
  };
}

// ---- JS Lexer -----------------------------------------------------------------------------------

type TokenKind = "ident" | "string" | "number" | "punct" | "regex";

interface Token {
  kind: TokenKind;
  value: string;
  line: number;
  column: number;
}

const REGEX_PREV_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "default",
  "typeof",
  "void",
  "delete",
  "await",
  "yield",
  "in",
  "of",
  "instanceof",
  "new",
  "else",
  "do",
  "export",
]);

const REGEX_PREV_PUNCT = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "?",
  "=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**=",
  "&=",
  "|=",
  "^=",
  "<<=",
  ">>=",
  ">>>=",
  "&&=",
  "||=",
  "??=",
  "!",
  "~",
  "+",
  "-",
  "*",
  "/",
  "%",
  "**",
  "&",
  "|",
  "^",
  "<",
  ">",
  "<=",
  ">=",
  "==",
  "!=",
  "===",
  "!==",
  "&&",
  "||",
  "??",
  "=>",
]);

function expectsRegex(prev: Token | undefined): boolean {
  if (prev === undefined) return true;
  if (prev.kind === "ident") return REGEX_PREV_KEYWORDS.has(prev.value);
  if (prev.kind === "punct") return REGEX_PREV_PUNCT.has(prev.value);
  return false;
}

const isIdentStart = (ch: string): boolean =>
  (ch >= "a" && ch <= "z") ||
  (ch >= "A" && ch <= "Z") ||
  ch === "_" ||
  ch === "$";

const isIdentPart = (ch: string): boolean =>
  isIdentStart(ch) || (ch >= "0" && ch <= "9");

const isDigit = (ch: string): boolean => ch >= "0" && ch <= "9";

const THREE_CHAR_PUNCTS = [
  "===",
  "!==",
  ">>>",
  "<<=",
  ">>=",
  "**=",
  "&&=",
  "||=",
  "??=",
];
const FOUR_CHAR_PUNCTS = [">>>="];
const TWO_CHAR_PUNCTS = [
  "=>",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "?.",
  "++",
  "--",
  "**",
  "<<",
  ">>",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
  "...",
];

function tokenizeJs(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  /** Tracks nested brace depth inside template `${ ... }` expressions. */
  const templateBraceStack: number[] = [];

  const advance = (count = 1): void => {
    for (let k = 0; k < count && i < source.length; k++) {
      if (source[i] === "\n") {
        line += 1;
        col = 1;
      } else {
        col += 1;
      }
      i += 1;
    }
  };

  const readTemplateChunk = (startLine: number, startCol: number): void => {
    let text = "";
    while (i < source.length) {
      const ch = source[i]!;
      if (ch === "\\") {
        text += source.slice(i, i + 2);
        advance(2);
        continue;
      }
      if (ch === "`") {
        advance(1);
        tokens.push({
          kind: "string",
          value: text,
          line: startLine,
          column: startCol,
        });
        return;
      }
      if (ch === "$" && source[i + 1] === "{") {
        advance(2);
        tokens.push({
          kind: "string",
          value: text,
          line: startLine,
          column: startCol,
        });
        tokens.push({
          kind: "punct",
          value: "${",
          line,
          column: col,
        });
        templateBraceStack.push(0);
        return;
      }
      text += ch;
      advance(1);
    }
    tokens.push({
      kind: "string",
      value: text,
      line: startLine,
      column: startCol,
    });
  };

  while (i < source.length) {
    const ch = source[i]!;

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      advance(1);
      continue;
    }

    // Line comment
    if (ch === "/" && source[i + 1] === "/") {
      advance(2);
      while (i < source.length && source[i] !== "\n") advance(1);
      continue;
    }

    // Block comment
    if (ch === "/" && source[i + 1] === "*") {
      advance(2);
      while (
        i < source.length &&
        !(source[i] === "*" && source[i + 1] === "/")
      ) {
        advance(1);
      }
      if (i < source.length) advance(2);
      continue;
    }

    const startLine = line;
    const startCol = col;

    // Template continuation when closing `${ ... }`
    if (
      ch === "}" &&
      templateBraceStack.length > 0 &&
      templateBraceStack[templateBraceStack.length - 1] === 0
    ) {
      templateBraceStack.pop();
      advance(1);
      tokens.push({
        kind: "punct",
        value: "}",
        line: startLine,
        column: startCol,
      });
      readTemplateChunk(line, col);
      continue;
    }

    if (templateBraceStack.length > 0) {
      if (ch === "{") {
        templateBraceStack[templateBraceStack.length - 1]! += 1;
      } else if (ch === "}") {
        templateBraceStack[templateBraceStack.length - 1]! -= 1;
      }
    }

    // String literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      advance(1);
      let raw = "";
      while (i < source.length && source[i] !== quote) {
        if (source[i] === "\\") {
          const next = source[i + 1] ?? "";
          if (next === "n") raw += "\n";
          else if (next === "r") raw += "\r";
          else if (next === "t") raw += "\t";
          else raw += next;
          advance(2);
          continue;
        }
        raw += source[i];
        advance(1);
      }
      if (source[i] === quote) advance(1);
      tokens.push({
        kind: "string",
        value: raw,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Template literal
    if (ch === "`") {
      advance(1);
      readTemplateChunk(startLine, startCol);
      continue;
    }

    // Regex literal
    if (ch === "/" && expectsRegex(tokens[tokens.length - 1])) {
      advance(1);
      let body = "";
      let inClass = false;
      while (i < source.length) {
        const cur = source[i]!;
        if (cur === "\\") {
          body += source.slice(i, i + 2);
          advance(2);
          continue;
        }
        if (cur === "[" && !inClass) inClass = true;
        else if (cur === "]" && inClass) inClass = false;
        else if (cur === "/" && !inClass) {
          advance(1);
          break;
        } else if (cur === "\n") {
          break;
        }
        body += cur;
        advance(1);
      }
      while (i < source.length && isIdentStart(source[i]!)) advance(1);
      tokens.push({
        kind: "regex",
        value: body,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Identifier or keyword
    if (isIdentStart(ch)) {
      let ident = "";
      while (i < source.length && isIdentPart(source[i]!)) {
        ident += source[i];
        advance(1);
      }
      tokens.push({
        kind: "ident",
        value: ident,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Number
    if (isDigit(ch) || (ch === "." && isDigit(source[i + 1] ?? ""))) {
      let num = "";
      while (
        i < source.length &&
        (isIdentPart(source[i]!) || source[i] === ".")
      ) {
        num += source[i];
        advance(1);
      }
      tokens.push({
        kind: "number",
        value: num,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Punctuation
    const slice4 = source.slice(i, i + 4);
    if (FOUR_CHAR_PUNCTS.includes(slice4)) {
      advance(4);
      tokens.push({
        kind: "punct",
        value: slice4,
        line: startLine,
        column: startCol,
      });
      continue;
    }
    const slice3 = source.slice(i, i + 3);
    if (THREE_CHAR_PUNCTS.includes(slice3)) {
      advance(3);
      tokens.push({
        kind: "punct",
        value: slice3,
        line: startLine,
        column: startCol,
      });
      continue;
    }
    const slice2 = source.slice(i, i + 2);
    if (TWO_CHAR_PUNCTS.includes(slice2)) {
      advance(2);
      tokens.push({
        kind: "punct",
        value: slice2,
        line: startLine,
        column: startCol,
      });
      continue;
    }
    advance(1);
    tokens.push({
      kind: "punct",
      value: ch,
      line: startLine,
      column: startCol,
    });
  }

  return tokens;
}

// ---- AST / Token Analyzer -----------------------------------------------------------------------

const isDotOrOptionalChain = (token: Token | undefined): boolean =>
  token?.kind === "punct" && (token.value === "." || token.value === "?.");

interface CapabilityBindings {
  routineRoots: Set<string>;
  routineNamespaces: Set<string>;
  aiRoots: Set<string>;
  aiNamespaces: Set<string>;
  taskModuleRoots: Set<string>;
  conversationsModuleRoots: Set<string>;
  artifactsModuleRoots: Set<string>;
  writeFnRoots: Map<string, RoutineScriptWrite>;
  aiFnRoots: Map<string, "ask" | "plan" | "delegate">;
}

const ROUTINE_SUB_CAPABILITIES = new Set([
  "tasks",
  "github",
  "http",
  "conversations",
  "artifacts",
  "report",
  "noNews",
  "handoff",
]);

const ROUTINE_WRITE_MAP = new Map<string, RoutineScriptWrite>([
  ["tasks.comment", "tasks.comment"],
  ["tasks.update", "tasks.update"],
  ["conversations.post", "conversations.post"],
  ["artifacts.publish", "artifacts.publish"],
]);

const AI_METHODS = new Set(["ask", "plan", "delegate"]);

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

  // Parse check via @eta/harness Realm so module grammar matches runtime exactly.
  const parser = new Realm({ name: "routine-ast-parse", onConsole: () => {} });
  let parses = false;
  try {
    parses = parser.parses(script);
    if (!parses) {
      issues.push({
        code: "syntax",
        message: "script does not parse as valid ESM syntax",
        line: 1,
        column: 1,
      });
    }
  } catch (error) {
    issues.push({
      code: "syntax",
      message: error instanceof Error ? error.message : String(error),
      line: 1,
      column: 1,
    });
  } finally {
    parser.kill();
  }

  let scanResult:
    | { exports: string[]; imports: { path: string; kind: string }[] }
    | undefined;
  if (parses) {
    try {
      const transpiler = new Bun.Transpiler({ loader: "js" });
      scanResult = transpiler.scan(script);
    } catch {
      // Syntax errors are already handled above.
    }
  }

  const tokens = tokenizeJs(script);
  const imports: string[] = [];
  const seenImports = new Set<string>();
  const bindings: CapabilityBindings = {
    routineRoots: new Set(),
    routineNamespaces: new Set(),
    aiRoots: new Set(),
    aiNamespaces: new Set(),
    taskModuleRoots: new Set(),
    conversationsModuleRoots: new Set(),
    artifactsModuleRoots: new Set(),
    writeFnRoots: new Map(),
    aiFnRoots: new Map(),
  };

  const addImport = (
    specifier: string,
    line: number,
    column: number,
  ): boolean => {
    if (!seenImports.has(specifier)) {
      seenImports.add(specifier);
      imports.push(specifier);
    }
    if (!ALLOWED_ROUTINE_IMPORTS.has(specifier)) {
      issues.push({
        code: "forbidden_import",
        specifier,
        line,
        column,
        message: `import "${specifier}" is not allowed at line ${line}:${column}; allowed modules: ${[...ALLOWED_ROUTINE_IMPORTS].join(", ")}`,
      });
      return false;
    }
    return true;
  };

  // Track brace depth and `check` span to forbid writes / AI calls in pre-filter `check`.
  let braceDepth = 0;
  let parenDepth = 0;
  let checkWaitMode:
    | "params_start"
    | "in_params"
    | "body_brace"
    | "arrow_or_body"
    | undefined;
  let checkTargetParenDepth = 0;
  let checkDepthTarget: number | undefined;
  let inCheckBody = false;
  let inCheckConciseArrow = false;
  let hasCheck = scanResult?.exports.includes("check") ?? false;
  let hasRun =
    (scanResult?.exports.includes("run") ?? false) ||
    (scanResult?.exports.includes("default") ?? false);

  const detectedWrites: {
    permission: RoutineScriptWrite;
    line: number;
    column: number;
  }[] = [];
  let detectedAiCalls = 0;
  let detectedLoops = 0;

  const recordWrite = (
    permission: RoutineScriptWrite,
    line: number,
    column: number,
  ): void => {
    detectedWrites.push({ permission, line, column });
    if (inCheckBody) {
      issues.push({
        code: "check_side_effect",
        line,
        column,
        message: `check(ctx) must be read-only; "${permission}" is not allowed in check() at line ${line}:${column}`,
      });
    }
    if (!declaredSet.has(permission)) {
      issues.push({
        code: "undeclared_write",
        line,
        column,
        message: `undeclared write "${permission}" at line ${line}:${column}; declare it in execution.writes`,
      });
    }
  };

  const recordAiCall = (method: string, line: number, column: number): void => {
    detectedAiCalls += 1;
    if (inCheckBody) {
      issues.push({
        code: "check_side_effect",
        line,
        column,
        message: `check(ctx) must be 0-token read-only; "ai.${method}" is not allowed in check() at line ${line}:${column}`,
      });
    }
    if (method === "delegate") {
      recordWrite("ai.delegate", line, column);
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const prev = tokens[i - 1];

    // Maintain parenthesis & brace depth and `check` function body span
    if (tok.kind === "punct" && tok.value === "(") {
      parenDepth += 1;
      if (checkWaitMode === "params_start") {
        checkWaitMode = "in_params";
        checkTargetParenDepth = parenDepth;
      }
    } else if (tok.kind === "punct" && tok.value === ")") {
      if (
        checkWaitMode === "in_params" &&
        parenDepth === checkTargetParenDepth
      ) {
        checkWaitMode = "body_brace";
      }
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (
      tok.kind === "punct" &&
      (tok.value === "{" || tok.value === "${")
    ) {
      braceDepth += 1;
      if (
        (checkWaitMode === "body_brace" || checkWaitMode === "arrow_or_body") &&
        parenDepth === 0
      ) {
        checkDepthTarget = braceDepth;
        checkWaitMode = undefined;
        inCheckBody = true;
      }
    } else if (tok.kind === "punct" && tok.value === "}") {
      if (inCheckBody && braceDepth === checkDepthTarget) {
        inCheckBody = false;
        checkDepthTarget = undefined;
      }
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (checkWaitMode === "arrow_or_body") {
      if (tok.kind === "punct" && tok.value === "=>") {
        const nextTok = tokens[i + 1];
        if (nextTok?.kind === "punct" && nextTok.value === "{") {
          checkWaitMode = "body_brace";
        } else {
          checkWaitMode = undefined;
          inCheckBody = true;
          inCheckConciseArrow = true;
        }
      }
    } else if (
      inCheckConciseArrow &&
      braceDepth === 0 &&
      parenDepth === 0 &&
      tok.kind === "punct" &&
      tok.value === ";"
    ) {
      inCheckConciseArrow = false;
      inCheckBody = false;
    }

    // Top-level export & `check` declarations
    if (
      braceDepth === 0 &&
      tok.kind === "ident" &&
      tok.value === "export" &&
      !isDotOrOptionalChain(prev)
    ) {
      const n1 = tokens[i + 1];
      const n2 = tokens[i + 2];
      const n3 = tokens[i + 3];
      if (n1?.kind === "ident" && n1.value === "default") {
        hasRun = true;
      } else if (
        n1?.kind === "ident" &&
        n1.value === "async" &&
        n2?.kind === "ident" &&
        n2.value === "function" &&
        n3?.kind === "ident"
      ) {
        if (n3.value === "run") hasRun = true;
        if (n3.value === "check") {
          hasCheck = true;
          checkWaitMode = "params_start";
        }
      } else if (
        n1?.kind === "ident" &&
        n1.value === "function" &&
        n2?.kind === "ident"
      ) {
        if (n2.value === "run") hasRun = true;
        if (n2.value === "check") {
          hasCheck = true;
          checkWaitMode = "params_start";
        }
      } else if (
        n1?.kind === "ident" &&
        (n1.value === "const" || n1.value === "let" || n1.value === "var") &&
        n2?.kind === "ident"
      ) {
        if (n2.value === "run") hasRun = true;
        if (n2.value === "check") {
          hasCheck = true;
          checkWaitMode = "arrow_or_body";
        }
      }
    } else if (
      braceDepth === 0 &&
      hasCheck &&
      tok.kind === "ident" &&
      !isDotOrOptionalChain(prev)
    ) {
      // Also handle `async function check(...) { ... }; export { check };`
      if (
        tok.value === "async" &&
        tokens[i + 1]?.kind === "ident" &&
        tokens[i + 1]?.value === "function" &&
        tokens[i + 2]?.kind === "ident" &&
        tokens[i + 2]?.value === "check"
      ) {
        checkWaitMode = "params_start";
      } else if (
        tok.value === "function" &&
        tokens[i + 1]?.kind === "ident" &&
        tokens[i + 1]?.value === "check"
      ) {
        checkWaitMode = "params_start";
      }
    }

    // Static import declarations (top-level `import ...`)
    if (
      tok.kind === "ident" &&
      tok.value === "import" &&
      !isDotOrOptionalChain(prev)
    ) {
      const next = tokens[i + 1];
      // Dynamic import(...)
      if (next?.kind === "punct" && next.value === "(") {
        const arg = tokens[i + 2];
        const close = tokens[i + 3];
        if (
          arg?.kind === "string" &&
          close?.kind === "punct" &&
          close.value === ")"
        ) {
          addImport(arg.value, arg.line, arg.column);
        } else {
          issues.push({
            code: "forbidden_import",
            line: tok.line,
            column: tok.column,
            message: `dynamic import() with non-literal specifier is not allowed at line ${tok.line}:${tok.column}`,
          });
        }
        continue;
      }

      // import "specifier"
      if (next?.kind === "string") {
        addImport(next.value, next.line, next.column);
        continue;
      }

      // import <clause> from "specifier"
      let j = i + 1;
      const namedImports: {
        imported: string;
        local: string;
        line: number;
        column: number;
      }[] = [];
      let defaultLocal:
        | { name: string; line: number; column: number }
        | undefined;
      let namespaceLocal: string | undefined;

      while (j < tokens.length) {
        const cur = tokens[j]!;
        if (cur.kind === "ident" && cur.value === "from") {
          const specTok = tokens[j + 1];
          if (specTok?.kind === "string") {
            const allowed = addImport(
              specTok.value,
              specTok.line,
              specTok.column,
            );
            if (defaultLocal !== undefined && defaultLocal.name === "eta") {
              issues.push({
                code: "forbidden_import_name",
                specifier: specTok.value,
                line: defaultLocal.line,
                column: defaultLocal.column,
                message: `importing "eta" from "${specTok.value}" is forbidden at line ${defaultLocal.line}:${defaultLocal.column}; use "routine" / "ai" / "board"`,
              });
            }
            for (const item of namedImports) {
              if (item.imported === "eta" || item.local === "eta") {
                issues.push({
                  code: "forbidden_import_name",
                  specifier: specTok.value,
                  line: item.line,
                  column: item.column,
                  message: `importing "eta" from "${specTok.value}" is forbidden at line ${item.line}:${item.column}; use "routine" / "ai" / "board"`,
                });
              }
              if (
                allowed &&
                specTok.value === "eta:routine" &&
                item.imported === "routine"
              ) {
                bindings.routineRoots.add(item.local);
              }
              if (
                allowed &&
                specTok.value === "eta:ai" &&
                item.imported === "ai"
              ) {
                bindings.aiRoots.add(item.local);
              }
            }
            if (allowed && namespaceLocal !== undefined) {
              if (specTok.value === "eta:routine") {
                bindings.routineNamespaces.add(namespaceLocal);
              } else if (specTok.value === "eta:ai") {
                bindings.aiNamespaces.add(namespaceLocal);
              }
            }
          }
          i = j + 1;
          break;
        }
        if (cur.kind === "punct" && cur.value === ";") {
          i = j;
          break;
        }
        if (cur.kind === "punct" && cur.value === "*") {
          if (
            tokens[j + 1]?.kind === "ident" &&
            tokens[j + 1]?.value === "as" &&
            tokens[j + 2]?.kind === "ident"
          ) {
            namespaceLocal = tokens[j + 2]!.value;
            j += 3;
            continue;
          }
        }
        if (cur.kind === "punct" && cur.value === "{") {
          j += 1;
          while (
            j < tokens.length &&
            !(tokens[j]!.kind === "punct" && tokens[j]!.value === "}")
          ) {
            const imp = tokens[j]!;
            if (imp.kind === "ident") {
              if (
                tokens[j + 1]?.kind === "ident" &&
                tokens[j + 1]?.value === "as" &&
                tokens[j + 2]?.kind === "ident"
              ) {
                namedImports.push({
                  imported: imp.value,
                  local: tokens[j + 2]!.value,
                  line: imp.line,
                  column: imp.column,
                });
                j += 3;
                continue;
              }
              namedImports.push({
                imported: imp.value,
                local: imp.value,
                line: imp.line,
                column: imp.column,
              });
            }
            j += 1;
          }
          j += 1;
          continue;
        }
        if (
          cur.kind === "ident" &&
          cur.value !== "type" &&
          defaultLocal === undefined
        ) {
          defaultLocal = {
            name: cur.value,
            line: cur.line,
            column: cur.column,
          };
        }
        j += 1;
      }
      continue;
    }

    // Re-exports: `export ... from "specifier"`
    if (
      tok.kind === "ident" &&
      tok.value === "export" &&
      !isDotOrOptionalChain(prev)
    ) {
      let j = i + 1;
      while (j < tokens.length) {
        const cur = tokens[j]!;
        if (cur.kind === "punct" && (cur.value === ";" || cur.value === "{")) {
          if (cur.value === ";") break;
        }
        if (
          cur.kind === "ident" &&
          cur.value === "from" &&
          tokens[j + 1]?.kind === "string"
        ) {
          addImport(
            tokens[j + 1]!.value,
            tokens[j + 1]!.line,
            tokens[j + 1]!.column,
          );
          break;
        }
        if (
          cur.kind === "ident" &&
          (cur.value === "function" ||
            cur.value === "const" ||
            cur.value === "let" ||
            cur.value === "var" ||
            cur.value === "default" ||
            cur.value === "async")
        ) {
          break;
        }
        j += 1;
      }
    }

    // Track simple aliasing / destructuring of `routine` (`const { tasks } = routine`, `const r = routine`)
    if (
      tok.kind === "ident" &&
      (tok.value === "const" || tok.value === "let" || tok.value === "var") &&
      !isDotOrOptionalChain(prev)
    ) {
      const target = tokens[i + 1];
      if (
        target?.kind === "ident" &&
        tokens[i + 2]?.kind === "punct" &&
        tokens[i + 2]?.value === "=" &&
        tokens[i + 3]?.kind === "ident"
      ) {
        const rhs = tokens[i + 3]!.value;
        const rhsSub =
          isDotOrOptionalChain(tokens[i + 4]) && tokens[i + 5]?.kind === "ident"
            ? tokens[i + 5]!.value
            : undefined;
        const rhsLeaf =
          rhsSub !== undefined &&
          isDotOrOptionalChain(tokens[i + 6]) &&
          tokens[i + 7]?.kind === "ident"
            ? tokens[i + 7]!.value
            : undefined;
        if (bindings.routineRoots.has(rhs)) {
          if (rhsSub === undefined) bindings.routineRoots.add(target.value);
          else if (rhsLeaf !== undefined) {
            const writePerm = ROUTINE_WRITE_MAP.get(`${rhsSub}.${rhsLeaf}`);
            if (writePerm !== undefined) {
              bindings.writeFnRoots.set(target.value, writePerm);
            }
          } else if (rhsSub === "tasks")
            bindings.taskModuleRoots.add(target.value);
          else if (rhsSub === "conversations")
            bindings.conversationsModuleRoots.add(target.value);
          else if (rhsSub === "artifacts")
            bindings.artifactsModuleRoots.add(target.value);
        } else if (bindings.aiRoots.has(rhs)) {
          if (rhsSub === undefined) bindings.aiRoots.add(target.value);
          else if (
            rhsSub === "ask" ||
            rhsSub === "plan" ||
            rhsSub === "delegate"
          ) {
            bindings.aiFnRoots.set(target.value, rhsSub);
          }
        }
      } else if (target?.kind === "punct" && target.value === "{") {
        // Scan `{ tasks, ... } = routine`
        let j = i + 2;
        const picked: { prop: string; local: string }[] = [];
        while (
          j < tokens.length &&
          !(tokens[j]!.kind === "punct" && tokens[j]!.value === "}")
        ) {
          const p = tokens[j]!;
          if (p.kind === "ident") {
            if (
              tokens[j + 1]?.kind === "punct" &&
              tokens[j + 1]?.value === ":" &&
              tokens[j + 2]?.kind === "ident"
            ) {
              picked.push({ prop: p.value, local: tokens[j + 2]!.value });
              j += 3;
              continue;
            }
            picked.push({ prop: p.value, local: p.value });
          }
          j += 1;
        }
        if (
          tokens[j + 1]?.kind === "punct" &&
          tokens[j + 1]?.value === "=" &&
          tokens[j + 2]?.kind === "ident" &&
          bindings.routineRoots.has(tokens[j + 2]!.value)
        ) {
          for (const item of picked) {
            if (item.prop === "tasks") bindings.taskModuleRoots.add(item.local);
            if (item.prop === "conversations")
              bindings.conversationsModuleRoots.add(item.local);
            if (item.prop === "artifacts")
              bindings.artifactsModuleRoots.add(item.local);
          }
        }
      }
    }

    // Forbidden dynamic code execution / CJS require escapes
    if (
      tok.kind === "ident" &&
      !isDotOrOptionalChain(prev) &&
      (tok.value === "eval" ||
        tok.value === "Function" ||
        tok.value === "require") &&
      tokens[i + 1]?.kind === "punct" &&
      tokens[i + 1]?.value === "("
    ) {
      issues.push({
        code: "forbidden_escape",
        line: tok.line,
        column: tok.column,
        message: `${tok.value}() is not allowed in scripted routines at line ${tok.line}:${tok.column}`,
      });
    }

    // Loop detection
    if (
      tok.kind === "ident" &&
      !isDotOrOptionalChain(prev) &&
      (tok.value === "for" || tok.value === "while" || tok.value === "do")
    ) {
      detectedLoops += 1;
    }

    // Capability chain detection (`routine.*`, `ai.*`, and aliases)
    if (tok.kind === "ident" && !isDotOrOptionalChain(prev)) {
      const isRoutineRoot = bindings.routineRoots.has(tok.value);
      const isRoutineNs =
        bindings.routineNamespaces.has(tok.value) &&
        isDotOrOptionalChain(tokens[i + 1]) &&
        tokens[i + 2]?.kind === "ident" &&
        tokens[i + 2]?.value === "routine";
      const isAiRoot = bindings.aiRoots.has(tok.value);
      const isAiNs =
        bindings.aiNamespaces.has(tok.value) &&
        isDotOrOptionalChain(tokens[i + 1]) &&
        tokens[i + 2]?.kind === "ident" &&
        tokens[i + 2]?.value === "ai";

      if (isRoutineRoot || isRoutineNs) {
        const baseIdx = isRoutineNs ? i + 2 : i;
        const n1 = tokens[baseIdx + 1];
        const n2 = tokens[baseIdx + 2];
        if (n1?.kind === "punct" && n1.value === "[") {
          issues.push({
            code: "dynamic_capability_access",
            line: n1.line,
            column: n1.column,
            message: `dynamic property access on routine capability is not allowed at line ${n1.line}:${n1.column}`,
          });
        } else if (isDotOrOptionalChain(n1) && n2?.kind === "ident") {
          const n3 = tokens[baseIdx + 3];
          const n4 = tokens[baseIdx + 4];
          if (
            ROUTINE_SUB_CAPABILITIES.has(n2.value) &&
            n3?.kind === "punct" &&
            n3.value === "["
          ) {
            issues.push({
              code: "dynamic_capability_access",
              line: n3.line,
              column: n3.column,
              message: `dynamic property access on routine.${n2.value} is not allowed at line ${n3.line}:${n3.column}`,
            });
          } else if (isDotOrOptionalChain(n3) && n4?.kind === "ident") {
            const writePerm = ROUTINE_WRITE_MAP.get(`${n2.value}.${n4.value}`);
            if (writePerm !== undefined) {
              recordWrite(writePerm, n4.line, n4.column);
            }
          }
        }
      } else if (isAiRoot || isAiNs) {
        const baseIdx = isAiNs ? i + 2 : i;
        const n1 = tokens[baseIdx + 1];
        const n2 = tokens[baseIdx + 2];
        if (n1?.kind === "punct" && n1.value === "[") {
          issues.push({
            code: "dynamic_capability_access",
            line: n1.line,
            column: n1.column,
            message: `dynamic property access on ai capability is not allowed at line ${n1.line}:${n1.column}`,
          });
        } else if (isDotOrOptionalChain(n1) && n2?.kind === "ident") {
          if (AI_METHODS.has(n2.value)) {
            recordAiCall(n2.value, n2.line, n2.column);
          }
        }
      } else if (
        bindings.taskModuleRoots.has(tok.value) ||
        bindings.conversationsModuleRoots.has(tok.value) ||
        bindings.artifactsModuleRoots.has(tok.value)
      ) {
        const n1 = tokens[i + 1];
        const n2 = tokens[i + 2];
        if (n1?.kind === "punct" && n1.value === "[") {
          issues.push({
            code: "dynamic_capability_access",
            line: n1.line,
            column: n1.column,
            message: `dynamic property access on capability alias is not allowed at line ${n1.line}:${n1.column}`,
          });
        } else if (isDotOrOptionalChain(n1) && n2?.kind === "ident") {
          if (bindings.taskModuleRoots.has(tok.value)) {
            if (n2.value === "comment")
              recordWrite("tasks.comment", n2.line, n2.column);
            if (n2.value === "update")
              recordWrite("tasks.update", n2.line, n2.column);
          } else if (
            bindings.conversationsModuleRoots.has(tok.value) &&
            n2.value === "post"
          ) {
            recordWrite("conversations.post", n2.line, n2.column);
          } else if (
            bindings.artifactsModuleRoots.has(tok.value) &&
            n2.value === "publish"
          ) {
            recordWrite("artifacts.publish", n2.line, n2.column);
          }
        }
      } else {
        const aliasedWrite = bindings.writeFnRoots.get(tok.value);
        if (aliasedWrite !== undefined) {
          recordWrite(aliasedWrite, tok.line, tok.column);
        }
        const aliasedAi = bindings.aiFnRoots.get(tok.value);
        if (aliasedAi !== undefined) {
          recordAiCall(aliasedAi, tok.line, tok.column);
        }
      }
    }
  }

  // Cross-check with Bun.Transpiler.scan imports in case any exotic syntax escaped token scan.
  if (scanResult !== undefined) {
    for (const scanned of scanResult.imports) {
      if (!seenImports.has(scanned.path)) {
        addImport(scanned.path, 1, 1);
      }
    }
  }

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

  const requiresTla =
    detectedWrites.length > 0 ||
    declaredWrites.length > 0 ||
    detectedLoops > 0 ||
    detectedAiCalls > 0;

  return {
    ok: issues.length === 0,
    imports,
    declaredWrites,
    detectedWrites,
    detectedAiCalls,
    detectedLoops,
    hasCheck,
    hasRun,
    requiresTla,
    budgets,
    issues,
  };
}
