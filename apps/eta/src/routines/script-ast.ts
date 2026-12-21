/**
 * Gate 2: Pre-execution validation for Code-First `execution.mode = "script"` routines.
 *
 * Parses the ESM source in a fresh `Realm` via `vm.SourceTextModule` to validate syntax
 * and check static imports against `ALLOWED_ROUTINE_IMPORTS`, then runs a lexical/structural
 * pass to detect exports (`hasCheck`, `hasRun`), forbidden `"eta"` imports, static capability
 * writes (`detectedWrites` vs `execution.writes`), dynamic capability access, `check()` purity,
 * AI call sites, and loops. Runtime capability enforcement (undeclared writes, read-only
 * `check()`, closed module mounts, isolated globals) is also enforced directly by `Realm`.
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

const ROUTINE_WRITE_METHODS = new Map<string, RoutineScriptWrite>([
  ["tasks.comment", "tasks.comment"],
  ["tasks.update", "tasks.update"],
  ["conversations.post", "conversations.post"],
  ["artifacts.publish", "artifacts.publish"],
]);
const ROUTINE_SUB_NAMESPACES = new Set(["tasks", "conversations", "artifacts"]);
const ROUTINE_CHECK_FORBIDDEN = new Set(["report", "noNews", "handoff"]);
const AI_METHODS = new Set(["ask", "plan", "delegate", "agent"]);

const REGEX_PREV_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "default",
  "in",
  "of",
  "instanceof",
  "typeof",
  "void",
  "delete",
  "new",
  "yield",
  "await",
  "else",
  "do",
  "export",
]);

interface Token {
  kind: "ident" | "string" | "template" | "regex" | "punct" | "number";
  value: string;
  line: number;
  column: number;
}

const isIdentStart = (ch: string): boolean =>
  (ch >= "a" && ch <= "z") ||
  (ch >= "A" && ch <= "Z") ||
  ch === "_" ||
  ch === "$";

const isIdentPart = (ch: string): boolean =>
  isIdentStart(ch) || (ch >= "0" && ch <= "9");

const isDigit = (ch: string): boolean => ch >= "0" && ch <= "9";

const canStartRegex = (prev: Token | undefined): boolean => {
  if (prev === undefined) return true;
  if (prev.kind === "punct") {
    return (
      prev.value !== ")" &&
      prev.value !== "]" &&
      prev.value !== "++" &&
      prev.value !== "--"
    );
  }
  if (prev.kind === "ident") return REGEX_PREV_KEYWORDS.has(prev.value);
  return false;
};

/**
 * Zero-dependency JS/ESM tokenizer preserving accurate 1-based line/column positions while
 * skipping comments, strings, nested template expressions, and regex literals.
 */
