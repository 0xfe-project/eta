/** The `diagnostics` target: the host's own log and the runs it timed. */

/** Least to most severe. */
export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type DiagnosticAttributes = Record<string, string | number | boolean>;

export interface LogEntry {
  id: number;
  /** Epoch milliseconds. */
  at: number;
  level: LogLevel;
  /** The part of the host it came from: `web`, `llm`, `cpa`; `host` when it did not say. */
  source: string;
  message: string;
  /** What followed the first line: a stack, usually. */
  detail: string | null;
  /** Entries that say the same thing have the same fingerprint. */
  fingerprint: string;
  /** The run it was written about. */
  traceId: string | null;
  attributes: DiagnosticAttributes;
}

export interface LogQuery {
  /** This level and the ones above it; every level when absent. */
  level?: LogLevel;
  /** Text the message, detail or source contains, whatever its case. */
  search?: string;
  fingerprint?: string;
  /** Entries older than this one, for the next page. */
  before?: number;
  limit?: number;
}

/** Newest first. */
export interface LogPage {
  entries: LogEntry[];
  more: boolean;
}

/** Warnings and errors that say the same thing, as one. */
export interface ProblemGroup {
  fingerprint: string;
  level: LogLevel;
  source: string;
  /** The latest one's message. */
  message: string;
  count: number;
  firstAt: number;
  lastAt: number;
}

export type SpanKind = "run" | "model" | "tool" | "compaction";

export interface SpanView {
  spanId: string;
  parentId: string | null;
  kind: SpanKind;
  name: string;
  startedAt: number;
  endedAt: number;
  ok: boolean;
  attributes: DiagnosticAttributes;
}

/** One finished run. */
export interface RunTrace {
  id: number;
  traceId: string;
  agentId: string | null;
  sessionId: string;
  startedAt: number;
  endedAt: number;
  status: "completed" | "failed" | "aborted";
  modelCalls: number;
  toolCalls: number;
  toolErrors: number;
}

export interface RunPage {
  runs: RunTrace[];
  more: boolean;
}

export interface TraceDetail {
  /** The run first, then its parts in the order they started. */
  spans: SpanView[];
  logs: LogEntry[];
}

/** The `status` section. */
export interface DiagnosticsStatus {
  /** The newest entry and span, which move when there is something new to read. */
  lastLogId: number;
  lastSpanId: number;
  /** Different errors of the last 24 hours. */
  errors: number;
  /** What is kept, in bytes on disk. */
  bytes: number;
  keepDays: number;
}
