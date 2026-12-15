/** The `diagnostics` target: the host's own log, the runs it timed, and where both are exported. */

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
  /** Where entries come from, such as `llm` or `host`. */
  source?: string;
  /** The entries of one run. */
  traceId?: string;
  /** Entries written at or after this time, epoch milliseconds. */
  since?: number;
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
  /** The conversation's title when the run started; null when it had none. */
  title: string | null;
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

/** Where OpenTelemetry data goes. */
export interface ExportSettings {
  enabled: boolean;
  /** The collector's OTLP/HTTP base address; `/v1/logs` and `/v1/traces` are put after it. */
  endpoint: string;
  logs: boolean;
  traces: boolean;
}

export interface ExportStatus {
  /** When the collector last took a batch. */
  sentAt: number | null;
  /** Why the latest attempt failed; null when it did not. */
  error: string | null;
  /** Entries and spans waiting to be sent. */
  pending: number;
}

/** The `settings` section. */
export interface DiagnosticsSettings {
  export: ExportSettings;
  /** Names only: a header's value is written and never read back. */
  headers: string[];
}

/** The `status` section. */
/** How the host before this one ended, as the next start found it. */
export interface PreviousEnd {
  /** `stopped`: asked to and did. `unclean`: killed, crashed, or the machine went down. */
  kind: "stopped" | "unclean";
  /** When it stopped, or was last seen alive; null when nothing says. */
  at: number | null;
}

/** The host this panel looks at. */
export interface HostRun {
  version: string;
  /** When this run of the host started, epoch milliseconds. */
  startedAt: number;
  /** Null for a host that has no record of one before it. */
  previous: PreviousEnd | null;
}

export interface DiagnosticsStatus {
  /** Absent on a host older than it. */
  host?: HostRun;
  /** The newest entry and span, which move when there is something new to read. */
  lastLogId: number;
  lastSpanId: number;
  /** Different errors of the last 24 hours. */
  errors: number;
  /** What is kept, in bytes on disk. */
  bytes: number;
  keepDays: number;
  export: ExportStatus;
}

export type ExportTest = { ok: true } | { ok: false; error: string };

/**
 * What a diagnostics bundle can hold. `titles` and the trajectories (`BundleChoice.sessions`) are
 * what was said, and are in it only when the user picks them.
 */
export const BUNDLE_PARTS = [
  "system",
  "log",
  "runs",
  "database",
  "crashReports",
  "sessionIds",
  "titles",
] as const;
export type BundlePart = (typeof BUNDLE_PARTS)[number];

/** What a bundle holds when nobody chose. */
export const DEFAULT_BUNDLE_PARTS: readonly BundlePart[] = [
  "system",
  "log",
  "runs",
  "database",
  "crashReports",
  "sessionIds",
];

/**
 * What a bundle takes out of what it holds: `credentials` writes the keys and tokens in the
 * trajectories `[redacted]`, `home` writes the home directory `~`. Both unless the user turns them
 * off. The log needs neither: it is scrubbed when it is written.
 */
export const BUNDLE_REDACTIONS = ["credentials", "home"] as const;
export type BundleRedaction = (typeof BUNDLE_REDACTIONS)[number];

export interface BundleChoice {
  parts: BundlePart[];
  /** The log, the runs and the crash reports from this time on, epoch milliseconds. */
  since: number;
  /** The sessions whose trajectory goes in. */
  sessions: string[];
  redactions: BundleRedaction[];
}

/** A session that ran in a bundle's time range, to pick its trajectory. */
export interface BundleSession {
  sessionId: string;
  /** Its title when it last ran; null when it had none. */
  title: string | null;
  lastRunAt: number;
  /** The size of its trajectory on disk. */
  bytes: number;
}

export const DIAGNOSTICS_ACTIONS = [
  "logs",
  "sources",
  "problems",
  "runs",
  "trace",
  "report",
  "bundle",
  "bundleSize",
  "bundleSessions",
  "clear",
  "setExport",
  "setHeader",
  "testExport",
] as const;

export type DiagnosticsAction = (typeof DIAGNOSTICS_ACTIONS)[number];

export interface DiagnosticBundle {
  name: string;
  text: string;
}

export interface DiagnosticsArgs {
  logs: LogQuery;
  sources: Record<string, never>;
  problems: Record<string, never>;
  runs: { before?: number; limit?: number };
  trace: { traceId: string };
  report: Record<string, never>;
  bundle: Partial<BundleChoice>;
  bundleSize: Partial<BundleChoice>;
  bundleSessions: { since: number };
  clear: Record<string, never>;
  setExport: Partial<ExportSettings>;
  setHeader: { name: string; value: string | null };
  testExport: Record<string, never>;
}

export interface DiagnosticsResults {
  logs: LogPage;
  sources: string[];
  problems: ProblemGroup[];
  runs: RunPage;
  trace: TraceDetail;
  report: { text: string };
  bundle: DiagnosticBundle;
  bundleSize: { bytes: number };
  bundleSessions: BundleSession[];
  clear: Record<string, never>;
  setExport: ExportSettings;
  setHeader: { headers: string[] };
  testExport: ExportTest;
}