function tokenizeEsm(source: string): Token[] {
  const tokens: Token[] = [];
  const templateBraceDepth: number[] = [];
  let i = 0;
  let line = 1;
  let column = 1;

  const advance = (count = 1): void => {
    for (let k = 0; k < count && i < source.length; k += 1) {
      const ch = source[i]!;
      i += 1;
      if (ch === "\n") {
        line += 1;
        column = 1;
      } else if (ch === "\r") {
        if (source[i] === "\n") i += 1;
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
    }
  };

  const scanTemplateChunk = (startLine: number, startCol: number): void => {
    let text = "";
    while (i < source.length) {
      const ch = source[i]!;
      if (ch === "\\") {
        text += ch;
        advance();
        if (i < source.length) {
          text += source[i]!;
          advance();
        }
        continue;
      }
      if (ch === "`") {
        advance();
        tokens.push({
          kind: "template",
          value: text,
          line: startLine,
          column: startCol,
        });
        return;
      }
      if (ch === "$" && source[i + 1] === "{") {
        tokens.push({
          kind: "template",
          value: text,
          line: startLine,
          column: startCol,
        });
        const bl = line;
        const bc = column;
        advance(2);
        tokens.push({ kind: "punct", value: "${", line: bl, column: bc });
        templateBraceDepth.push(0);
        return;
      }
      text += ch;
      advance();
    }
    tokens.push({
      kind: "template",
      value: text,
      line: startLine,
      column: startCol,
    });
  };

  while (i < source.length) {
    const ch = source[i]!;
    if (
      ch === " " ||
      ch === "\t" ||
      ch === "\r" ||
      ch === "\n" ||
      ch === "\f"
    ) {
      advance();
      continue;
    }
    const next = source[i + 1];
    // Line comment
    if (ch === "/" && next === "/") {
      advance(2);
      while (i < source.length && source[i] !== "\n" && source[i] !== "\r") {
        advance();
      }
      continue;
    }
    // Block comment
    if (ch === "/" && next === "*") {
      advance(2);
      while (
        i < source.length &&
        !(source[i] === "*" && source[i + 1] === "/")
      ) {
        advance();
      }
      if (i < source.length) advance(2);
      continue;
    }
    const tokLine = line;
    const tokCol = column;
    // String literal
    if (ch === "'" || ch === '"') {
      const quote = ch;
      advance();
      let value = "";
      while (i < source.length) {
        const sc = source[i]!;
        if (sc === "\\") {
          advance();
          if (i < source.length) {
            value += source[i]!;
            advance();
          }
          continue;
        }
        if (sc === quote) {
          advance();
          break;
        }
        value += sc;
        advance();
      }
      tokens.push({ kind: "string", value, line: tokLine, column: tokCol });
      continue;
    }
    // Template literal
    if (ch === "`") {
      advance();
      scanTemplateChunk(tokLine, tokCol);
      continue;
    }
    // Closing brace inside template expression resumes template scanning
    if (ch === "}" && templateBraceDepth.length > 0) {
      const top = templateBraceDepth[templateBraceDepth.length - 1]!;
      if (top === 0) {
        templateBraceDepth.pop();
        advance();
        tokens.push({
          kind: "punct",
          value: "}",
          line: tokLine,
          column: tokCol,
        });
        scanTemplateChunk(line, column);
        continue;
      }
      templateBraceDepth[templateBraceDepth.length - 1] = top - 1;
      advance();
      tokens.push({ kind: "punct", value: "}", line: tokLine, column: tokCol });
      continue;
    }
    if (ch === "{" && templateBraceDepth.length > 0) {
      templateBraceDepth[templateBraceDepth.length - 1]! += 1;
      advance();
      tokens.push({ kind: "punct", value: "{", line: tokLine, column: tokCol });
      continue;
    }
    // Regex literal
    if (ch === "/" && canStartRegex(tokens[tokens.length - 1])) {
      let inClass = false;
      let raw = "/";
      advance();
      while (i < source.length) {
        const rc = source[i]!;
        if (rc === "\n" || rc === "\r") break;
        if (rc === "\\") {
          raw += rc;
          advance();
          if (i < source.length) {
            raw += source[i]!;
            advance();
          }
          continue;
        }
        if (rc === "[") inClass = true;
        else if (rc === "]") inClass = false;
        else if (rc === "/" && !inClass) {
          raw += "/";
          advance();
          while (i < source.length && isIdentStart(source[i]!)) {
            raw += source[i]!;
            advance();
          }
          break;
        }
        raw += rc;
        advance();
      }
      tokens.push({ kind: "regex", value: raw, line: tokLine, column: tokCol });
      continue;
    }
    // Identifier / keyword
    if (isIdentStart(ch)) {
      let ident = "";
      while (i < source.length && isIdentPart(source[i]!)) {
        ident += source[i]!;
        advance();
      }
      tokens.push({
        kind: "ident",
        value: ident,
        line: tokLine,
        column: tokCol,
      });
      continue;
    }
    // Number literal
    if (isDigit(ch)) {
      let num = "";
      while (
        i < source.length &&
        (isIdentPart(source[i]!) || source[i] === ".")
      ) {
        num += source[i]!;
        advance();
      }
      tokens.push({
        kind: "number",
        value: num,
        line: tokLine,
        column: tokCol,
      });
      continue;
    }
    // Multi-char punctuation relevant to tokenization
    if (ch === "?" && next === "." && !isDigit(source[i + 2] ?? "")) {
      advance(2);
      tokens.push({
        kind: "punct",
        value: "?.",
        line: tokLine,
        column: tokCol,
      });
      continue;
    }
    if (ch === "=" && next === ">") {
      advance(2);
      tokens.push({
        kind: "punct",
        value: "=>",
        line: tokLine,
        column: tokCol,
      });
      continue;
    }
    if ((ch === "+" && next === "+") || (ch === "-" && next === "-")) {
      advance(2);
      tokens.push({
        kind: "punct",
        value: ch + next,
        line: tokLine,
        column: tokCol,
      });
      continue;
    }
    if (ch === "." && next === "." && source[i + 2] === ".") {
      advance(3);
      tokens.push({
        kind: "punct",
        value: "...",
        line: tokLine,
        column: tokCol,
      });
      continue;
    }
    advance();
    tokens.push({ kind: "punct", value: ch, line: tokLine, column: tokCol });
  }
  return tokens;
}

const isMemberDot = (tok: Token | undefined): boolean =>
  tok?.kind === "punct" && (tok.value === "." || tok.value === "?.");

const isPunct = (tok: Token | undefined, value: string): boolean =>
  tok?.kind === "punct" && tok.value === value;

const isIdent = (tok: Token | undefined, value?: string): boolean =>
  tok?.kind === "ident" && (value === undefined || tok.value === value);

function findMatching(
  tokens: readonly Token[],
  openIdx: number,
  open: string,
  close: string,
): number {
  let depth = 0;
  for (let idx = openIdx; idx < tokens.length; idx += 1) {
    const tok = tokens[idx]!;
    if (tok.kind === "punct") {
      if (tok.value === open) depth += 1;
      else if (tok.value === close) {
        depth -= 1;
        if (depth === 0) return idx;
      }
    }
  }
  return tokens.length - 1;
}

/** Find the opening `{` of a function declaration body after its parameter list `(...)`. */
function findFunctionBodySpan(
  tokens: readonly Token[],
  afterNameIdx: number,
): [number, number] | undefined {
  let cursor = afterNameIdx;
  if (isPunct(tokens[cursor], "(")) {
    cursor = findMatching(tokens, cursor, "(", ")") + 1;
  }
  while (cursor < tokens.length && !isPunct(tokens[cursor], "{")) {
    if (isPunct(tokens[cursor], ";")) return undefined;
    cursor += 1;
  }
  if (!isPunct(tokens[cursor], "{")) return undefined;
  return [cursor, findMatching(tokens, cursor, "{", "}")];
}

/** Find the token span `[start, end]` of an exported function/const initializer body. */
function findDeclarationEnd(
  tokens: readonly Token[],
  startIdx: number,
): number {
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  for (let idx = startIdx; idx < tokens.length; idx += 1) {
    const tok = tokens[idx]!;
    if (tok.kind === "punct") {
      if (tok.value === "(") depthParen += 1;
      else if (tok.value === ")") depthParen = Math.max(0, depthParen - 1);
      else if (tok.value === "[") depthBracket += 1;
      else if (tok.value === "]") depthBracket = Math.max(0, depthBracket - 1);
      else if (tok.value === "{") depthBrace += 1;
      else if (tok.value === "}") {
        if (depthBrace === 1 && depthParen === 0 && depthBracket === 0) {
          return idx;
        }
        depthBrace = Math.max(0, depthBrace - 1);
      } else if (
        tok.value === ";" &&
        depthParen === 0 &&
        depthBracket === 0 &&
        depthBrace === 0
      ) {
        return idx;
      }
    }
  }
  return tokens.length - 1;
}

interface StaticAnalysis {
  hasCheck: boolean;
  hasRun: boolean;
  detectedWrites: {
    permission: RoutineScriptWrite;
    line: number;
    column: number;
  }[];
  detectedAiCalls: number;
  detectedLoops: number;
  issues: ScriptAstIssue[];
}

function analyzeScriptTokens(
  script: string,
  declaredSet: ReadonlySet<RoutineScriptWrite>,
): StaticAnalysis {
  const tokens = tokenizeEsm(script);
  const issues: ScriptAstIssue[] = [];
  const detectedWrites: StaticAnalysis["detectedWrites"] = [];
  let detectedAiCalls = 0;
  let detectedLoops = 0;
  let hasCheck = false;
  let hasRun = false;

  // Bindings tracked from allowed module imports and simple destructuring aliases.
  const routineRoots = new Set<string>();
  const aiRoots = new Set<string>();
  const routineModuleNamespaces = new Set<string>();
  const aiModuleNamespaces = new Set<string>();
  const routineSubAliases = new Map<string, string>(); // local -> "tasks" | "conversations" | "artifacts"
  const aiMethodAliases = new Map<string, string>(); // local -> "ask" | "plan" | "delegate" | "agent"
  const writeMethodAliases = new Map<string, RoutineScriptWrite>(); // local -> permission
  const routineCheckForbiddenAliases = new Set<string>();

  const checkSpans: [number, number][] = [];
  const namedDeclSpans = new Map<string, [number, number]>();
  const exportedCheckAliases: string[] = [];

  // Pass 1: collect imports, exports, simple aliases, and function/const spans for check().
  let topDepth = 0;
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const tok = tokens[idx]!;
    if (tok.kind === "punct") {
      if (tok.value === "{" || tok.value === "${") topDepth += 1;
      else if (tok.value === "}") topDepth = Math.max(0, topDepth - 1);
      continue;
    }

    // Track static import clauses at module top level.
    if (topDepth === 0 && isIdent(tok, "import")) {
      let fromIdx = -1;
      for (let j = idx + 1; j < tokens.length; j += 1) {
        if (isPunct(tokens[j], ";")) break;
        if (isIdent(tokens[j], "from") && tokens[j + 1]?.kind === "string") {
          fromIdx = j;
          break;
        }
      }
      if (fromIdx !== -1) {
        const specifier = tokens[fromIdx + 1]!.value;
        if (ALLOWED_ROUTINE_IMPORTS.has(specifier)) {
          const clause = tokens.slice(idx + 1, fromIdx);
          // Default import check: `import eta from "eta:routine"` (or any default import on these modules).
          const first = clause[0];
          if (isIdent(first) && !isIdent(first, "type")) {
            issues.push({
              code: "forbidden_import_name",
              specifier,
              line: first!.line,
              column: first!.column,
              message: `default import "${first!.value}" from "${specifier}" is not allowed; use named imports`,
            });
          }
          // Namespace import: `import * as mod from "eta:routine"`
          if (
            isPunct(clause[0], "*") &&
            isIdent(clause[1], "as") &&
            isIdent(clause[2])
          ) {
            const ns = clause[2]!.value;
            if (specifier === "eta:routine") routineModuleNamespaces.add(ns);
            if (specifier === "eta:ai") aiModuleNamespaces.add(ns);
          }
          // Named imports: `import { routine as r, ... } from "eta:routine"`
          const braceOpen = clause.findIndex((t) => isPunct(t, "{"));
          if (braceOpen !== -1) {
            const braceClose = findMatching(clause, braceOpen, "{", "}");
            let k = braceOpen + 1;
            while (k < braceClose) {
              if (isPunct(clause[k], ",")) {
                k += 1;
                continue;
              }
              const imported = clause[k];
              if (!isIdent(imported)) {
                k += 1;
                continue;
              }
              let local = imported!;
              if (isIdent(clause[k + 1], "as") && isIdent(clause[k + 2])) {
                local = clause[k + 2]!;
                k += 3;
              } else {
                k += 1;
              }
              if (imported!.value === "eta" || local.value === "eta") {
                issues.push({
                  code: "forbidden_import_name",
                  specifier,
                  line: imported!.line,
                  column: imported!.column,
                  message: `importing "eta" from "${specifier}" is forbidden`,
                });
                continue;
              }
              if (
                specifier === "eta:routine" &&
                imported!.value === "routine"
              ) {
                routineRoots.add(local.value);
              } else if (specifier === "eta:ai" && imported!.value === "ai") {
                aiRoots.add(local.value);
              }
            }
          }
        }
        idx = fromIdx + 1;
        continue;
      }
    }

    // Track top-level non-exported declarations so `export { fn as check }` can be purity-checked.
    if (
      topDepth === 0 &&
      isIdent(tok, "async") &&
      isIdent(tokens[idx + 1], "function") &&
      isIdent(tokens[idx + 2])
    ) {
      const name = tokens[idx + 2]!.value;
      const span = findFunctionBodySpan(tokens, idx + 3);
      if (span !== undefined) namedDeclSpans.set(name, span);
    } else if (
      topDepth === 0 &&
      isIdent(tok, "function") &&
      isIdent(tokens[idx + 1])
    ) {
      const name = tokens[idx + 1]!.value;
      const span = findFunctionBodySpan(tokens, idx + 2);
      if (span !== undefined) namedDeclSpans.set(name, span);
    } else if (
      topDepth === 0 &&
      (isIdent(tok, "const") || isIdent(tok, "let") || isIdent(tok, "var")) &&
      isIdent(tokens[idx + 1]) &&
      isPunct(tokens[idx + 2], "=")
    ) {
      namedDeclSpans.set(tokens[idx + 1]!.value, [
        idx + 3,
        findDeclarationEnd(tokens, idx + 3),
      ]);
    }

    // Track exports at top level.
    if (topDepth === 0 && isIdent(tok, "export")) {
      const next = tokens[idx + 1];
      if (isIdent(next, "default")) {
        hasRun = true;
      } else if (isIdent(next, "function") && isIdent(tokens[idx + 2])) {
        const name = tokens[idx + 2]!.value;
        if (name === "run") hasRun = true;
        if (name === "check") {
          hasCheck = true;
          const span = findFunctionBodySpan(tokens, idx + 3);
          if (span !== undefined) checkSpans.push(span);
        }
      } else if (
        isIdent(next, "async") &&
        isIdent(tokens[idx + 2], "function") &&
        isIdent(tokens[idx + 3])
      ) {
        const name = tokens[idx + 3]!.value;
        if (name === "run") hasRun = true;
        if (name === "check") {
          hasCheck = true;
          const span = findFunctionBodySpan(tokens, idx + 4);
          if (span !== undefined) checkSpans.push(span);
        }
      } else if (
        (isIdent(next, "const") ||
          isIdent(next, "let") ||
          isIdent(next, "var")) &&
        isIdent(tokens[idx + 2])
      ) {
        const name = tokens[idx + 2]!.value;
        if (name === "run") hasRun = true;
        if (name === "check") {
          hasCheck = true;
          const eqIdx = tokens.findIndex(
            (t, j) => j > idx + 2 && isPunct(t, "="),
          );
          if (eqIdx !== -1) {
            checkSpans.push([eqIdx + 1, findDeclarationEnd(tokens, eqIdx + 1)]);
          }
        }
      } else if (isPunct(next, "{")) {
        const closeIdx = findMatching(tokens, idx + 1, "{", "}");
        let k = idx + 2;
        while (k < closeIdx) {
          if (isPunct(tokens[k], ",")) {
            k += 1;
            continue;
          }
          const orig = tokens[k];
          if (!isIdent(orig)) {
            k += 1;
            continue;
          }
          let exported = orig!.value;
          if (isIdent(tokens[k + 1], "as") && isIdent(tokens[k + 2])) {
            exported = tokens[k + 2]!.value;
            k += 3;
          } else {
            k += 1;
          }
          if (exported === "run" || exported === "default") hasRun = true;
          if (exported === "check") {
            hasCheck = true;
            exportedCheckAliases.push(orig!.value);
          }
        }
      }
    }

    // Track simple destructuring / member aliases from `routine`, `ai`, and their sub-namespaces.
    if (
      (isIdent(tok, "const") || isIdent(tok, "let") || isIdent(tok, "var")) &&
      isIdent(tokens[idx + 1]) &&
      isPunct(tokens[idx + 2], "=") &&
      isIdent(tokens[idx + 3])
    ) {
      const lhs = tokens[idx + 1]!.value;
      const rhs = tokens[idx + 3]!.value;
      if (isMemberDot(tokens[idx + 4]) && isIdent(tokens[idx + 5])) {
        const prop = tokens[idx + 5]!.value;
        if (routineModuleNamespaces.has(rhs) && prop === "routine") {
          routineRoots.add(lhs);
        } else if (aiModuleNamespaces.has(rhs) && prop === "ai") {
          aiRoots.add(lhs);
        } else if (routineRoots.has(rhs) && ROUTINE_SUB_NAMESPACES.has(prop)) {
          routineSubAliases.set(lhs, prop);
        }
      } else if (routineRoots.has(rhs)) {
        routineRoots.add(lhs);
      } else if (aiRoots.has(rhs)) {
        aiRoots.add(lhs);
      }
    }

    if (
      (isIdent(tok, "const") || isIdent(tok, "let") || isIdent(tok, "var")) &&
      isPunct(tokens[idx + 1], "{")
    ) {
      const closeIdx = findMatching(tokens, idx + 1, "{", "}");
      if (isPunct(tokens[closeIdx + 1], "=") && isIdent(tokens[closeIdx + 2])) {
        const sourceIdent = tokens[closeIdx + 2]!.value;
        const propAfter =
          isMemberDot(tokens[closeIdx + 3]) && isIdent(tokens[closeIdx + 4])
            ? tokens[closeIdx + 4]!.value
            : undefined;
        let k = idx + 2;
        while (k < closeIdx) {
          if (isPunct(tokens[k], ",")) {
            k += 1;
            continue;
          }
          const keyTok = tokens[k];
          if (!isIdent(keyTok)) {
            k += 1;
            continue;
          }
          let localName = keyTok!.value;
          if (isPunct(tokens[k + 1], ":") && isIdent(tokens[k + 2])) {
            localName = tokens[k + 2]!.value;
            k += 3;
          } else {
            k += 1;
          }
          if (
            (routineRoots.has(sourceIdent) && propAfter === undefined) ||
            (routineModuleNamespaces.has(sourceIdent) &&
              propAfter === "routine")
          ) {
            if (ROUTINE_SUB_NAMESPACES.has(keyTok!.value)) {
              routineSubAliases.set(localName, keyTok!.value);
            }
            if (ROUTINE_CHECK_FORBIDDEN.has(keyTok!.value)) {
              routineCheckForbiddenAliases.add(localName);
            }
          } else if (
            routineRoots.has(sourceIdent) &&
            propAfter !== undefined &&
            ROUTINE_SUB_NAMESPACES.has(propAfter)
          ) {
            const perm = ROUTINE_WRITE_METHODS.get(
              `${propAfter}.${keyTok!.value}`,
            );
            if (perm !== undefined) writeMethodAliases.set(localName, perm);
          } else if (
            routineSubAliases.has(sourceIdent) &&
            propAfter === undefined
          ) {
            const ns = routineSubAliases.get(sourceIdent)!;
            const perm = ROUTINE_WRITE_METHODS.get(`${ns}.${keyTok!.value}`);
            if (perm !== undefined) writeMethodAliases.set(localName, perm);
          } else if (
            routineModuleNamespaces.has(sourceIdent) &&
            propAfter === undefined &&
            keyTok!.value === "routine"
          ) {
            routineRoots.add(localName);
          } else if (
            aiModuleNamespaces.has(sourceIdent) &&
            propAfter === undefined &&
            keyTok!.value === "ai"
          ) {
            aiRoots.add(localName);
          } else if (
            (aiRoots.has(sourceIdent) && propAfter === undefined) ||
            (aiModuleNamespaces.has(sourceIdent) && propAfter === "ai")
          ) {
            if (AI_METHODS.has(keyTok!.value)) {
              aiMethodAliases.set(localName, keyTok!.value);
            }
          }
        }
      }
    }
  }

  for (const name of exportedCheckAliases) {
    const span = namedDeclSpans.get(name);
    if (span !== undefined) checkSpans.push(span);
  }

  const isInsideCheck = (idx: number): boolean =>
    checkSpans.some(([start, end]) => idx >= start && idx <= end);

  const recordWrite = (
    permission: RoutineScriptWrite,
    tok: Token,
    idx: number,
  ): void => {
    detectedWrites.push({ permission, line: tok.line, column: tok.column });
    if (isInsideCheck(idx)) {
      issues.push({
        code: "check_side_effect",
        line: tok.line,
        column: tok.column,
        message: `write "${permission}" is not allowed inside check(ctx) at ${tok.line}:${tok.column}`,
      });
    }
    if (!declaredSet.has(permission)) {
      issues.push({
        code: "undeclared_write",
        line: tok.line,
        column: tok.column,
        message: `write permission "${permission}" used at ${tok.line}:${tok.column} is not declared in execution.writes`,
      });
    }
  };

  const flagDynamicAccess = (openBracketIdx: number, label: string): void => {
    const afterOpen = tokens[openBracketIdx + 1];
    const afterVal = tokens[openBracketIdx + 2];
    if (afterOpen?.kind === "string" && isPunct(afterVal, "]")) return;
    issues.push({
      code: "dynamic_capability_access",
      line: tokens[openBracketIdx]!.line,
      column: tokens[openBracketIdx]!.column,
      message: `dynamic property access on ${label} is not allowed at ${tokens[openBracketIdx]!.line}:${tokens[openBracketIdx]!.column}`,
    });
  };

  // Pass 2: detect capability writes, dynamic access, check() purity, AI calls, and loops.
  const doBlockEndBraces = new Set<number>();
  const doPendingSimpleWhile = new Set<number>();
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const tok = tokens[idx]!;
    if (!isIdent(tok)) continue;
    const prev = tokens[idx - 1];
    if (isMemberDot(prev)) continue;

    // Loop counting: `for`, `do`, and standalone `while` (skip trailing `while` of `do ... while`).
    if (tok.value === "for") {
      detectedLoops += 1;
      continue;
    }
    if (tok.value === "do") {
      detectedLoops += 1;
      const bodyStart = tokens[idx + 1];
      if (isPunct(bodyStart, "{")) {
        doBlockEndBraces.add(findMatching(tokens, idx + 1, "{", "}"));
      } else {
        for (let j = idx + 1; j < tokens.length; j += 1) {
          if (isIdent(tokens[j], "while")) {
            doPendingSimpleWhile.add(j);
            break;
          }
        }
      }
      continue;
    }
    if (tok.value === "while") {
      const prevIsDoClose =
        prev !== undefined &&
        isPunct(prev, "}") &&
        doBlockEndBraces.has(idx - 1);
      if (!prevIsDoClose && !doPendingSimpleWhile.has(idx)) {
        detectedLoops += 1;
      }
      continue;
    }

    // Direct module namespace root: `rMod.routine...` or `aMod.ai...`
    let rootKind: "routine" | "ai" | undefined;
    let baseIdx = idx;
    if (routineRoots.has(tok.value)) {
      rootKind = "routine";
    } else if (aiRoots.has(tok.value)) {
      rootKind = "ai";
    } else if (
      routineModuleNamespaces.has(tok.value) &&
      isMemberDot(tokens[idx + 1]) &&
      isIdent(tokens[idx + 2], "routine")
    ) {
      rootKind = "routine";
      baseIdx = idx + 2;
    } else if (
      aiModuleNamespaces.has(tok.value) &&
      isMemberDot(tokens[idx + 1]) &&
      isIdent(tokens[idx + 2], "ai")
    ) {
      rootKind = "ai";
      baseIdx = idx + 2;
    }

    if (rootKind === "routine") {
      if (isPunct(tokens[baseIdx + 1], "[")) {
        flagDynamicAccess(baseIdx + 1, "routine");
        continue;
      }
      if (!isMemberDot(tokens[baseIdx + 1]) || !isIdent(tokens[baseIdx + 2])) {
        continue;
      }
      const subTok = tokens[baseIdx + 2]!;
      if (
        ROUTINE_CHECK_FORBIDDEN.has(subTok.value) &&
        isPunct(tokens[baseIdx + 3], "(")
      ) {
        if (isInsideCheck(idx)) {
          issues.push({
            code: "check_side_effect",
            line: subTok.line,
            column: subTok.column,
            message: `routine.${subTok.value}() is not allowed inside check(ctx) at ${subTok.line}:${subTok.column}`,
          });
        }
        continue;
      }
      if (ROUTINE_SUB_NAMESPACES.has(subTok.value)) {
        if (isPunct(tokens[baseIdx + 3], "[")) {
          flagDynamicAccess(baseIdx + 3, `routine.${subTok.value}`);
          continue;
        }
        if (isMemberDot(tokens[baseIdx + 3]) && isIdent(tokens[baseIdx + 4])) {
          const methodTok = tokens[baseIdx + 4]!;
          const perm = ROUTINE_WRITE_METHODS.get(
            `${subTok.value}.${methodTok.value}`,
          );
          if (perm !== undefined && isPunct(tokens[baseIdx + 5], "(")) {
            recordWrite(perm, methodTok, idx);
          }
        }
      }
      continue;
    }

    if (rootKind === "ai") {
      if (isPunct(tokens[baseIdx + 1], "[")) {
        flagDynamicAccess(baseIdx + 1, "ai");
        continue;
      }
      if (!isMemberDot(tokens[baseIdx + 1]) || !isIdent(tokens[baseIdx + 2])) {
        continue;
      }
      const methodTok = tokens[baseIdx + 2]!;
      if (
        AI_METHODS.has(methodTok.value) &&
        isPunct(tokens[baseIdx + 3], "(")
      ) {
        detectedAiCalls += 1;
        if (isInsideCheck(idx)) {
          issues.push({
            code: "check_side_effect",
            line: methodTok.line,
            column: methodTok.column,
            message: `ai.${methodTok.value}() is not allowed inside check(ctx) at ${methodTok.line}:${methodTok.column}`,
          });
        }
        if (methodTok.value === "delegate") {
          recordWrite("ai.delegate", methodTok, idx);
        }
      }
      continue;
    }

    // Destructured sub-namespace: `tasks.comment(...)`
    const subNs = routineSubAliases.get(tok.value);
    if (subNs !== undefined) {
      if (isPunct(tokens[idx + 1], "[")) {
        flagDynamicAccess(idx + 1, subNs);
        continue;
      }
      if (isMemberDot(tokens[idx + 1]) && isIdent(tokens[idx + 2])) {
        const methodTok = tokens[idx + 2]!;
        const perm = ROUTINE_WRITE_METHODS.get(`${subNs}.${methodTok.value}`);
        if (perm !== undefined && isPunct(tokens[idx + 3], "(")) {
          recordWrite(perm, methodTok, idx);
        }
      }
      continue;
    }

    // Destructured write helper: `comment(...)`
    const directWrite = writeMethodAliases.get(tok.value);
    if (directWrite !== undefined && isPunct(tokens[idx + 1], "(")) {
      recordWrite(directWrite, tok, idx);
      continue;
    }

    // Destructured AI helper: `ask(...)`, `agent(...)`, `delegate(...)`
    const directAi = aiMethodAliases.get(tok.value);
    if (directAi !== undefined && isPunct(tokens[idx + 1], "(")) {
      detectedAiCalls += 1;
      if (isInsideCheck(idx)) {
        issues.push({
          code: "check_side_effect",
          line: tok.line,
          column: tok.column,
          message: `ai.${directAi}() is not allowed inside check(ctx) at ${tok.line}:${tok.column}`,
        });
      }
      if (directAi === "delegate") {
        recordWrite("ai.delegate", tok, idx);
      }
      continue;
    }

    if (
      routineCheckForbiddenAliases.has(tok.value) &&
      isPunct(tokens[idx + 1], "(") &&
      isInsideCheck(idx)
    ) {
      issues.push({
        code: "check_side_effect",
        line: tok.line,
        column: tok.column,
        message: `routine.${tok.value}() is not allowed inside check(ctx) at ${tok.line}:${tok.column}`,
      });
    }
  }

  return {
    hasCheck,
    hasRun,
    detectedWrites,
    detectedAiCalls,
    detectedLoops,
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
  const imports: string[] = [];
  let syntaxOk = false;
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
      syntaxOk = true;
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

  let hasCheck = false;
  let hasRun = false;
  let detectedWrites: ScriptAstAuditResult["detectedWrites"] = [];
  let detectedAiCalls = 0;
  let detectedLoops = 0;

  if (syntaxOk) {
    const analysis = analyzeScriptTokens(script, declaredSet);
    hasCheck = analysis.hasCheck;
    hasRun = analysis.hasRun;
    detectedWrites = analysis.detectedWrites;
    detectedAiCalls = analysis.detectedAiCalls;
    detectedLoops = analysis.detectedLoops;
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
    budgets,
    issues,
  };
}
