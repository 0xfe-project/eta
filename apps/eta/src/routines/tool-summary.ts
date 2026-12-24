/**
 * Shared readable, scrubbed, length-bounded tool-call summaries and assistant
 * text extraction for live Automations step traces (`runner.ts` and `script-realm.ts`).
 */
import type { AgentMessage } from "@eta/core";
import { Buffer } from "node:buffer";
import { HIDDEN, namesSecret, scrub } from "../diagnostics/scrub";
import {
  MAX_STEP_COMMAND_LINE_CHARS,
  MAX_STEP_COMMAND_LINES,
  MAX_STEP_COMMANDS_BYTES,
} from "./store";

type Scrubber = (text: string) => string;

interface ToolStartEvent {
  toolCallId?: string | undefined;
  toolName: string;
  args: unknown;
}

interface ToolEndEvent {
  toolCallId?: string | undefined;
  toolName: string;
  result: unknown;
}

interface StepCommandTracker {
  onToolStart: (event: ToolStartEvent) => boolean;
  onToolEnd: (event: ToolEndEvent) => boolean;
  commands: () => string[];
}

const ANSI_RE =
  // eslint-disable-next-line no-control-regex
  /\u001B\[[\d;?]*[\u0020-\u002F]*[\u0040-\u007E]|\u001B\][^\u0007]*\u0007/g;

const PRIVATE_ROUTINE_TOOLS = new Set(["handoff", "search_runs"]);

const SHELL_TOOLS = new Set([
  "$",
  "bash",
  "sh",
  "zsh",
  "shell",
  "terminal",
  "exec",
  "exec_command",
  "command",
  "command_execution",
  "commandexecution",
  "run_command",
  "local_shell",
  "run_terminal_cmd",
]);

const SEARCH_TOOLS = new Set(["grep_files", "grep", "search", "code_search"]);

const FILE_TOOLS = new Set([
  "read_file",
  "view",
  "edit_file",
  "write_file",
  "list_files",
  "glob",
  "find",
]);

const TASK_TOOLS = new Set([
  "get_task",
  "update_task",
  "comment_task",
  "control_task",
]);

const IGNORED_EFFECT_NAMES = new Set([
  "crypto.randomUUID",
  "setTimeout",
  "clearTimeout",
  "eta.define",
  "fs.existsSync",
  "fs.stat",
  "fs.statSync",
  "fs.realpath",
  "fs.realpathSync",
]);

const EXPLICIT_SUMMARY_KEYS = [
  "label",
  "description",
  "summary",
  "desc",
  "title",
] as const;

const PRIORITY_KEYS = [
  "command",
  "cmd",
  "CommandLine",
  "path",
  "file_path",
  "filePath",
  "Path",
  "file",
  "target",
  "uri",
  "Uri",
  "query",
  "pattern",
  "url",
  "repoOrUrl",
  "repo",
  "endpoint",
  "task",
  "taskId",
  "task_id",
  "number",
  "pull_number",
  "issue_number",
  "run",
  "runId",
  "routineId",
  "conversationId",
  "artifactId",
  "id",
  "label",
  "description",
  "summary",
  "desc",
  "title",
  "name",
  "goal",
  "prompt",
  "action",
  "status",
  "key",
  "text",
  "body",
  "message",
  "input",
] as const;

const PRAGMA_COMMENT_RE =
  /^(?:eslint(?:-disable|-enable)?|@ts-(?:ignore|expect-error|nocheck|check)|prettier-ignore|biome-ignore|eta:generated|v8\s+ignore|c8\s+ignore|istanbul\s+ignore)\b/i;

const JSDOC_ONLY_TAG_RE =
  /^@(?:param|returns?|type|typedef|property|prop|throws?|example|see|deprecated|override|internal)\b/i;

const MEANINGFUL_TEXT_RE = /[\p{L}\p{N}]/u;

