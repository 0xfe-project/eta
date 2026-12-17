/**
 * Gate 1: TLA+/TLC formal verification for Code-First `execution.mode = "script"` routines.
 *
 * Supports:
 * 1. Auto-generating `.tla` + `.cfg` from a declarative `RoutineWorkflowGraph` covering all 5
 *    mandatory properties: BoundedTermination, BudgetUpperBounds, IdempotentWrites (under restart
 *    or concurrent ticks), NoBlackHoleStates, and NoSelfTriggerCycle.
 * 2. Running external `tlc` / `java -cp tla2tools.jar tlc2.TLC` when installed on the host
 *    (configurable via `ETA_TLC_BIN`, `ETA_TLA2TOOLS_JAR`, or `TlcRunnerOptions.command`).
 * 3. Running an embedded pure-TS explicit-state TLA+ model checker (BFS safety + Tarjan SCC
 *    liveness/lasso cycle detection) when external TLC is absent or `mode: "builtin"`.
 */
import type {
  NormalizedRoutineScriptBudgets,
  RoutineTlaSpec,
  RoutineWorkflowGraph,
  ScriptTlaResult,
  TlcCounterexampleStep,
} from "@eta/client-contracts";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

export interface TlcRunnerOptions {
  /** `"auto"` (default) uses external `tlc` when available, falling back to `"builtin"`. */
  mode?: "auto" | "external" | "builtin";
  /** Explicit TLC invocation command prefix (e.g. `["/path/to/tlc"]`), mainly for tests. */
  command?: readonly string[];
  timeoutMs?: number;
  maxStates?: number;
}

const DEFAULT_TLC_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_STATES = 10_000;
const DEFAULT_GRAPH_MAX_ITEMS = 5;
const MAX_GRAPH_ITEMS = 50;
const IDENT_RE = /^[A-Z_]\w*$/i;

// ---- Declarative Workflow Graph -> TLA+ / .cfg Compiler -----------------------------------------

const tlaString = (value: string): string =>
  `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

const tlaSet = (items: readonly string[]): string =>
  items.length === 0 ? "{}" : `{${items.map(tlaString).join(", ")}}`;

const sanitizeActionIdent = (raw: string): string =>
  raw.replaceAll(/\W+/g, "_").replace(/^(\d)/, "S_$1");

export function compileWorkflowGraphToTla(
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
    const nextList = fromState.next ?? [];
    for (const toName of nextList) {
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
      const hasTargets = rawTargets.length > 0;
      const targetsLit = tlaSet(rawTargets);
      const nextOutcome = toState.terminal ?? "pending";
      const triggersSelfExpr =
        toState.triggersSelf === true ||
        (options.triggerTarget !== undefined &&
          rawTargets.includes(options.triggerTarget) &&
          toState.idempotent !== true)
          ? "TRUE"
          : "triggeredSelf";

      const lines: string[] = [`${actionName} ==`];
      lines.push(`  /\\ pc = ${tlaString(fromName)}`);
      if (fromState.loopGuard === "items" && toState.terminal === undefined) {
        lines.push(`  /\\ itemsLeft > 0`);
        lines.push(`  /\\ itemsLeft' = itemsLeft - 1`);
      } else if (
        fromState.loopGuard === "items" &&
        toState.terminal !== undefined
      ) {
        lines.push(`  /\\ itemsLeft = 0`);
        lines.push(`  /\\ itemsLeft' = itemsLeft`);
      } else {
        lines.push(`  /\\ UNCHANGED itemsLeft`);
      }
      lines.push(`  /\\ pc' = ${tlaString(toName)}`);
      lines.push(`  /\\ aiCalls' = aiCalls + ${addAi}`);

      if (!hasTargets) {
        lines.push(`  /\\ writes' = writes + ${addWrites}`);
        lines.push(`  /\\ UNCHANGED <<writtenTargets, duplicateWrites>>`);
      } else if (toState.idempotent === true) {
        lines.push(`  /\\ IF ${targetsLit} \\subseteq writtenTargets`);
        lines.push(`     THEN /\\ writes' = writes`);
        lines.push(
          `          /\\ UNCHANGED <<writtenTargets, duplicateWrites>>`,
        );
        lines.push(`     ELSE /\\ writes' = writes + ${addWrites}`);
        lines.push(
          `          /\\ writtenTargets' = writtenTargets \\cup ${targetsLit}`,
        );
        lines.push(`          /\\ UNCHANGED duplicateWrites`);
      } else {
        lines.push(`  /\\ writes' = writes + ${addWrites}`);
        lines.push(
          `  /\\ writtenTargets' = writtenTargets \\cup ${targetsLit}`,
        );
        lines.push(
          `  /\\ duplicateWrites' = IF (${targetsLit} \\cap writtenTargets) # {} THEN duplicateWrites + 1 ELSE duplicateWrites`,
        );
      }

      lines.push(`  /\\ triggeredSelf' = ${triggersSelfExpr}`);
      lines.push(`  /\\ outcome' = ${tlaString(nextOutcome)}`);
      lines.push(`  /\\ UNCHANGED restarted`);
      actionDefs.push(lines.join("\n"));
    }
  }

  // Simulate host restart or concurrent tick re-entering from `initial` after writes occurred.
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

  // Terminal states stutter cleanly so TLC weak fairness does not deadlock on completion.
  const terminalStutter = [
    "TerminalStutter ==",
    `  /\\ pc \\in TerminalStates`,
    "  /\\ UNCHANGED vars",
  ].join("\n");

  const nextArms = [
    ...actionNames,
    "RestartOrConcurrentTick",
    "TerminalStutter",
  ];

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
    ...nextArms.map((arm) => `  \\/ ${arm}`),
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
    "  BudgetUpperBounds",
    "  IdempotentWrites",
    "  NoBlackHoleStates",
    "  NoSelfTriggerCycle",
    "PROPERTIES",
    "  BoundedTermination",
    "",
  ].join("\n");

  return { tla, cfg, moduleName };
}

// ---- External TLC Runner ------------------------------------------------------------------------

function parseTlcOutput(
  rawOutput: string,
  exitCode: number,
): Omit<ScriptTlaResult, "tla" | "cfg" | "engine"> {
  const statesMatch =
    /(\d+)\s+states generated,\s+(\d+)\s+distinct states found/i.exec(
      rawOutput,
    );
  const statesExplored = statesMatch ? Number(statesMatch[1]) : 0;
  const distinctStates = statesMatch ? Number(statesMatch[2]) : 0;

  if (
    exitCode === 0 &&
    !/Error:/i.test(rawOutput) &&
    !/violated/i.test(rawOutput)
  ) {
    return {
      ok: true,
      skipped: false,
      statesExplored,
      distinctStates,
      rawOutput,
    };
  }

  let violatedProperty: string | undefined;
  const invMatch = /Error:\s*Invariant\s+(\w+)\s+is violated/i.exec(rawOutput);
  const propMatch =
    /Error:\s*Temporal properties were violated\.\s*(?:Property\s+(\w+))?/i.exec(
      rawOutput,
    );
  if (invMatch) violatedProperty = invMatch[1];
  else if (/Deadlock reached/i.test(rawOutput))
    violatedProperty = "NoBlackHoleStates";
  else if (propMatch) violatedProperty = propMatch[1] ?? "BoundedTermination";

  const counterexample: TlcCounterexampleStep[] = [];
  const stateHeader =
    /^(?:State\s+(\d+)|Back to state\s+(\d+)):\s*(?:<([^>]*)>)?/gm;
  const headers: {
    stateNumber: number;
    action: string;
    start: number;
    bodyStart: number;
  }[] = [];
  for (;;) {
    const m = stateHeader.exec(rawOutput);
    if (m === null) break;
    const isBack = m[2] !== undefined;
    const num = Number(m[1] ?? m[2]);
    const rawAction = m[3]?.trim() ?? "";
    headers.push({
      stateNumber: num,
      action: isBack
        ? `Back to state ${num}${rawAction ? `: ${rawAction}` : ""}`
        : rawAction,
      start: m.index,
      bodyStart: m.index + m[0].length,
    });
  }
  for (let idx = 0; idx < headers.length; idx++) {
    const h = headers[idx]!;
    const end =
      idx + 1 < headers.length ? headers[idx + 1]!.start : rawOutput.length;
    const body = rawOutput.slice(h.bodyStart, end);
    const variables: Record<string, unknown> = {};
    for (const line of body.split(/\r?\n/)) {
      const cleaned = line.trim().replace(/^\/\\\s*/, "");
      const eq = cleaned.indexOf("=");
      if (eq > 0) {
        const key = cleaned.slice(0, eq).trim();
        const val = cleaned.slice(eq + 1).trim();
        if (/^\w+$/.test(key) && val !== "") {
          variables[key] = val;
        }
      }
    }
    counterexample.push({
      stateNumber: h.stateNumber,
      action: h.action,
      variables,
    });
  }

  const errorLine =
    rawOutput
      .split(/\r?\n/)
      .find((line) => /^Error:/i.test(line.trim()))
      ?.trim() ?? `TLC exited with code ${exitCode}`;

  return {
    ok: false,
    skipped: false,
    statesExplored,
    distinctStates,
    ...(violatedProperty === undefined ? {} : { violatedProperty }),
    error: errorLine,
    ...(counterexample.length === 0 ? {} : { counterexample }),
    rawOutput,
  };
}

function resolveTlcCommand(
  options: TlcRunnerOptions,
): readonly string[] | undefined {
  if (options.command && options.command.length > 0) return options.command;
  const envBin = process.env.ETA_TLC_BIN?.trim();
  if (envBin) return [envBin];
  const onPath = Bun.which("tlc");
  if (onPath) return [onPath];
  const jar = process.env.ETA_TLA2TOOLS_JAR?.trim();
  const java = Bun.which("java");
  if (jar && java) return [java, "-XX:+UseParallelGC", "-cp", jar, "tlc2.TLC"];
  return undefined;
}

