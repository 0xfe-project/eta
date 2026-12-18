import { parse } from "acorn";

/**
 * There is more than one way to spin a host.
 *
 * `vm.SourceTextModule.evaluate({ timeout })` stops the synchronous part of an
 * evaluation. A loop that runs after an `await` resumes outside that timeout
 * and takes the whole host's thread with it. The check installed here runs in
 * the loop back-edge, wherever the continuation resumed from.
 *
 * A deadlined check is added to every loop's body (and single-statement loop
 * bodies are braced so the check can sit in them), and the operand of every
 * `await` is wrapped so a wait does not count against the deadline. The budget
 * is the same `timeoutMs` the vm timeout already promises for one synchronous
 * run; only what can exceed it is different.
 *
 * Imports are not rewritten (their modules are evaluated by their own code),
 * and syntax acorn cannot parse is left alone rather than reported as our
 * error — the vm produces the real syntax error. Check additions are all on
 * the same line as the code they guard, so line numbers do not move. The
 * returned `original()` maps a transformed column back to the source the
 * caller wrote for the effect rows that record where a binding was called.
 */

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

/** The check the realm installs for the evaluation's current deadline. */
export const BUDGET_CHECK = "__etaRealmBudgetCheck";
/** The wrapper an awaited value passes through so the wait is not charged. */
export const BUDGET_AWAIT = "__etaRealmBudgetAwait";

const LOOPS = new Set([
  "WhileStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "DoWhileStatement",
]);

function walk(node: unknown, visit: (node: Node) => void): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  const record = node as Record<string, unknown>;
  if (typeof record.type === "string") visit(record as Node);
  for (const [key, child] of Object.entries(record)) {
    if (key === "type" || key === "start" || key === "end") continue;
    if (child !== null && typeof child === "object") walk(child, visit);
  }
}

export interface GuardedRealmSource {
  source: string;
  /**
   * Map a 1-based line/column in `source` back to the source the caller wrote.
   * Only the line of a transformed span can move; lines are never added.
   */
  original: (line: number, column: number) => { line: number; column: number };
}

const identity = (line: number, column: number) => ({ line, column });

function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++)
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineAt(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** How each column of one transformed line corresponds to the original line. */
function columnMap(
  original: string,
  edits: readonly Edit[],
  lineStart: number,
): { text: string; originalColumns: number[] } {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let text = "";
  const originalColumns: number[] = [];
  let cursor = 0;
  for (const edit of sorted) {
    const from = edit.start - lineStart;
    const to = edit.end - lineStart;
    text += original.slice(cursor, from);
    for (let i = cursor; i < from; i++) originalColumns.push(i);
    text += edit.text;
    // Every inserted character points at the first original character after the span.
    for (let i = 0; i < edit.text.length; i++) originalColumns.push(to);
    cursor = to;
  }
  text += original.slice(cursor);
  for (let i = cursor; i < original.length; i++) originalColumns.push(i);
  return { text, originalColumns };
}

/**
 * The source with a deadline check at every loop back-edge and every `await`
 * result measured from it. Returned unchanged when nothing needs adding.
 */
export function guardRealmSource(source: string): GuardedRealmSource {
  let ast: unknown;
  try {
    ast = parse(source, {
      ecmaVersion: "latest",
      sourceType: "module",
      allowHashBang: true,
    });
  } catch {
    return { source, original: identity };
  }

  const edits: Edit[] = [];
  const insert = (at: number, text: string): void => {
    edits.push({ start: at, end: at, text });
  };
  const check = `${BUDGET_CHECK}();`;

  walk(ast, (node) => {
    if (LOOPS.has(node.type)) {
      // `for await` awaits without an explicit `await` expression. It is left
      // alone: wrapping its iterable would need a cross-realm async iterator.
      if (node.type === "ForOfStatement" && node.await === true) return;
      const body = node.body as Node | undefined;
      if (body === undefined) return;
      if (body.type === "BlockStatement") {
        insert(body.start + 1, ` ${check}`);
      } else if (body.type === "EmptyStatement") {
        // A busy-wait `while (x);` has no block to put the check in.
        edits.push({ start: body.start, end: body.end, text: `{ ${check} }` });
      } else {
        insert(body.start, `{ ${check} `);
        insert(body.end, " }");
      }
      return;
    }
    if (node.type === "AwaitExpression") {
      const argument = node.argument as Node | undefined;
      if (argument === undefined) return;
      insert(argument.start, `${BUDGET_AWAIT}(`);
      insert(argument.end, ")");
    }
  });

  if (edits.length === 0) return { source, original: identity };

  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  let out = "";
  let cursor = 0;
  for (const edit of edits) {
    out += source.slice(cursor, edit.start);
    out += edit.text;
    cursor = edit.end;
  }
  out += source.slice(cursor);

  // The columns are mapped per line. Every edit is inside one line.
  const sourceStarts = lineStartsOf(source);
  const byLine: Edit[][] = sourceStarts.map(() => []);
  for (const edit of edits)
    byLine[lineAt(sourceStarts, edit.start)]!.push(edit);
  const lines = source.split("\n");
  const maps = byLine.map((one, line) =>
    columnMap(lines[line] ?? "", one, sourceStarts[line] ?? 0),
  );

  return {
    source: out,
    original(line: number, column: number) {
      const one = maps[line - 1];
      if (one === undefined || column < 1) return { line, column };
      return {
        line,
        column: (one.originalColumns[column - 1] ?? column - 1) + 1,
      };
    },
  };
}