const SIMPLE_LITERAL_DECL_RE =
  /^(?:const|let|var)\s+[\w$]+\s*=\s*(?:["'`\d]|true\b|false\b|null\b|\[\s*\]|\{\s*\})/;

const INVOCATION_RE = /\$`|\b[\w$.]+\s*\(/;

const MIN_SCRUB_WINDOW_CHARS = 4_096;
const MAX_MULTI_EFFECTS = 3;

const DEFAULT_CLEAN: Scrubber = (text) => scrub(text, []);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const nonEmptyString = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
};

const shortNameOf = (rawName: string): string =>
  rawName.split("__").at(-1) ?? rawName;

const normalizeKey = (rawName: string): string =>
  shortNameOf(rawName)
    .toLowerCase()
    .replace(/[^a-z]/g, "");

const squashLine = (text: string): string =>
  text.replace(ANSI_RE, "").replace(/\s+/g, " ").trim();

const truncateCodepoints = (text: string, maxChars: number): string => {
  const points = Array.from(text);
  if (points.length <= maxChars) return text;
  return `${points.slice(0, Math.max(0, maxChars - 1)).join("")}…`;
};

function sanitizeCommandLine(
  raw: string,
  clean: Scrubber = DEFAULT_CLEAN,
): string {
  const normalized = squashLine(raw);
  if (normalized === "") return "";
  const windowLimit = Math.max(
    MAX_STEP_COMMAND_LINE_CHARS * 4,
    MIN_SCRUB_WINDOW_CHARS,
  );
  const clipped =
    normalized.length > windowLimit
      ? normalized.slice(0, windowLimit)
      : normalized;
  const scrubbed = squashLine(clean(clipped));
  if (scrubbed === "") return "";
  return truncateCodepoints(scrubbed, MAX_STEP_COMMAND_LINE_CHARS);
}

function formatTaskRef(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return `#${value}`;
  const str = nonEmptyString(value);
  if (str === undefined) return undefined;
  if (/^\d+$/.test(str)) return `#${str}`;
  return str;
}

function redactPrivateRoutineCalls(code: string): string {
  return code.replace(
    /\beta\.platform\.(handoff|search_runs)\s*\([\s\S]*$/,
    "eta.platform.$1",
  );
}

function cleanCommentText(raw: string): string | undefined {
  const text = raw.replace(/^\*+\s*/, "").trim();
  if (text === "" || !MEANINGFUL_TEXT_RE.test(text)) return undefined;
  if (PRAGMA_COMMENT_RE.test(text) || JSDOC_ONLY_TAG_RE.test(text))
    return undefined;
  return text;
}

function isBoilerplateLine(trimmed: string): boolean {
  if (
    trimmed === "" ||
    trimmed === ";" ||
    trimmed === "{" ||
    trimmed === "}" ||
    trimmed === ");" ||
    trimmed === "})"
  ) {
    return true;
  }
  if (/^["']use strict["'];?$/.test(trimmed)) return true;
  if (
    /^(?:export\s+default\s+)?(?:async\s+)?function(?:\s+[\w$]+)?\s*\([^)]*\)\s*\{$/.test(
      trimmed,
    )
  )
    return true;
  if (/^\(?\s*(?:async\s+)?(?:\([^)]*\)|[\w$]+)\s*=>\s*\{$/.test(trimmed))
    return true;
  if (
    /^\(\s*(?:async\s+)?function(?:\s+[\w$]+)?\s*\([^)]*\)\s*\{$/.test(trimmed)
  )
    return true;
  return false;
}

function stripLeadingImport(line: string): {
  rest: string;
  incompleteImport: boolean;
} {
  if (!/^import[\s"'{*]/.test(line)) {
    return { rest: line, incompleteImport: false };
  }
  // Side-effect import: `import "foo"; rest` or `import "foo"`
  const sideEffect = /^import\s+["'][^"']*["'](?:\s*;\s*|\s+|$)/.exec(line);
  if (sideEffect !== null) {
    return {
      rest: line.slice(sideEffect[0].length).trim(),
      incompleteImport: false,
    };
  }
  // Complete single-line import ending with `from "..."` (optionally followed by `; rest`)
  const full = /^import[^;]+?\bfrom\s+["'][^"']*["'](?:\s*;|$)/.exec(line);
  if (full !== null) {
    return { rest: line.slice(full[0].length).trim(), incompleteImport: false };
  }
  // Otherwise this is the start of a multi-line import statement.
  return { rest: "", incompleteImport: true };
}

function unwrapStatement(statement: string): string {
  let out = redactPrivateRoutineCalls(statement.trim());
  for (let i = 0; i < 4; i += 1) {
    const next = out
      .replace(/^export\s+default\s+/, "")
      .replace(/^return\s+/, "")
      .replace(
        /^(?:const|let|var)\s+(?:[\w$]+|\{[^}]*\}|\[[^\]]*\])\s*=\s*/,
        "",
      )
      .replace(/^void\s+/, "")
      .replace(/^await\s+/, "")
      .trim();
    if (next === out) break;
    out = next;
  }
  return out.replace(/;\s*$/, "").trim();
}

function summarizeEsmCode(source: string): string {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const statements: string[] = [];
  let inBlockComment = false;
  let inImport = false;
  let currentStmt = "";

  const flushCurrent = (): void => {
    const trimmed = currentStmt.trim();
    if (trimmed !== "") statements.push(trimmed);
    currentStmt = "";
  };

  for (const rawLine of lines) {
    let line = rawLine.trim();

    if (inBlockComment) {
      const endIdx = line.indexOf("*/");
      const segment = endIdx === -1 ? line : line.slice(0, endIdx);
      if (statements.length === 0 && currentStmt === "") {
        const comment = cleanCommentText(segment);
        if (comment !== undefined) return comment;
      }
      if (endIdx === -1) continue;
      inBlockComment = false;
      line = line.slice(endIdx + 2).trim();
      if (line === "") continue;
    }

    if (inImport) {
      const fromMatch = /\bfrom\s+["'][^"']*["']\s*(?:;([\s\S]*)|$)/.exec(line);
      if (fromMatch === null) continue;
      inImport = false;
      line = (fromMatch[1] ?? "").trim();
      if (line === "") continue;
    }

    if (line.startsWith("//")) {
      if (statements.length === 0 && currentStmt === "") {
        const comment = cleanCommentText(line.slice(2));
        if (comment !== undefined) return comment;
      }
      continue;
    }

    if (line.startsWith("/*")) {
      const endIdx = line.indexOf("*/", 2);
      const segment = endIdx === -1 ? line.slice(2) : line.slice(2, endIdx);
      if (statements.length === 0 && currentStmt === "") {
        const comment = cleanCommentText(segment);
        if (comment !== undefined) return comment;
      }
      if (endIdx === -1) {
        inBlockComment = true;
        continue;
      }
      line = line.slice(endIdx + 2).trim();
      if (line === "") continue;
    }

    // Strip any leading import statement(s) on this line before evaluating code.
    if (currentStmt === "") {
      while (line !== "") {
        const stripped = stripLeadingImport(line);
        if (stripped.incompleteImport) {
          inImport = true;
          line = "";
          break;
        }
        if (stripped.rest === line) break;
        line = stripped.rest;
      }
    }
    if (inImport || line === "") continue;

    if (currentStmt === "" && isBoilerplateLine(line)) continue;

    if (currentStmt === "") {
      currentStmt = line;
    } else {
      currentStmt = `${currentStmt} ${line}`;
    }

    const continues = /[({[,=]$/.test(line);
    if (!continues) {
      flushCurrent();
      if (statements.length >= 5) break;
    }
  }
  flushCurrent();

  if (statements.length === 0) return "";
  let chosen = statements[0]!;
  if (SIMPLE_LITERAL_DECL_RE.test(chosen)) {
    const invocation = statements
      .slice(1)
      .find((stmt) => INVOCATION_RE.test(stmt));
    if (invocation !== undefined) chosen = invocation;
  }
  return unwrapStatement(chosen);
}

function summarizeScalar(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (Array.isArray(value)) {
    const parts = value
      .filter(
        (item): item is string | number | boolean =>
          typeof item === "string" ||
          typeof item === "number" ||
          typeof item === "boolean",
      )
      .map((item) => String(item).trim())
      .filter((item) => item !== "");
    return parts.join(", ");
  }
  return "";
}

function summarizeShellArgs(args: unknown): string {
  if (typeof args === "string") return args.trim();
  if (!isRecord(args)) return "";
  for (const key of ["command", "cmd", "CommandLine", "script", "input"]) {
    const value = args[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
    if (
      Array.isArray(value) &&
      value.every((item) => typeof item === "string")
    ) {
      const joined = value.join(" ").trim();
      if (joined !== "") return joined;
    }
  }
  return "";
}

function summarizeFallbackRecord(record: Record<string, unknown>): string {
  for (const key of PRIORITY_KEYS) {
    if (namesSecret(key)) continue;
    const raw = record[key];
    if (raw === undefined || raw === null) continue;
    const text = summarizeScalar(raw);
    if (text !== "") return text;
  }
  let firstSecretKey: string | undefined;
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined || value === null) continue;
    if (namesSecret(key)) {
      if (
        summarizeScalar(value) !== "" ||
        isRecord(value) ||
        Array.isArray(value)
      ) {
        firstSecretKey ??= key;
      }
      continue;
    }
    const text = summarizeScalar(value);
    if (text !== "") return text;
    if (isRecord(value)) {
      const nested = summarizeFallbackRecord(value);
      if (nested !== "") return nested;
    }
  }
  return firstSecretKey !== undefined ? `${firstSecretKey}=${HIDDEN}` : "";
}

function summarizeArgsDetail(rawName: string, args: unknown): string {
  const shortLower = shortNameOf(rawName).toLowerCase();
  const baseKey = normalizeKey(rawName);

  if (PRIVATE_ROUTINE_TOOLS.has(shortLower)) return "";

  if (baseKey === "esmrun" || baseKey === "esmrunandkeep") {
    if (typeof args === "string") return summarizeEsmCode(args);
    if (!isRecord(args)) return "";
    let explicit: string | undefined;
    for (const key of EXPLICIT_SUMMARY_KEYS) {
      explicit = nonEmptyString(args[key]);
      if (explicit !== undefined) break;
    }
    const capName =
      baseKey === "esmrunandkeep" ? nonEmptyString(args.name) : undefined;
    if (capName !== undefined && explicit !== undefined)
      return `${capName}: ${explicit}`;
    if (explicit !== undefined) return explicit;
    const code = nonEmptyString(args.code) ?? nonEmptyString(args.script) ?? "";
    const codeSummary = code === "" ? "" : summarizeEsmCode(code);
    if (capName !== undefined)
      return codeSummary === "" ? capName : `${capName}: ${codeSummary}`;
    return codeSummary;
  }

  if (shortLower === "call_mcp_tool" && isRecord(args)) {
    const server = nonEmptyString(
      args.ServerName ?? args.serverName ?? args.server,
    );
    const tool = nonEmptyString(args.ToolName ?? args.toolName ?? args.tool);
    const target =
      server && tool ? `${server}.${tool}` : (tool ?? server ?? "");
    const innerArgs = args.Arguments ?? args.arguments ?? args.args;
    const innerDetail =
      tool !== undefined && innerArgs !== undefined
        ? summarizeArgsDetail(tool, innerArgs)
        : innerArgs !== undefined
          ? summarizeArgsDetail("", innerArgs)
          : "";
    return [target, innerDetail].filter((part) => part !== "").join(" ");
  }

  if (SHELL_TOOLS.has(shortLower) || SHELL_TOOLS.has(baseKey)) {
    const shellDetail = summarizeShellArgs(args);
    if (shellDetail !== "") return shellDetail;
  }

  if (shortLower === "list_tasks" && isRecord(args)) {
    const parts: string[] = [];
    const status = nonEmptyString(args.status);
    if (status !== undefined) parts.push(`status=${status}`);
    if (typeof args.limit === "number" && Number.isFinite(args.limit)) {
      parts.push(`limit=${args.limit}`);
    }
    return parts.join(" ");
  }

  if (TASK_TOOLS.has(shortLower) && isRecord(args)) {
    const ref = formatTaskRef(
      args.task ?? args.taskId ?? args.task_id ?? args.number ?? args.id,
    );
    const parts: string[] = [];
    if (ref !== undefined) parts.push(ref);
    if (shortLower === "control_task") {
      const action = nonEmptyString(args.action);
      if (action !== undefined) parts.push(action);
    } else if (shortLower === "update_task") {
      const status = nonEmptyString(args.status);
      const title = nonEmptyString(args.title);
      if (status !== undefined) parts.push(`status=${status}`);
      else if (title !== undefined) parts.push(title);
    } else if (shortLower === "comment_task") {
      const body = nonEmptyString(args.body);
      if (body !== undefined) parts.push(body);
    }
    if (parts.length > 0) return parts.join(" ");
  }

  if (shortLower === "github_pr" && isRecord(args)) {
    const target = nonEmptyString(args.repoOrUrl ?? args.repo ?? args.url);
    const num =
      typeof args.number === "number" && Number.isFinite(args.number)
        ? args.number
        : undefined;
    if (
      target !== undefined &&
      num !== undefined &&
      !target.includes(`/pull/${num}`)
    ) {
      return `${target}#${num}`;
    }
    if (target !== undefined) return target;
    if (num !== undefined) return `#${num}`;
  }

  if (SEARCH_TOOLS.has(shortLower) && isRecord(args)) {
    const query = nonEmptyString(args.pattern ?? args.query);
    const scope = nonEmptyString(args.path ?? args.glob ?? args.cwd);
    const parts: string[] = [];
    if (query !== undefined) parts.push(query);
    if (scope !== undefined) parts.push(`in ${scope}`);
    if (parts.length > 0) return parts.join(" ");
  }

  if (FILE_TOOLS.has(shortLower) && isRecord(args)) {
    const path = nonEmptyString(
      args.path ??
        args.file_path ??
        args.filePath ??
        args.Path ??
        args.file ??
        args.target,
    );
    if (path !== undefined) {
      const start = args.startLine ?? args.start;
      const end = args.endLine ?? args.end;
      const limit = args.limit;
      if (typeof start === "number" && Number.isFinite(start)) {
        if (typeof end === "number" && Number.isFinite(end))
          return `${path}:${start}-${end}`;
        if (typeof limit === "number" && Number.isFinite(limit))
          return `${path}:${start}+${limit}`;
        return `${path}:${start}`;
      }
      return path;
    }
  }

  if (args === undefined || args === null) return "";
  if (
    typeof args === "string" ||
    typeof args === "number" ||
    typeof args === "boolean"
  ) {
    return String(args).trim();
  }
  if (isRecord(args)) return summarizeFallbackRecord(args);
  return summarizeScalar(args);
}

/** Extract all concatenated text blocks from an assistant message. */
export function extractAssistantText(message: AgentMessage): string {
  if (message.role !== "assistant" || !Array.isArray(message.content))
    return "";
  return message.content
    .filter(
      (block): block is { type: "text"; text: string } => block.type === "text",
    )
    .map((block) => block.text)
    .join("");
}

/** Format a readable, scrubbed, single-line tool-start command summary. */
export function formatToolStartCommand(
  toolName: string,
  args: unknown,
  clean: Scrubber = DEFAULT_CLEAN,
): string {
  const rawName = toolName.trim() || "tool";
  const detail = summarizeArgsDetail(rawName, args);
  const line =
    rawName === "$"
      ? detail === ""
        ? "$"
        : `$ ${detail}`
      : detail === ""
        ? `$ ${rawName}`
        : `$ ${rawName} ${detail}`;
  return sanitizeCommandLine(line, clean);
}

/** Refine a completed tool command line using concrete `details.effects` entries when available. */
export function refineToolEndCommand(
  toolName: string,
  result: unknown,
  clean: Scrubber = DEFAULT_CLEAN,
): string | undefined {
  if (PRIVATE_ROUTINE_TOOLS.has(shortNameOf(toolName).toLowerCase()))
    return undefined;
  const details =
    isRecord(result) && isRecord(result.details)
      ? result.details
      : isRecord(result)
        ? result
        : undefined;
  if (
    details === undefined ||
    !Array.isArray(details.effects) ||
    details.effects.length === 0
  ) {
    return undefined;
  }

  const formatted: string[] = [];
  for (const effect of details.effects) {
    if (!isRecord(effect) || typeof effect.name !== "string") continue;
    const name = effect.name.trim();
    if (
      name === "" ||
      IGNORED_EFFECT_NAMES.has(name) ||
      name.startsWith("path.") ||
      name.startsWith("url.")
    ) {
      continue;
    }
    const rawDetail =
      typeof effect.detail === "string"
        ? effect.detail
        : typeof effect.path === "string"
          ? effect.path
          : "";
    const detail = squashLine(rawDetail);
    let entry: string;
    if (name === "$") {
      entry = detail === "" ? "shell" : detail;
    } else if (name.startsWith("eta.platform.")) {
      const inner = name.slice("eta.platform.".length);
      if (PRIVATE_ROUTINE_TOOLS.has(inner.toLowerCase())) {
        entry = inner;
      } else {
        entry = detail === "" ? inner : `${inner} ${detail}`;
      }
    } else {
      entry = detail === "" ? name : `${name} ${detail}`;
    }
    if (formatted.at(-1) !== entry) formatted.push(entry);
  }

  if (formatted.length === 0) return undefined;
  if (formatted.length === 1) {
    return sanitizeCommandLine(`$ ${formatted[0]}`, clean);
  }
  const head = formatted.slice(0, MAX_MULTI_EFFECTS).join(" · ");
  const extra =
    formatted.length > MAX_MULTI_EFFECTS
      ? ` (+${formatted.length - MAX_MULTI_EFFECTS})`
      : "";
  return sanitizeCommandLine(`$ ${head}${extra}`, clean);
}

/** Track bounded command lines for one running step and refine lines in-place on `tool:end`. */
export function createStepCommandTracker(options?: {
  clean?: Scrubber;
  maxLines?: number;
  maxBytes?: number;
}): StepCommandTracker {
  const clean = options?.clean ?? DEFAULT_CLEAN;
  const maxLines = options?.maxLines ?? MAX_STEP_COMMAND_LINES;
  const maxBytes = options?.maxBytes ?? MAX_STEP_COMMANDS_BYTES;
  const lines: string[] = [];
  const indexByCallId = new Map<string, number>();
  const unrefined: { index: number; toolName: string }[] = [];

  const fitsBytes = (candidate: readonly string[]): boolean =>
    Buffer.byteLength(JSON.stringify(candidate), "utf8") <= maxBytes;

  return {
    onToolStart({ toolCallId, toolName, args }) {
      if (lines.length >= maxLines) return false;
      const line = formatToolStartCommand(toolName, args, clean);
      if (line === "") return false;
      if (!fitsBytes([...lines, line])) return false;
      const idx = lines.length;
      lines.push(line);
      if (toolCallId !== undefined && toolCallId !== "") {
        indexByCallId.set(toolCallId, idx);
      }
      unrefined.push({ index: idx, toolName });
      return true;
    },
    onToolEnd({ toolCallId, toolName, result }) {
      let idx: number | undefined;
      if (
        toolCallId !== undefined &&
        toolCallId !== "" &&
        indexByCallId.has(toolCallId)
      ) {
        idx = indexByCallId.get(toolCallId);
        indexByCallId.delete(toolCallId);
        const pos = unrefined.findIndex((entry) => entry.index === idx);
        if (pos !== -1) unrefined.splice(pos, 1);
      } else {
        let pos = -1;
        for (let i = unrefined.length - 1; i >= 0; i -= 1) {
          if (unrefined[i]!.toolName === toolName) {
            pos = i;
            break;
          }
        }
        if (pos !== -1) {
          idx = unrefined[pos]!.index;
          unrefined.splice(pos, 1);
        }
      }
      if (idx === undefined || idx >= lines.length) return false;
      const refined = refineToolEndCommand(toolName, result, clean);
      if (refined === undefined || refined === lines[idx]) return false;
      const candidate = [...lines];
      candidate[idx] = refined;
      if (!fitsBytes(candidate)) return false;
      lines[idx] = refined;
      return true;
    },
    commands() {
      return [...lines];
    },
  };
}