export async function runExternalTlc(input: {
  tla: string;
  cfg: string;
  moduleName: string;
  command: readonly string[];
  timeoutMs?: number;
}): Promise<ScriptTlaResult> {
  const dir = await mkdtemp(join(tmpdir(), "eta-tlc-"));
  const tlaPath = join(dir, `${input.moduleName}.tla`);
  const cfgPath = join(dir, `${input.moduleName}.cfg`);
  const timeoutMs = input.timeoutMs ?? DEFAULT_TLC_TIMEOUT_MS;
  try {
    await writeFile(tlaPath, input.tla, "utf8");
    await writeFile(cfgPath, input.cfg, "utf8");
    const proc = Bun.spawn(
      [
        ...input.command,
        "-deadlock",
        "-cleanup",
        "-workers",
        "1",
        "-config",
        cfgPath,
        tlaPath,
      ],
      {
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, timeoutMs);
    try {
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      const combined = [stdout, stderr].filter(Boolean).join("\n");
      if (timedOut) {
        return {
          ok: false,
          skipped: false,
          engine: "tlc",
          tla: input.tla,
          cfg: input.cfg,
          statesExplored: 0,
          distinctStates: 0,
          violatedProperty: "BoundedTermination",
          error: `TLC timed out after ${timeoutMs} ms`,
          rawOutput: combined,
        };
      }
      const parsed = parseTlcOutput(combined, code);
      return {
        ...parsed,
        engine: "tlc",
        tla: input.tla,
        cfg: input.cfg,
      };
    } finally {
      clearTimeout(timer);
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---- Built-in Pure-TS TLA+ Parser & Model Checker -----------------------------------------------

type TlaValue =
  | number
  | boolean
  | string
  | { readonly kind: "set"; items: readonly TlaValue[] }
  | { readonly kind: "seq"; items: readonly TlaValue[] }
  | { readonly kind: "record"; fields: Readonly<Record<string, TlaValue>> };

const isTlaSet = (
  v: TlaValue,
): v is { kind: "set"; items: readonly TlaValue[] } =>
  typeof v === "object" && v !== null && v.kind === "set";
const isTlaSeq = (
  v: TlaValue,
): v is { kind: "seq"; items: readonly TlaValue[] } =>
  typeof v === "object" && v !== null && v.kind === "seq";
const isTlaRec = (
  v: TlaValue,
): v is { kind: "record"; fields: Readonly<Record<string, TlaValue>> } =>
  typeof v === "object" && v !== null && v.kind === "record";

function canonicalValueKey(v: TlaValue): string {
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "string") return `s:${JSON.stringify(v)}`;
  if (v.kind === "set") {
    const keys = v.items.map(canonicalValueKey).sort();
    return `{${keys.join(",")}}`;
  }
  if (v.kind === "seq") {
    return `<<${v.items.map(canonicalValueKey).join(",")}>>`;
  }
  const entries = Object.keys(v.fields)
    .sort()
    .map((k) => `${k}:${canonicalValueKey(v.fields[k]!)}`);
  return `[${entries.join(",")}]`;
}

function valuesEqual(a: TlaValue, b: TlaValue): boolean {
  return canonicalValueKey(a) === canonicalValueKey(b);
}

function makeSet(items: TlaValue[]): { kind: "set"; items: TlaValue[] } {
  const seen = new Set<string>();
  const out: TlaValue[] = [];
  for (const item of items) {
    const key = canonicalValueKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  out.sort((a, b) => canonicalValueKey(a).localeCompare(canonicalValueKey(b)));
  return { kind: "set", items: out };
}

function formatTlaValue(v: TlaValue): unknown {
  if (
    typeof v === "number" ||
    typeof v === "boolean" ||
    typeof v === "string"
  ) {
    return v;
  }
  if (v.kind === "set")
    return `{${v.items.map((x) => JSON.stringify(formatTlaValue(x))).join(", ")}}`;
  if (v.kind === "seq") return v.items.map(formatTlaValue);
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v.fields)) out[k] = formatTlaValue(val);
  return out;
}

// ---- TLA+ Lexer ----

interface TlaToken {
  kind: "ident" | "number" | "string" | "op";
  value: string;
  line: number;
  column: number;
}

const TLA_MULTI_OPS = [
  "----",
  "====",
  "<=>",
  "==",
  "=>",
  "~>",
  "[]",
  "<>",
  "/\\",
  "\\/",
  "/=",
  "<=",
  ">=",
  "..",
  "<<",
  ">>",
  "|->",
  "!.",
];

function tokenizeTla(source: string): TlaToken[] {
  const tokens: TlaToken[] = [];
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = (n = 1): void => {
    for (let k = 0; k < n && i < source.length; k++) {
      if (source[i] === "\n") {
        line += 1;
        col = 1;
      } else {
        col += 1;
      }
      i += 1;
    }
  };

  while (i < source.length) {
    const ch = source[i]!;
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      advance(1);
      continue;
    }
    // Line comment `\*`
    if (ch === "\\" && source[i + 1] === "*") {
      advance(2);
      while (i < source.length && source[i] !== "\n") advance(1);
      continue;
    }
    // Block comment `(* ... *)`
    if (ch === "(" && source[i + 1] === "*") {
      advance(2);
      let depth = 1;
      while (i < source.length && depth > 0) {
        if (source[i] === "(" && source[i + 1] === "*") {
          depth += 1;
          advance(2);
        } else if (source[i] === "*" && source[i + 1] === ")") {
          depth -= 1;
          advance(2);
        } else {
          advance(1);
        }
      }
      continue;
    }

    const startLine = line;
    const startCol = col;

    // String
    if (ch === '"') {
      advance(1);
      let str = "";
      while (i < source.length && source[i] !== '"') {
        if (source[i] === "\\") {
          const next = source[i + 1] ?? "";
          str += next === "n" ? "\n" : next === "t" ? "\t" : next;
          advance(2);
          continue;
        }
        str += source[i];
        advance(1);
      }
      if (source[i] === '"') advance(1);
      tokens.push({
        kind: "string",
        value: str,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Backslash keyword operators (`\in`, `\notin`, `\cup`, `\cap`, `\subseteq`, `\E`, `\A`, `\div`, `\`)
    if (ch === "\\" && source[i + 1] !== "/" && source[i + 1] !== "*") {
      if (/[a-z]/i.test(source[i + 1] ?? "")) {
        let word = "\\";
        advance(1);
        while (i < source.length && /[a-z]/i.test(source[i]!)) {
          word += source[i];
          advance(1);
        }
        tokens.push({
          kind: "op",
          value: word,
          line: startLine,
          column: startCol,
        });
        continue;
      }
      advance(1);
      tokens.push({
        kind: "op",
        value: "\\",
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Module delimiters `----` / `====`
    if (ch === "-" && source.slice(i, i + 4) === "----") {
      while (i < source.length && source[i] === "-") advance(1);
      tokens.push({
        kind: "op",
        value: "----",
        line: startLine,
        column: startCol,
      });
      continue;
    }
    if (ch === "=" && source.slice(i, i + 4) === "====") {
      while (i < source.length && source[i] === "=") advance(1);
      tokens.push({
        kind: "op",
        value: "====",
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Multi-char ops
    const matched = TLA_MULTI_OPS.find((op) => source.startsWith(op, i));
    if (matched !== undefined) {
      advance(matched.length);
      tokens.push({
        kind: "op",
        value: matched,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Number
    if (ch >= "0" && ch <= "9") {
      let num = "";
      while (i < source.length && source[i]! >= "0" && source[i]! <= "9") {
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

    // Identifier
    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_") {
      let ident = "";
      while (
        i < source.length &&
        ((source[i]! >= "a" && source[i]! <= "z") ||
          (source[i]! >= "A" && source[i]! <= "Z") ||
          (source[i]! >= "0" && source[i]! <= "9") ||
          source[i] === "_")
      ) {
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

    advance(1);
    tokens.push({ kind: "op", value: ch, line: startLine, column: startCol });
  }

  return tokens;
}

// ---- TLA+ AST & Parser ----

type TlaExpr =
  | { type: "num"; value: number }
  | { type: "bool"; value: boolean }
  | { type: "str"; value: string }
  | { type: "var"; name: string; primed: boolean }
  | { type: "call"; name: string; args: TlaExpr[] }
  | { type: "set"; items: TlaExpr[] }
  | { type: "setFilter"; varName: string; set: TlaExpr; pred: TlaExpr }
  | { type: "setMap"; expr: TlaExpr; varName: string; set: TlaExpr }
  | { type: "seq"; items: TlaExpr[] }
  | { type: "record"; fields: { key: string; value: TlaExpr }[] }
  | { type: "field"; target: TlaExpr; key: string }
  | { type: "except"; target: TlaExpr; field: string; value: TlaExpr }
  | { type: "if"; cond: TlaExpr; then: TlaExpr; else: TlaExpr }
  | {
      type: "let";
      defs: { name: string; params: string[]; body: TlaExpr }[];
      body: TlaExpr;
    }
  | {
      type: "quant";
      kind: "E" | "A";
      varName: string;
      set: TlaExpr;
      body: TlaExpr;
    }
  | { type: "unary"; op: "~" | "-" | "[]" | "<>"; expr: TlaExpr }
  | { type: "binary"; op: string; left: TlaExpr; right: TlaExpr }
  | { type: "unchanged"; expr: TlaExpr }
  | { type: "boxAction"; action: TlaExpr; vars: TlaExpr }
  | { type: "fairness"; vars: TlaExpr; action: TlaExpr };

interface TlaOperatorDef {
  name: string;
  params: string[];
  body: TlaExpr;
}

interface ParsedTlaModule {
  name: string;
  constants: string[];
  variables: string[];
  defs: Map<string, TlaOperatorDef>;
}

const RESERVED_TLA = new Set([
  "MODULE",
  "EXTENDS",
  "CONSTANT",
  "CONSTANTS",
  "VARIABLE",
  "VARIABLES",
  "ASSUME",
  "IF",
  "THEN",
  "ELSE",
  "LET",
  "IN",
  "UNCHANGED",
  "TRUE",
  "FALSE",
  "CASE",
  "OTHER",
]);

class TlaParser {
  readonly #tokens: TlaToken[];
  #pos = 0;

  constructor(tokens: TlaToken[]) {
    this.#tokens = tokens;
  }

  #peek(offset = 0): TlaToken | undefined {
    return this.#tokens[this.#pos + offset];
  }

  #next(): TlaToken | undefined {
    return this.#tokens[this.#pos++];
  }

  #match(kind: TlaToken["kind"], value?: string): boolean {
    const t = this.#peek();
    if (!t || t.kind !== kind) return false;
    if (value !== undefined && t.value !== value) return false;
    this.#pos += 1;
    return true;
  }

  #expect(kind: TlaToken["kind"], value?: string): TlaToken {
    const t = this.#peek();
    if (!t || t.kind !== kind || (value !== undefined && t.value !== value)) {
      throw new Error(
        `TLA+ syntax error at ${t ? `line ${t.line}:${t.column}` : "EOF"}: expected ${value ?? kind}, got ${t?.value ?? "EOF"}`,
      );
    }
    this.#pos += 1;
    return t;
  }

  parseModule(): ParsedTlaModule {
    this.#expect("op", "----");
    this.#expect("ident", "MODULE");
    const nameTok = this.#expect("ident");
    this.#expect("op", "----");

    const constants: string[] = [];
    const variables: string[] = [];
    const defs = new Map<string, TlaOperatorDef>();

    while (
      this.#peek() &&
      !(this.#peek()?.kind === "op" && this.#peek()?.value === "====")
    ) {
      const tok = this.#peek()!;
      if (tok.kind === "ident" && tok.value === "EXTENDS") {
        this.#next();
        do {
          if (
            this.#peek()?.kind !== "ident" ||
            RESERVED_TLA.has(this.#peek()!.value) ||
            this.#peek(1)?.value === "=="
          ) {
            break;
          }
          this.#next();
        } while (this.#match("op", ","));
        continue;
      }
      if (
        tok.kind === "ident" &&
        (tok.value === "CONSTANT" || tok.value === "CONSTANTS")
      ) {
        this.#next();
        do {
          if (
            this.#peek()?.kind !== "ident" ||
            RESERVED_TLA.has(this.#peek()!.value) ||
            this.#peek(1)?.value === "=="
          ) {
            break;
          }
          constants.push(this.#next()!.value);
        } while (this.#match("op", ","));
        continue;
      }
      if (
        tok.kind === "ident" &&
        (tok.value === "VARIABLE" || tok.value === "VARIABLES")
      ) {
        this.#next();
        do {
          if (
            this.#peek()?.kind !== "ident" ||
            RESERVED_TLA.has(this.#peek()!.value) ||
            this.#peek(1)?.value === "=="
          ) {
            break;
          }
          variables.push(this.#next()!.value);
        } while (this.#match("op", ","));
        continue;
      }
      if (tok.kind === "ident" && tok.value === "ASSUME") {
        this.#next();
        this.parseExpr(0);
        continue;
      }
      if (tok.kind === "op" && tok.value === "----") {
        this.#next();
        continue;
      }
      if (tok.kind === "ident") {
        const def = this.#parseDefinition();
        defs.set(def.name, def);
        continue;
      }
      throw new Error(
        `Unexpected token "${tok.value}" at line ${tok.line}:${tok.column}`,
      );
    }

    return { name: nameTok.value, constants, variables, defs };
  }

  #parseDefinition(): TlaOperatorDef {
    const name = this.#expect("ident").value;
    const params: string[] = [];
    if (this.#match("op", "(")) {
      while (!this.#match("op", ")")) {
        params.push(this.#expect("ident").value);
        this.#match("op", ",");
      }
    }
    this.#expect("op", "==");
    const body = this.parseExpr(0);
    return { name, params, body };
  }

  parseExpr(minCol: number): TlaExpr {
    return this.#parseLeadsTo(minCol);
  }

  #parseLeadsTo(minCol: number): TlaExpr {
    let left = this.#parseEquiv(minCol);
    while (
      this.#peek()?.kind === "op" &&
      this.#peek()!.value === "~>" &&
      this.#peek()!.column >= minCol
    ) {
      const op = this.#next()!.value;
      const right = this.#parseEquiv(minCol);
      left = { type: "binary", op, left, right };
    }
    return left;
  }

  #parseEquiv(minCol: number): TlaExpr {
    let left = this.#parseImplies(minCol);
    while (
      this.#peek()?.kind === "op" &&
      this.#peek()!.value === "<=>" &&
      this.#peek()!.column >= minCol
    ) {
      const op = this.#next()!.value;
      const right = this.#parseImplies(minCol);
      left = { type: "binary", op, left, right };
    }
    return left;
  }

  #parseImplies(minCol: number): TlaExpr {
    let left = this.#parseOr(minCol);
    while (
      this.#peek()?.kind === "op" &&
      this.#peek()!.value === "=>" &&
      this.#peek()!.column >= minCol
    ) {
      const op = this.#next()!.value;
      const right = this.#parseOr(minCol);
      left = { type: "binary", op, left, right };
    }
    return left;
  }

  #parseOr(minCol: number): TlaExpr {
    const first = this.#peek();
    if (first?.kind === "op" && first.value === "\\/") {
      const bulletCol = first.column;
      this.#next();
      let acc = this.#parseAnd(bulletCol + 1);
      while (
        this.#peek()?.kind === "op" &&
        this.#peek()!.value === "\\/" &&
        this.#peek()!.column === bulletCol
      ) {
        this.#next();
        const rhs = this.#parseAnd(bulletCol + 1);
        acc = { type: "binary", op: "\\/", left: acc, right: rhs };
      }
      return acc;
    }

    let left = this.#parseAnd(minCol);
    while (
      this.#peek()?.kind === "op" &&
      this.#peek()!.value === "\\/" &&
      this.#peek()!.column >= minCol
    ) {
      this.#next();
      const right = this.#parseAnd(minCol);
      left = { type: "binary", op: "\\/", left, right };
    }
    return left;
  }

  #parseAnd(minCol: number): TlaExpr {
    const first = this.#peek();
    if (first?.kind === "op" && first.value === "/\\") {
      const bulletCol = first.column;
      this.#next();
      let acc = this.#parseNot(bulletCol + 1);
      while (
        this.#peek()?.kind === "op" &&
        this.#peek()!.value === "/\\" &&
        this.#peek()!.column === bulletCol
      ) {
        this.#next();
        const rhs = this.#parseNot(bulletCol + 1);
        acc = { type: "binary", op: "/\\", left: acc, right: rhs };
      }
      return acc;
    }

    let left = this.#parseNot(minCol);
    while (
      this.#peek()?.kind === "op" &&
      this.#peek()!.value === "/\\" &&
      this.#peek()!.column >= minCol
    ) {
      this.#next();
      const right = this.#parseNot(minCol);
      left = { type: "binary", op: "/\\", left, right };
    }
    return left;
  }

  #parseNot(minCol: number): TlaExpr {
    const tok = this.#peek();
    if (
      tok?.kind === "op" &&
      (tok.value === "~" || tok.value === "[]" || tok.value === "<>")
    ) {
      this.#next();
      if (
        tok.value === "[]" &&
        this.#peek()?.kind === "op" &&
        this.#peek()!.value === "["
      ) {
        this.#next();
        const action = this.parseExpr(0);
        this.#expect("op", "]");
        let vars: TlaExpr;
        const afterBracket = this.#peek();
        if (
          afterBracket?.kind === "ident" &&
          afterBracket.value.startsWith("_")
        ) {
          this.#next();
          const name = afterBracket.value.slice(1);
          vars = name
            ? { type: "var", name, primed: false }
            : this.#parsePrimary(minCol);
        } else {
          this.#expect("op", "_");
          vars = this.#parsePrimary(minCol);
        }
        return { type: "boxAction", action, vars };
      }
      return {
        type: "unary",
        op: tok.value as "~" | "[]" | "<>",
        expr: this.#parseNot(minCol),
      };
    }
    return this.#parseComparison(minCol);
  }

  #parseComparison(minCol: number): TlaExpr {
    const left = this.#parseSetOp(minCol);
    const op = this.#peek();
    if (
      op?.kind === "op" &&
      op.column >= minCol &&
      [
        "=",
        "#",
        "/=",
        "<",
        "<=",
        ">",
        ">=",
        "\\in",
        "\\notin",
        "\\subseteq",
      ].includes(op.value)
    ) {
      this.#next();
      const right = this.#parseSetOp(minCol);
      return { type: "binary", op: op.value, left, right };
    }
    return left;
  }

  #parseSetOp(minCol: number): TlaExpr {
    let left = this.#parseRange(minCol);
    while (
      this.#peek()?.kind === "op" &&
      this.#peek()!.column >= minCol &&
      ["\\cup", "\\cap", "\\"].includes(this.#peek()!.value)
    ) {
      const op = this.#next()!.value;
      const right = this.#parseRange(minCol);
      left = { type: "binary", op, left, right };
    }
    return left;
  }

  #parseRange(minCol: number): TlaExpr {
    const left = this.#parseAdd(minCol);
    if (this.#peek()?.kind === "op" && this.#peek()!.value === "..") {
      this.#next();
      const right = this.#parseAdd(minCol);
      return { type: "binary", op: "..", left, right };
    }
    return left;
  }

  #parseAdd(minCol: number): TlaExpr {
    let left = this.#parseMul(minCol);
    while (
      this.#peek()?.kind === "op" &&
      this.#peek()!.column >= minCol &&
      (this.#peek()!.value === "+" || this.#peek()!.value === "-")
    ) {
      const op = this.#next()!.value;
      const right = this.#parseMul(minCol);
      left = { type: "binary", op, left, right };
    }
    return left;
  }

  #parseMul(minCol: number): TlaExpr {
    let left = this.#parseUnary(minCol);
    while (
      this.#peek()?.kind === "op" &&
      this.#peek()!.column >= minCol &&
      ["*", "\\div", "%"].includes(this.#peek()!.value)
    ) {
      const op = this.#next()!.value;
      const right = this.#parseUnary(minCol);
      left = { type: "binary", op, left, right };
    }
    return left;
  }

  #parseUnary(minCol: number): TlaExpr {
    if (this.#peek()?.kind === "op" && this.#peek()!.value === "-") {
      this.#next();
      return { type: "unary", op: "-", expr: this.#parseUnary(minCol) };
    }
    return this.#parsePostfix(minCol);
  }

  #parsePostfix(minCol: number): TlaExpr {
    let expr = this.#parsePrimary(minCol);
    while (this.#peek()?.kind === "op" && this.#peek()!.value === ".") {
      this.#next();
      const key = this.#expect("ident").value;
      expr = { type: "field", target: expr, key };
    }
    return expr;
  }

  #parsePrimary(minCol: number): TlaExpr {
    const tok = this.#peek();
    if (!tok) throw new Error("Unexpected end of TLA+ input");

    if (tok.kind === "number") {
      this.#next();
      return { type: "num", value: Number(tok.value) };
    }
    if (tok.kind === "string") {
      this.#next();
      return { type: "str", value: tok.value };
    }
    if (
      tok.kind === "ident" &&
      (tok.value === "TRUE" || tok.value === "FALSE")
    ) {
      this.#next();
      return { type: "bool", value: tok.value === "TRUE" };
    }
    if (tok.kind === "ident" && tok.value === "UNCHANGED") {
      this.#next();
      return { type: "unchanged", expr: this.#parsePrimary(minCol) };
    }
    if (tok.kind === "ident" && tok.value === "IF") {
      this.#next();
      const cond = this.parseExpr(0);
      this.#expect("ident", "THEN");
      const thenExpr = this.parseExpr(0);
      this.#expect("ident", "ELSE");
      const elseExpr = this.parseExpr(minCol);
      return { type: "if", cond, then: thenExpr, else: elseExpr };
    }
    if (tok.kind === "ident" && tok.value === "LET") {
      this.#next();
      const defs: { name: string; params: string[]; body: TlaExpr }[] = [];
      while (
        this.#peek() &&
        !(this.#peek()?.kind === "ident" && this.#peek()?.value === "IN")
      ) {
        defs.push(this.#parseDefinition());
      }
      this.#expect("ident", "IN");
      return { type: "let", defs, body: this.parseExpr(minCol) };
    }
    if (tok.kind === "ident" && tok.value === "CASE") {
      this.#next();
      const arms: { cond: TlaExpr; expr: TlaExpr }[] = [];
      let other: TlaExpr | undefined;
      for (;;) {
        if (this.#match("ident", "OTHER")) {
          this.#expect("op", "->");
          other = this.parseExpr(minCol);
          break;
        }
        const cond = this.parseExpr(0);
        this.#expect("op", "->");
        const expr = this.parseExpr(minCol);
        arms.push({ cond, expr });
        if (!this.#match("op", "[]")) break;
      }
      let result: TlaExpr = other ?? { type: "bool", value: false };
      for (let i = arms.length - 1; i >= 0; i--) {
        result = {
          type: "if",
          cond: arms[i]!.cond,
          then: arms[i]!.expr,
          else: result,
        };
      }
      return result;
    }
    if (tok.kind === "op" && (tok.value === "\\E" || tok.value === "\\A")) {
      const kind = tok.value === "\\E" ? "E" : "A";
      this.#next();
      const varName = this.#expect("ident").value;
      this.#expect("op", "\\in");
      const set = this.parseExpr(0);
      this.#expect("op", ":");
      const body = this.parseExpr(minCol);
      return { type: "quant", kind, varName, set, body };
    }
    if (tok.kind === "op" && tok.value === "(") {
      this.#next();
      const inner = this.parseExpr(0);
      this.#expect("op", ")");
      return inner;
    }
    if (tok.kind === "op" && tok.value === "<<") {
      this.#next();
      const items: TlaExpr[] = [];
      while (!this.#match("op", ">>")) {
        items.push(this.parseExpr(0));
        this.#match("op", ",");
      }
      return { type: "seq", items };
    }
    if (tok.kind === "op" && tok.value === "{") {
      this.#next();
      if (this.#match("op", "}")) return { type: "set", items: [] };
      // `{ x \in S : P }`
      if (
        this.#peek()?.kind === "ident" &&
        this.#peek(1)?.kind === "op" &&
        this.#peek(1)?.value === "\\in"
      ) {
        const varName = this.#next()!.value;
        this.#next();
        const set = this.parseExpr(0);
        this.#expect("op", ":");
        const pred = this.parseExpr(0);
        this.#expect("op", "}");
        return { type: "setFilter", varName, set, pred };
      }
      const first = this.parseExpr(0);
      if (this.#match("op", ":")) {
        const varName = this.#expect("ident").value;
        this.#expect("op", "\\in");
        const set = this.parseExpr(0);
        this.#expect("op", "}");
        return { type: "setMap", expr: first, varName, set };
      }
      const items: TlaExpr[] = [first];
      while (this.#match("op", ",")) {
        items.push(this.parseExpr(0));
      }
      this.#expect("op", "}");
      return { type: "set", items };
    }
    if (tok.kind === "op" && tok.value === "[") {
      this.#next();
      // `[r EXCEPT !.k = v]`
      if (
        this.#peek()?.kind === "ident" &&
        this.#peek(1)?.kind === "ident" &&
        this.#peek(1)?.value === "EXCEPT"
      ) {
        const targetName = this.#next()!.value;
        this.#next();
        this.#expect("op", "!.");
        const field = this.#expect("ident").value;
        this.#expect("op", "=");
        const value = this.parseExpr(0);
        this.#expect("op", "]");
        return {
          type: "except",
          target: { type: "var", name: targetName, primed: false },
          field,
          value,
        };
      }
      const fields: { key: string; value: TlaExpr }[] = [];
      while (!this.#match("op", "]")) {
        const key = this.#expect("ident").value;
        this.#expect("op", "|->");
        const value = this.parseExpr(0);
        fields.push({ key, value });
        this.#match("op", ",");
      }
      return { type: "record", fields };
    }
    if (tok.kind === "ident" && (tok.value === "WF" || tok.value === "SF")) {
      this.#next();
      this.#expect("op", "_");
      const vars = this.#parsePrimary(minCol);
      this.#expect("op", "(");
      const action = this.parseExpr(0);
      this.#expect("op", ")");
      return { type: "fairness", vars, action };
    }
    if (tok.kind === "ident" && /^(?:WF|SF)_/.test(tok.value)) {
      const varsName = tok.value.slice(3);
      this.#next();
      this.#expect("op", "(");
      const action = this.parseExpr(0);
      this.#expect("op", ")");
      return {
        type: "fairness",
        vars: { type: "var", name: varsName, primed: false },
        action,
      };
    }
    if (tok.kind === "ident") {
      this.#next();
      if (this.#match("op", "(")) {
        const args: TlaExpr[] = [];
        while (!this.#match("op", ")")) {
          args.push(this.parseExpr(0));
          this.#match("op", ",");
        }
        return { type: "call", name: tok.value, args };
      }
      const primed = this.#match("op", "'");
      return { type: "var", name: tok.value, primed };
    }

    throw new Error(
      `Unexpected TLA+ token "${tok.value}" at line ${tok.line}:${tok.column}`,
    );
  }
}

// ---- .cfg Parser ----

interface ParsedTlaCfg {
  specification?: string;
  init?: string;
  next?: string;
  constants: Map<string, TlaValue>;
  invariants: string[];
  properties: string[];
  checkDeadlock: boolean;
}

function parseCfgValue(tokens: TlaToken[], idx: { pos: number }): TlaValue {
  const t = tokens[idx.pos++];
  if (!t) throw new Error("Unexpected EOF in .cfg CONSTANTS");
  if (t.kind === "op" && t.value === "-") {
    const n = tokens[idx.pos++];
    if (n?.kind === "number") return -Number(n.value);
  }
  if (t.kind === "number") return Number(t.value);
  if (t.kind === "string") return t.value;
  if (t.kind === "ident" && t.value === "TRUE") return true;
  if (t.kind === "ident" && t.value === "FALSE") return false;
  if (t.kind === "op" && t.value === "{") {
    const items: TlaValue[] = [];
    while (
      tokens[idx.pos] &&
      !(tokens[idx.pos]!.kind === "op" && tokens[idx.pos]!.value === "}")
    ) {
      items.push(parseCfgValue(tokens, idx));
      if (tokens[idx.pos]?.value === ",") idx.pos += 1;
    }
    if (tokens[idx.pos]?.value === "}") idx.pos += 1;
    return makeSet(items);
  }
  if (t.kind === "ident") return t.value;
  throw new Error(`Unsupported .cfg constant value "${t.value}"`);
}

function parseTlaCfg(
  cfgSource: string | undefined,
  mod: ParsedTlaModule,
): ParsedTlaCfg {
  const result: ParsedTlaCfg = {
    constants: new Map(),
    invariants: [],
    properties: [],
    checkDeadlock: true,
  };
  if (cfgSource === undefined || cfgSource.trim() === "") {
    if (mod.defs.has("Spec")) result.specification = "Spec";
    if (mod.defs.has("Init")) result.init = "Init";
    if (mod.defs.has("Next")) result.next = "Next";
    for (const inv of [
      "BudgetUpperBounds",
      "IdempotentWrites",
      "NoBlackHoleStates",
      "NoSelfTriggerCycle",
      "TypeOK",
    ]) {
      if (mod.defs.has(inv)) result.invariants.push(inv);
    }
    if (mod.defs.has("BoundedTermination")) {
      result.properties.push("BoundedTermination");
    }
    return result;
  }

  const tokens = tokenizeTla(cfgSource);
  const idx = { pos: 0 };
  let section: "none" | "constants" | "invariants" | "properties" = "none";
  while (idx.pos < tokens.length) {
    const tok = tokens[idx.pos]!;
    if (tok.kind === "ident") {
      switch (tok.value) {
        case "SPECIFICATION":
          idx.pos += 1;
          result.specification = tokens[idx.pos++]?.value;
          section = "none";
          continue;
        case "INIT":
          idx.pos += 1;
          result.init = tokens[idx.pos++]?.value;
          section = "none";
          continue;
        case "NEXT":
          idx.pos += 1;
          result.next = tokens[idx.pos++]?.value;
          section = "none";
          continue;
        case "CHECK_DEADLOCK":
          idx.pos += 1;
          result.checkDeadlock = tokens[idx.pos++]?.value !== "FALSE";
          section = "none";
          continue;
        case "CONSTANT":
        case "CONSTANTS":
          idx.pos += 1;
          section = "constants";
          continue;
        case "INVARIANT":
        case "INVARIANTS":
          idx.pos += 1;
          section = "invariants";
          continue;
        case "PROPERTY":
        case "PROPERTIES":
          idx.pos += 1;
          section = "properties";
          continue;
        default:
          break;
      }
    }

    if (section === "constants" && tok.kind === "ident") {
      const name = tok.value;
      idx.pos += 1;
      if (tokens[idx.pos]?.value === "=" || tokens[idx.pos]?.value === "<-") {
        idx.pos += 1;
        result.constants.set(name, parseCfgValue(tokens, idx));
      }
      continue;
    }
    if (section === "invariants" && tok.kind === "ident") {
      result.invariants.push(tok.value);
      idx.pos += 1;
      continue;
    }
    if (section === "properties" && tok.kind === "ident") {
      result.properties.push(tok.value);
      idx.pos += 1;
      continue;
    }
    idx.pos += 1;
  }

  return result;
}

// ---- TLA+ Evaluator & State Explorer ----

type StateMap = Record<string, TlaValue>;

interface EvalEnv {
  mod: ParsedTlaModule;
  constants: Map<string, TlaValue>;
  locals: Map<string, TlaValue>;
  state: StateMap;
  nextState?: StateMap | undefined;
}

function canonicalStateKey(vars: readonly string[], state: StateMap): string {
  return vars.map((v) => `${v}=${canonicalValueKey(state[v]!)}`).join("|");
}

function stateSummary(
  vars: readonly string[],
  state: StateMap,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const v of vars) out[v] = formatTlaValue(state[v]!);
  return out;
}

function evalExpr(expr: TlaExpr, env: EvalEnv): TlaValue {
  switch (expr.type) {
    case "num":
    case "bool":
    case "str":
      return expr.value;
    case "var": {
      if (expr.primed) {
        if (
          env.nextState !== undefined &&
          Object.hasOwn(env.nextState, expr.name)
        ) {
          return env.nextState[expr.name]!;
        }
        throw new Error(`Primed variable ${expr.name}' is not assigned yet`);
      }
      if (env.locals.has(expr.name)) return env.locals.get(expr.name)!;
      if (env.constants.has(expr.name)) return env.constants.get(expr.name)!;
      if (Object.hasOwn(env.state, expr.name)) return env.state[expr.name]!;
      const def = env.mod.defs.get(expr.name);
      if (def && def.params.length === 0) {
        return evalExpr(def.body, env);
      }
      throw new Error(`Undefined TLA+ symbol "${expr.name}"`);
    }
    case "call": {
      if (expr.name === "Cardinality" && expr.args.length === 1) {
        const s = evalExpr(expr.args[0]!, env);
        if (!isTlaSet(s)) throw new Error("Cardinality requires a set");
        return s.items.length;
      }
      if (expr.name === "Len" && expr.args.length === 1) {
        const s = evalExpr(expr.args[0]!, env);
        if (!isTlaSeq(s)) throw new Error("Len requires a sequence");
        return s.items.length;
      }
      if (expr.name === "Head" && expr.args.length === 1) {
        const s = evalExpr(expr.args[0]!, env);
        if (!isTlaSeq(s) || s.items.length === 0)
          throw new Error("Head requires non-empty sequence");
        return s.items[0]!;
      }
      if (expr.name === "Tail" && expr.args.length === 1) {
        const s = evalExpr(expr.args[0]!, env);
        if (!isTlaSeq(s) || s.items.length === 0)
          throw new Error("Tail requires non-empty sequence");
        return { kind: "seq", items: s.items.slice(1) };
      }
      if (expr.name === "Append" && expr.args.length === 2) {
        const s = evalExpr(expr.args[0]!, env);
        const item = evalExpr(expr.args[1]!, env);
        if (!isTlaSeq(s)) throw new Error("Append requires a sequence");
        return { kind: "seq", items: [...s.items, item] };
      }
      const def = env.mod.defs.get(expr.name);
      if (!def) throw new Error(`Undefined operator "${expr.name}"`);
      if (def.params.length !== expr.args.length) {
        throw new Error(
          `Operator "${expr.name}" expects ${def.params.length} args`,
        );
      }
      const nextLocals = new Map(env.locals);
      for (let i = 0; i < def.params.length; i++) {
        nextLocals.set(def.params[i]!, evalExpr(expr.args[i]!, env));
      }
      return evalExpr(def.body, { ...env, locals: nextLocals });
    }
    case "set":
      return makeSet(expr.items.map((it) => evalExpr(it, env)));
    case "setFilter": {
      const s = evalExpr(expr.set, env);
      if (!isTlaSet(s))
        throw new Error("Set comprehension domain must be a set");
      const out: TlaValue[] = [];
      for (const item of s.items) {
        const nextLocals = new Map(env.locals);
        nextLocals.set(expr.varName, item);
        if (evalExpr(expr.pred, { ...env, locals: nextLocals }) === true) {
          out.push(item);
        }
      }
      return makeSet(out);
    }
    case "setMap": {
      const s = evalExpr(expr.set, env);
      if (!isTlaSet(s)) throw new Error("Set map domain must be a set");
      const out: TlaValue[] = [];
      for (const item of s.items) {
        const nextLocals = new Map(env.locals);
        nextLocals.set(expr.varName, item);
        out.push(evalExpr(expr.expr, { ...env, locals: nextLocals }));
      }
      return makeSet(out);
    }
    case "seq":
      return { kind: "seq", items: expr.items.map((it) => evalExpr(it, env)) };
    case "record": {
      const fields: Record<string, TlaValue> = {};
      for (const f of expr.fields) fields[f.key] = evalExpr(f.value, env);
      return { kind: "record", fields };
    }
    case "field": {
      const target = evalExpr(expr.target, env);
      if (!isTlaRec(target)) throw new Error("Field access requires a record");
      return target.fields[expr.key]!;
    }
    case "except": {
      const target = evalExpr(expr.target, env);
      if (!isTlaRec(target)) throw new Error("EXCEPT requires a record");
      return {
        kind: "record",
        fields: { ...target.fields, [expr.field]: evalExpr(expr.value, env) },
      };
    }
    case "if":
      return evalExpr(expr.cond, env) === true
        ? evalExpr(expr.then, env)
        : evalExpr(expr.else, env);
    case "let": {
      const nextLocals = new Map(env.locals);
      for (const d of expr.defs) {
        nextLocals.set(
          d.name,
          evalExpr(d.body, { ...env, locals: nextLocals }),
        );
      }
      return evalExpr(expr.body, { ...env, locals: nextLocals });
    }
    case "quant": {
      const s = evalExpr(expr.set, env);
      if (!isTlaSet(s)) throw new Error("Quantifier domain must be a set");
      for (const item of s.items) {
        const nextLocals = new Map(env.locals);
        nextLocals.set(expr.varName, item);
        const res =
          evalExpr(expr.body, { ...env, locals: nextLocals }) === true;
        if (expr.kind === "E" && res) return true;
        if (expr.kind === "A" && !res) return false;
      }
      return expr.kind === "A";
    }
    case "unary": {
      const v = evalExpr(expr.expr, env);
      if (expr.op === "~") return !(v === true);
      if (expr.op === "-") return -(v as number);
      throw new Error(
        `Temporal operator ${expr.op} cannot be evaluated on a single state`,
      );
    }
    case "binary": {
      if (expr.op === "/\\") {
        return (
          evalExpr(expr.left, env) === true &&
          evalExpr(expr.right, env) === true
        );
      }
      if (expr.op === "\\/") {
        return (
          evalExpr(expr.left, env) === true ||
          evalExpr(expr.right, env) === true
        );
      }
      if (expr.op === "=>") {
        return (
          evalExpr(expr.left, env) !== true ||
          evalExpr(expr.right, env) === true
        );
      }
      if (expr.op === "<=>") {
        return (
          (evalExpr(expr.left, env) === true) ===
          (evalExpr(expr.right, env) === true)
        );
      }
      const l = evalExpr(expr.left, env);
      const r = evalExpr(expr.right, env);
      switch (expr.op) {
        case "=":
          return valuesEqual(l, r);
        case "#":
        case "/=":
          return !valuesEqual(l, r);
        case "<":
          return (l as number) < (r as number);
        case "<=":
          return (l as number) <= (r as number);
        case ">":
          return (l as number) > (r as number);
        case ">=":
          return (l as number) >= (r as number);
        case "+":
          return (l as number) + (r as number);
        case "-":
          return (l as number) - (r as number);
        case "*":
          return (l as number) * (r as number);
        case "\\div":
          return Math.trunc((l as number) / (r as number));
        case "%":
          return (l as number) % (r as number);
        case "..": {
          const items: TlaValue[] = [];
          for (let n = l as number; n <= (r as number); n++) items.push(n);
          return { kind: "set", items };
        }
        case "\\in":
          if (!isTlaSet(r)) throw new Error("Right side of \\in must be a set");
          return r.items.some((item) => valuesEqual(l, item));
        case "\\notin":
          if (!isTlaSet(r))
            throw new Error("Right side of \\notin must be a set");
          return !r.items.some((item) => valuesEqual(l, item));
        case "\\subseteq":
          if (!isTlaSet(l) || !isTlaSet(r))
            throw new Error("\\subseteq requires sets");
          return l.items.every((a) => r.items.some((b) => valuesEqual(a, b)));
        case "\\cup":
          if (!isTlaSet(l) || !isTlaSet(r))
            throw new Error("\\cup requires sets");
          return makeSet([...l.items, ...r.items]);
        case "\\cap":
          if (!isTlaSet(l) || !isTlaSet(r))
            throw new Error("\\cap requires sets");
          return makeSet(
            l.items.filter((a) => r.items.some((b) => valuesEqual(a, b))),
          );
        case "\\":
          if (!isTlaSet(l) || !isTlaSet(r))
            throw new Error("Set difference requires sets");
          return makeSet(
            l.items.filter((a) => !r.items.some((b) => valuesEqual(a, b))),
          );
        default:
          throw new Error(`Unsupported binary operator "${expr.op}"`);
      }
    }
    default:
      throw new Error(
        `Expression type "${expr.type}" is not valid in state predicate`,
      );
  }
}

function resolveVarList(expr: TlaExpr, mod: ParsedTlaModule): string[] {
  if (expr.type === "seq") {
    return expr.items.flatMap((it) => resolveVarList(it, mod));
  }
  if (expr.type === "var") {
    if (mod.variables.includes(expr.name)) return [expr.name];
    const def = mod.defs.get(expr.name);
    if (def && def.params.length === 0) return resolveVarList(def.body, mod);
  }
  throw new Error("UNCHANGED target must be a variable or tuple of variables");
}

function expandDefinition(
  expr: TlaExpr,
  mod: ParsedTlaModule,
  locals: Map<string, TlaValue>,
): TlaExpr | undefined {
  if (expr.type === "var" && !expr.primed && !locals.has(expr.name)) {
    const def = mod.defs.get(expr.name);
    if (def && def.params.length === 0) return def.body;
  }
  return undefined;
}

interface ActionResult {
  action: string;
  nextState: StateMap;
}

function evalAction(
  expr: TlaExpr,
  env: EvalEnv,
  currentAction: string,
  primedMode: boolean,
): ActionResult[] {
  const expanded = expandDefinition(expr, env.mod, env.locals);
  if (expanded !== undefined) {
    const label =
      expr.type === "var" && expr.name !== "Next" && expr.name !== "Init"
        ? expr.name
        : currentAction;
    return evalAction(expanded, env, label, primedMode);
  }

  if (expr.type === "call") {
    const def = env.mod.defs.get(expr.name);
    if (def && def.params.length === expr.args.length) {
      const nextLocals = new Map(env.locals);
      for (let i = 0; i < def.params.length; i++) {
        nextLocals.set(def.params[i]!, evalExpr(expr.args[i]!, env));
      }
      return evalAction(
        def.body,
        { ...env, locals: nextLocals },
        expr.name,
        primedMode,
      );
    }
  }

  if (expr.type === "binary" && expr.op === "\\/") {
    return [
      ...evalAction(expr.left, env, currentAction, primedMode),
      ...evalAction(expr.right, env, currentAction, primedMode),
    ];
  }

  if (expr.type === "binary" && expr.op === "/\\") {
    const leftResults = evalAction(expr.left, env, currentAction, primedMode);
    const combined: ActionResult[] = [];
    for (const lr of leftResults) {
      const rightEnv: EvalEnv = primedMode
        ? { ...env, nextState: { ...lr.nextState } }
        : { ...env, state: { ...lr.nextState } };
      for (const rr of evalAction(
        expr.right,
        rightEnv,
        lr.action,
        primedMode,
      )) {
        combined.push(rr);
      }
    }
    return combined;
  }

  if (expr.type === "if") {
    const cond = evalExpr(expr.cond, env) === true;
    return evalAction(
      cond ? expr.then : expr.else,
      env,
      currentAction,
      primedMode,
    );
  }

  if (expr.type === "let") {
    const nextLocals = new Map(env.locals);
    for (const d of expr.defs) {
      nextLocals.set(d.name, evalExpr(d.body, { ...env, locals: nextLocals }));
    }
    return evalAction(
      expr.body,
      { ...env, locals: nextLocals },
      currentAction,
      primedMode,
    );
  }

  if (expr.type === "quant" && expr.kind === "E") {
    const s = evalExpr(expr.set, env);
    if (!isTlaSet(s)) throw new Error("\\E domain must be a set");
    const out: ActionResult[] = [];
    for (const item of s.items) {
      const nextLocals = new Map(env.locals);
      nextLocals.set(expr.varName, item);
      out.push(
        ...evalAction(
          expr.body,
          { ...env, locals: nextLocals },
          currentAction,
          primedMode,
        ),
      );
    }
    return out;
  }

  if (expr.type === "unchanged") {
    const target = primedMode ? { ...(env.nextState ?? {}) } : { ...env.state };
    for (const v of resolveVarList(expr.expr, env.mod)) {
      target[v] = env.state[v]!;
    }
    return [{ action: currentAction, nextState: target }];
  }

  if (expr.type === "binary" && expr.op === "=") {
    const targetIsAssign =
      expr.left.type === "var" &&
      (primedMode
        ? expr.left.primed && env.mod.variables.includes(expr.left.name)
        : !expr.left.primed && env.mod.variables.includes(expr.left.name));
    if (targetIsAssign && expr.left.type === "var") {
      const varName = expr.left.name;
      const store = primedMode ? env.nextState! : env.state;
      const rhsVal = evalExpr(expr.right, env);
      if (Object.hasOwn(store, varName)) {
        return valuesEqual(store[varName]!, rhsVal)
          ? [{ action: currentAction, nextState: { ...store } }]
          : [];
      }
      return [
        { action: currentAction, nextState: { ...store, [varName]: rhsVal } },
      ];
    }
  }

  if (expr.type === "binary" && expr.op === "\\in") {
    const targetIsAssign =
      expr.left.type === "var" &&
      (primedMode
        ? expr.left.primed && env.mod.variables.includes(expr.left.name)
        : !expr.left.primed && env.mod.variables.includes(expr.left.name));
    if (targetIsAssign && expr.left.type === "var") {
      const varName = expr.left.name;
      const store = primedMode ? env.nextState! : env.state;
      const setVal = evalExpr(expr.right, env);
      if (!isTlaSet(setVal)) throw new Error("Domain of \\in must be a set");
      if (Object.hasOwn(store, varName)) {
        return setVal.items.some((item) => valuesEqual(store[varName]!, item))
          ? [{ action: currentAction, nextState: { ...store } }]
          : [];
      }
      return setVal.items.map((item) => ({
        action: currentAction,
        nextState: { ...store, [varName]: item },
      }));
    }
  }

  // General boolean guard predicate
  const guardOk = evalExpr(expr, env) === true;
  const store = primedMode ? { ...(env.nextState ?? {}) } : { ...env.state };
  return guardOk ? [{ action: currentAction, nextState: store }] : [];
}

function resolveSpec(
  cfg: ParsedTlaCfg,
  mod: ParsedTlaModule,
): { initName: string; nextName: string } {
  let initName = cfg.init ?? "Init";
  let nextName = cfg.next ?? "Next";
  if (cfg.specification) {
    const specDef = mod.defs.get(cfg.specification);
    if (!specDef)
      throw new Error(`SPECIFICATION "${cfg.specification}" is not defined`);
    const flattenAnd = (e: TlaExpr): TlaExpr[] =>
      e.type === "binary" && e.op === "/\\"
        ? [...flattenAnd(e.left), ...flattenAnd(e.right)]
        : [e];
    for (const part of flattenAnd(specDef.body)) {
      if (part.type === "var" && !part.primed) initName = part.name;
      if (part.type === "boxAction" && part.action.type === "var") {
        nextName = part.action.name;
      }
    }
  }
  return { initName, nextName };
}

function extractTemporalFormula(
  expr: TlaExpr,
  mod: ParsedTlaModule,
):
  | { kind: "eventually"; pred: TlaExpr }
  | { kind: "always"; pred: TlaExpr }
  | { kind: "leadsTo"; p: TlaExpr; q: TlaExpr }
  | { kind: "alwaysEventually"; pred: TlaExpr }
  | undefined {
  if (expr.type === "var" && !expr.primed) {
    const def = mod.defs.get(expr.name);
    if (def) return extractTemporalFormula(def.body, mod);
  }
  if (expr.type === "unary" && expr.op === "<>") {
    return { kind: "eventually", pred: expr.expr };
  }
  if (expr.type === "unary" && expr.op === "[]") {
    if (expr.expr.type === "unary" && expr.expr.op === "<>") {
      return { kind: "alwaysEventually", pred: expr.expr.expr };
    }
    return { kind: "always", pred: expr.expr };
  }
  if (expr.type === "binary" && expr.op === "~>") {
    return { kind: "leadsTo", p: expr.left, q: expr.right };
  }
  return undefined;
}

export function runBuiltinTlaChecker(input: {
  tla: string;
  cfg?: string | undefined;
  budgets: NormalizedRoutineScriptBudgets;
  maxStates?: number;
}): ScriptTlaResult {
  const maxStates = input.maxStates ?? DEFAULT_MAX_STATES;
  let mod: ParsedTlaModule;
  let cfg: ParsedTlaCfg;
  try {
    mod = new TlaParser(tokenizeTla(input.tla)).parseModule();
    cfg = parseTlaCfg(input.cfg, mod);
  } catch (error) {
    return {
      ok: false,
      skipped: false,
      engine: "builtin",
      tla: input.tla,
      ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
      statesExplored: 0,
      distinctStates: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  for (const c of mod.constants) {
    if (!cfg.constants.has(c)) {
      if (c === "MaxAiCalls") cfg.constants.set(c, input.budgets.maxAiCalls);
      else if (c === "MaxWrites") cfg.constants.set(c, input.budgets.maxWrites);
      else if (c === "MaxItems") cfg.constants.set(c, DEFAULT_GRAPH_MAX_ITEMS);
      else {
        return {
          ok: false,
          skipped: false,
          engine: "builtin",
          tla: input.tla,
          ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
          statesExplored: 0,
          distinctStates: 0,
          error: `TLA+ CONSTANT "${c}" is not assigned in .cfg`,
        };
      }
    }
  }

  // Enforce budget consistency if constants exist
  const cfgAi = cfg.constants.get("MaxAiCalls");
  if (typeof cfgAi === "number" && cfgAi > input.budgets.maxAiCalls) {
    return {
      ok: false,
      skipped: false,
      engine: "builtin",
      tla: input.tla,
      ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
      statesExplored: 0,
      distinctStates: 0,
      violatedProperty: "BudgetUpperBounds",
      error: `TLA+ CONSTANT MaxAiCalls (${cfgAi}) exceeds routine budget maxAiCalls (${input.budgets.maxAiCalls})`,
    };
  }
  const cfgWrites = cfg.constants.get("MaxWrites");
  if (typeof cfgWrites === "number" && cfgWrites > input.budgets.maxWrites) {
    return {
      ok: false,
      skipped: false,
      engine: "builtin",
      tla: input.tla,
      ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
      statesExplored: 0,
      distinctStates: 0,
      violatedProperty: "BudgetUpperBounds",
      error: `TLA+ CONSTANT MaxWrites (${cfgWrites}) exceeds routine budget maxWrites (${input.budgets.maxWrites})`,
    };
  }

  let initName: string;
  let nextName: string;
  try {
    ({ initName, nextName } = resolveSpec(cfg, mod));
  } catch (error) {
    return {
      ok: false,
      skipped: false,
      engine: "builtin",
      tla: input.tla,
      ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
      statesExplored: 0,
      distinctStates: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  const initDef = mod.defs.get(initName);
  const nextDef = mod.defs.get(nextName);
  if (!initDef || !nextDef) {
    return {
      ok: false,
      skipped: false,
      engine: "builtin",
      tla: input.tla,
      ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
      statesExplored: 0,
      distinctStates: 0,
      error: `TLA+ module must define ${initName} and ${nextName}`,
    };
  }

  const vars = mod.variables;
  if (vars.length === 0) {
    return {
      ok: false,
      skipped: false,
      engine: "builtin",
      tla: input.tla,
      ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
      statesExplored: 0,
      distinctStates: 0,
      error: "TLA+ module must declare at least one VARIABLE",
    };
  }

  // Enumerate initial states
  let initialStates: ActionResult[];
  try {
    initialStates = evalAction(
      initDef.body,
      { mod, constants: cfg.constants, locals: new Map(), state: {} },
      "Initial predicate",
      false,
    );
  } catch (error) {
    return {
      ok: false,
      skipped: false,
      engine: "builtin",
      tla: input.tla,
      ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
      statesExplored: 0,
      distinctStates: 0,
      error: `Init evaluation failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  for (const s of initialStates) {
    for (const v of vars) {
      if (!Object.hasOwn(s.nextState, v)) {
        return {
          ok: false,
          skipped: false,
          engine: "builtin",
          tla: input.tla,
          ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
          statesExplored: 0,
          distinctStates: 0,
          error: `Init does not assign initial value to variable "${v}"`,
        };
      }
    }
  }

  if (initialStates.length === 0) {
    return {
      ok: false,
      skipped: false,
      engine: "builtin",
      tla: input.tla,
      ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
      statesExplored: 0,
      distinctStates: 0,
      violatedProperty: "Init",
      error: "Init predicate produced 0 initial states",
    };
  }

  interface GraphNode {
    idx: number;
    key: string;
    state: StateMap;
    parent: number | null;
    action: string;
    edges: { to: number; action: string }[];
  }

  const nodes: GraphNode[] = [];
  const byKey = new Map<string, number>();
  const queue: number[] = [];
  let statesExplored = 0;

  const buildTrace = (targetIdx: number): TlcCounterexampleStep[] => {
    const chain: GraphNode[] = [];
    let cur: number | null = targetIdx;
    while (cur !== null) {
      const node: GraphNode = nodes[cur]!;
      chain.push(node);
      cur = node.parent;
    }
    chain.reverse();
    return chain.map((node, i) => ({
      stateNumber: i + 1,
      action: node.action,
      variables: stateSummary(vars, node.state),
    }));
  };

  const checkInvariants = (
    state: StateMap,
  ): { violated?: string; error?: string } => {
    const env: EvalEnv = {
      mod,
      constants: cfg.constants,
      locals: new Map(),
      state,
    };
    for (const invName of cfg.invariants) {
      const def = mod.defs.get(invName);
      if (!def) {
        return {
          violated: invName,
          error: `Invariant "${invName}" is not defined`,
        };
      }
      if (evalExpr(def.body, env) !== true) {
        return {
          violated: invName,
          error: `Invariant ${invName} is violated.`,
        };
      }
    }
    // Enforce hard host budgets even if spec omitted explicit invariant
    if (
      typeof state.aiCalls === "number" &&
      state.aiCalls > input.budgets.maxAiCalls
    ) {
      return {
        violated: "BudgetUpperBounds",
        error: `aiCalls (${state.aiCalls}) exceeds budget maxAiCalls (${input.budgets.maxAiCalls})`,
      };
    }
    if (
      typeof state.writes === "number" &&
      state.writes > input.budgets.maxWrites
    ) {
      return {
        violated: "BudgetUpperBounds",
        error: `writes (${state.writes}) exceeds budget maxWrites (${input.budgets.maxWrites})`,
      };
    }
    if (
      typeof state.duplicateWrites === "number" &&
      state.duplicateWrites > 0
    ) {
      return {
        violated: "IdempotentWrites",
        error: `duplicateWrites (${state.duplicateWrites}) violated idempotency`,
      };
    }
    if (state.triggeredSelf === true) {
      return {
        violated: "NoSelfTriggerCycle",
        error: "triggeredSelf is TRUE: routine write can re-trigger itself",
      };
    }
    return {};
  };

  for (const init of initialStates) {
    statesExplored += 1;
    const key = canonicalStateKey(vars, init.nextState);
    if (!byKey.has(key)) {
      const idx = nodes.length;
      nodes.push({
        idx,
        key,
        state: init.nextState,
        parent: null,
        action: "Initial predicate",
        edges: [],
      });
      byKey.set(key, idx);
      queue.push(idx);
      const inv = checkInvariants(init.nextState);
      if (inv.violated !== undefined) {
        return {
          ok: false,
          skipped: false,
          engine: "builtin",
          tla: input.tla,
          ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
          statesExplored,
          distinctStates: nodes.length,
          violatedProperty: inv.violated,
          error: inv.error ?? `Invariant ${inv.violated} violated`,
          counterexample: buildTrace(idx),
        };
      }
    }
  }

  let head = 0;
  while (head < queue.length) {
    const curIdx = queue[head++]!;
    const curNode = nodes[curIdx]!;
    let transitions: ActionResult[];
    try {
      transitions = evalAction(
        nextDef.body,
        {
          mod,
          constants: cfg.constants,
          locals: new Map(),
          state: curNode.state,
          nextState: {},
        },
        "Next",
        true,
      );
    } catch (error) {
      return {
        ok: false,
        skipped: false,
        engine: "builtin",
        tla: input.tla,
        ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
        statesExplored,
        distinctStates: nodes.length,
        error: error instanceof Error ? error.message : String(error),
        counterexample: buildTrace(curIdx),
      };
    }

    if (transitions.length === 0 && cfg.checkDeadlock) {
      return {
        ok: false,
        skipped: false,
        engine: "builtin",
        tla: input.tla,
        ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
        statesExplored,
        distinctStates: nodes.length,
        violatedProperty: "NoBlackHoleStates",
        error:
          "Deadlock reached (black-hole state with no outgoing transitions).",
        counterexample: buildTrace(curIdx),
      };
    }

    for (const tr of transitions) {
      for (const v of vars) {
        if (!Object.hasOwn(tr.nextState, v)) {
          return {
            ok: false,
            skipped: false,
            engine: "builtin",
            tla: input.tla,
            ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
            statesExplored,
            distinctStates: nodes.length,
            error: `Action "${tr.action}" left primed variable ${v}' unconstrained`,
            counterexample: buildTrace(curIdx),
          };
        }
      }
      statesExplored += 1;
      const nextKey = canonicalStateKey(vars, tr.nextState);
      let nextIdx = byKey.get(nextKey);
      if (nextIdx === undefined) {
        if (nodes.length >= maxStates) {
          return {
            ok: false,
            skipped: false,
            engine: "builtin",
            tla: input.tla,
            ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
            statesExplored,
            distinctStates: nodes.length,
            violatedProperty: "BoundedTermination",
            error: `State space exceeded bound (${maxStates} distinct states); potential unbounded loop`,
            counterexample: buildTrace(curIdx),
          };
        }
        nextIdx = nodes.length;
        nodes.push({
          idx: nextIdx,
          key: nextKey,
          state: tr.nextState,
          parent: curIdx,
          action: tr.action,
          edges: [],
        });
        byKey.set(nextKey, nextIdx);
        queue.push(nextIdx);
        try {
          const inv = checkInvariants(tr.nextState);
          if (inv.violated !== undefined) {
            return {
              ok: false,
              skipped: false,
              engine: "builtin",
              tla: input.tla,
              ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
              statesExplored,
              distinctStates: nodes.length,
              violatedProperty: inv.violated,
              error: inv.error ?? `Invariant ${inv.violated} violated`,
              counterexample: buildTrace(nextIdx),
            };
          }
        } catch (error) {
          return {
            ok: false,
            skipped: false,
            engine: "builtin",
            tla: input.tla,
            ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
            statesExplored,
            distinctStates: nodes.length,
            error: error instanceof Error ? error.message : String(error),
            counterexample: buildTrace(nextIdx),
          };
        }
      }
      curNode.edges.push({ to: nextIdx, action: tr.action });
    }
  }

  // Check temporal properties (Tarjan SCC on failing subgraph for `<>P` and `P ~> Q`).
  const evalStatePred = (pred: TlaExpr, idx: number): boolean =>
    evalExpr(pred, {
      mod,
      constants: cfg.constants,
      locals: new Map(),
      state: nodes[idx]!.state,
    }) === true;

  const findLassoCounterexample = (
    startRoots: number[],
    allowedNode: (idx: number) => boolean,
  ): TlcCounterexampleStep[] | undefined => {
    const allowedSet = new Set<number>();
    const reachableQueue = startRoots.filter((r) => allowedNode(r));
    for (const r of reachableQueue) allowedSet.add(r);
    let qHead = 0;
    while (qHead < reachableQueue.length) {
      const u = reachableQueue[qHead++]!;
      for (const e of nodes[u]!.edges) {
        if (!allowedSet.has(e.to) && allowedNode(e.to)) {
          allowedSet.add(e.to);
          reachableQueue.push(e.to);
        }
      }
    }
    if (allowedSet.size === 0) return undefined;

    // Tarjan SCC on subgraph `allowedSet`
    let index = 0;
    const indices = new Map<number, number>();
    const lowlink = new Map<number, number>();
    const onStack = new Set<number>();
    const stack: number[] = [];
    let violatingCycle: number[] | undefined;
    let deadlockNode: number | undefined;

    const strongConnect = (v: number): void => {
      if (violatingCycle !== undefined) return;
      indices.set(v, index);
      lowlink.set(v, index);
      index += 1;
      stack.push(v);
      onStack.add(v);

      const allowedEdges = nodes[v]!.edges.filter((e) => allowedSet.has(e.to));
      if (nodes[v]!.edges.length === 0 && deadlockNode === undefined) {
        deadlockNode = v;
      }

      for (const e of allowedEdges) {
        const w = e.to;
        if (!indices.has(w)) {
          strongConnect(w);
          lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
        } else if (onStack.has(w)) {
          lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
        }
      }

      if (lowlink.get(v) === indices.get(v)) {
        const scc: number[] = [];
        for (;;) {
          const w = stack.pop()!;
          onStack.delete(w);
          scc.push(w);
          if (w === v) break;
        }
        const hasSelfLoop =
          scc.length === 1 && nodes[v]!.edges.some((e) => e.to === v);
        if (scc.length > 1 || hasSelfLoop) {
          violatingCycle = scc;
        }
      }
    };

    for (const root of reachableQueue) {
      if (!indices.has(root)) strongConnect(root);
      if (violatingCycle !== undefined) break;
    }

    if (violatingCycle !== undefined) {
      const sccSet = new Set(violatingCycle);
      const entry = violatingCycle[violatingCycle.length - 1]!;
      const prefix = buildTrace(entry);
      // BFS inside SCC from `entry` back to `entry` to build explicit lasso steps
      const backParent = new Map<number, { prev: number; action: string }>();
      const bq: number[] = [];
      for (const e of nodes[entry]!.edges) {
        if (sccSet.has(e.to)) {
          if (e.to === entry) {
            prefix.push({
              stateNumber: prefix.length + 1,
              action: `Back to state ${prefix.length}: ${e.action}`,
              variables: stateSummary(vars, nodes[entry]!.state),
            });
            return prefix;
          }
          if (!backParent.has(e.to)) {
            backParent.set(e.to, { prev: entry, action: e.action });
            bq.push(e.to);
          }
        }
      }
      let foundBack: { prev: number; action: string } | undefined;
      let bi = 0;
      while (bi < bq.length && foundBack === undefined) {
        const u = bq[bi++]!;
        for (const e of nodes[u]!.edges) {
          if (!sccSet.has(e.to)) continue;
          if (e.to === entry) {
            foundBack = { prev: u, action: e.action };
            break;
          }
          if (!backParent.has(e.to)) {
            backParent.set(e.to, { prev: u, action: e.action });
            bq.push(e.to);
          }
        }
      }
      if (foundBack !== undefined) {
        const cycleSteps: { idx: number; action: string }[] = [
          {
            idx: entry,
            action: `Back to state ${prefix.length}: ${foundBack.action}`,
          },
        ];
        let cur = foundBack.prev;
        while (cur !== entry) {
          const bp = backParent.get(cur)!;
          cycleSteps.push({ idx: cur, action: bp.action });
          cur = bp.prev;
        }
        cycleSteps.reverse();
        for (const step of cycleSteps) {
          prefix.push({
            stateNumber: prefix.length + 1,
            action: step.action,
            variables: stateSummary(vars, nodes[step.idx]!.state),
          });
        }
      }
      return prefix;
    }

    if (deadlockNode !== undefined) {
      return buildTrace(deadlockNode);
    }

    return undefined;
  };

  const initIndices = nodes.filter((n) => n.parent === null).map((n) => n.idx);

  for (const propName of cfg.properties) {
    const def = mod.defs.get(propName);
    if (!def) {
      return {
        ok: false,
        skipped: false,
        engine: "builtin",
        tla: input.tla,
        ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
        statesExplored,
        distinctStates: nodes.length,
        violatedProperty: propName,
        error: `Property "${propName}" is not defined`,
      };
    }
    const formula = extractTemporalFormula(def.body, mod);
    if (formula === undefined) {
      return {
        ok: false,
        skipped: false,
        engine: "builtin",
        tla: input.tla,
        ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
        statesExplored,
        distinctStates: nodes.length,
        violatedProperty: propName,
        error: `Unsupported temporal formula for property "${propName}"`,
      };
    }
    if (formula.kind === "always") {
      for (const n of nodes) {
        if (!evalStatePred(formula.pred, n.idx)) {
          return {
            ok: false,
            skipped: false,
            engine: "builtin",
            tla: input.tla,
            ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
            statesExplored,
            distinctStates: nodes.length,
            violatedProperty: propName,
            error: `Temporal property ${propName} is violated.`,
            counterexample: buildTrace(n.idx),
          };
        }
      }
    } else if (formula.kind === "eventually") {
      const trace = findLassoCounterexample(
        initIndices,
        (idx) => !evalStatePred(formula.pred, idx),
      );
      if (trace !== undefined) {
        return {
          ok: false,
          skipped: false,
          engine: "builtin",
          tla: input.tla,
          ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
          statesExplored,
          distinctStates: nodes.length,
          violatedProperty: propName,
          error: `Temporal property ${propName} is violated (non-terminating cycle or sink without reaching target).`,
          counterexample: trace,
        };
      }
    } else if (formula.kind === "leadsTo") {
      const pNodes = nodes
        .filter(
          (n) =>
            evalStatePred(formula.p, n.idx) && !evalStatePred(formula.q, n.idx),
        )
        .map((n) => n.idx);
      const trace = findLassoCounterexample(
        pNodes,
        (idx) => !evalStatePred(formula.q, idx),
      );
      if (trace !== undefined) {
        return {
          ok: false,
          skipped: false,
          engine: "builtin",
          tla: input.tla,
          ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
          statesExplored,
          distinctStates: nodes.length,
          violatedProperty: propName,
          error: `Temporal property ${propName} (~>) is violated.`,
          counterexample: trace,
        };
      }
    } else if (formula.kind === "alwaysEventually") {
      const all = nodes.map((n) => n.idx);
      const trace = findLassoCounterexample(
        all,
        (idx) => !evalStatePred(formula.pred, idx),
      );
      if (trace !== undefined) {
        return {
          ok: false,
          skipped: false,
          engine: "builtin",
          tla: input.tla,
          ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
          statesExplored,
          distinctStates: nodes.length,
          violatedProperty: propName,
          error: `Temporal property ${propName} ([]<>) is violated.`,
          counterexample: trace,
        };
      }
    }
  }

  return {
    ok: true,
    skipped: false,
    engine: "builtin",
    tla: input.tla,
    ...(input.cfg === undefined ? {} : { cfg: input.cfg }),
    statesExplored,
    distinctStates: nodes.length,
  };
}

// ---- Orchestration ------------------------------------------------------------------------------

function extractModuleName(tla: string): string {
  const m = /----\s*MODULE\s+(\w+)\s*----/.exec(tla);
  return m?.[1] ?? "RoutineSpec";
}

export async function verifyRoutineTla(input: {
  requiresTla: boolean;
  tlaSpec?: RoutineTlaSpec | undefined;
  workflowGraph?: RoutineWorkflowGraph | undefined;
  budgets: NormalizedRoutineScriptBudgets;
  triggerTarget?: string | undefined;
  options?: TlcRunnerOptions | undefined;
}): Promise<ScriptTlaResult> {
  const hasExplicitSpec =
    input.tlaSpec !== undefined || input.workflowGraph !== undefined;
  if (!input.requiresTla && !hasExplicitSpec) {
    return {
      ok: true,
      skipped: true,
      engine: "skipped",
      statesExplored: 0,
      distinctStates: 0,
    };
  }

  if (!hasExplicitSpec) {
    return {
      ok: false,
      skipped: false,
      engine: "builtin",
      statesExplored: 0,
      distinctStates: 0,
      error:
        "Script performs writes, loops, or AI calls and requires execution.tlaSpec or execution.workflowGraph for Gate 1 TLA+/TLC verification.",
    };
  }

  let tla: string;
  let cfg: string;
  let moduleName: string;

  if (input.tlaSpec !== undefined) {
    tla = input.tlaSpec.tla;
    moduleName = extractModuleName(tla);
    if (input.tlaSpec.cfg !== undefined) {
      cfg = input.tlaSpec.cfg;
    } else {
      const mod = new TlaParser(tokenizeTla(tla)).parseModule();
      const parsedCfg = parseTlaCfg(undefined, mod);
      const lines: string[] = [];
      if (parsedCfg.specification) {
        lines.push(`SPECIFICATION ${parsedCfg.specification}`);
      } else {
        if (parsedCfg.init) lines.push(`INIT ${parsedCfg.init}`);
        if (parsedCfg.next) lines.push(`NEXT ${parsedCfg.next}`);
      }
      if (mod.constants.length > 0) {
        lines.push("CONSTANTS");
        for (const c of mod.constants) {
          if (c === "MaxAiCalls")
            lines.push(`  MaxAiCalls = ${input.budgets.maxAiCalls}`);
          else if (c === "MaxWrites")
            lines.push(`  MaxWrites = ${input.budgets.maxWrites}`);
          else if (c === "MaxItems")
            lines.push(`  MaxItems = ${DEFAULT_GRAPH_MAX_ITEMS}`);
        }
      }
      if (parsedCfg.invariants.length > 0) {
        lines.push("INVARIANTS");
        for (const inv of parsedCfg.invariants) lines.push(`  ${inv}`);
      }
      if (parsedCfg.properties.length > 0) {
        lines.push("PROPERTIES");
        for (const prop of parsedCfg.properties) lines.push(`  ${prop}`);
      }
      cfg = `${lines.join("\n")}\n`;
    }
  } else {
    try {
      const compiled = compileWorkflowGraphToTla(
        input.workflowGraph!,
        input.budgets,
        { triggerTarget: input.triggerTarget },
      );
      tla = compiled.tla;
      cfg = compiled.cfg;
      moduleName = compiled.moduleName;
    } catch (error) {
      return {
        ok: false,
        skipped: false,
        engine: "builtin",
        statesExplored: 0,
        distinctStates: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  const opts = input.options ?? {};
  const mode = opts.mode ?? "auto";
  const externalCmd = mode === "builtin" ? undefined : resolveTlcCommand(opts);

  if (mode === "external" && externalCmd === undefined) {
    return {
      ok: false,
      skipped: false,
      engine: "tlc",
      tla,
      cfg,
      statesExplored: 0,
      distinctStates: 0,
      error:
        "External TLC binary was requested but neither ETA_TLC_BIN, tlc on PATH, nor ETA_TLA2TOOLS_JAR + java was found.",
    };
  }

  if (externalCmd !== undefined) {
    return await runExternalTlc({
      tla,
      cfg,
      moduleName,
      command: externalCmd,
      ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
    });
  }

  return runBuiltinTlaChecker({
    tla,
    cfg,
    budgets: input.budgets,
    ...(opts.maxStates === undefined ? {} : { maxStates: opts.maxStates }),
  });
}
