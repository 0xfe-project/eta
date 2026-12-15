import type {
  BackupReason,
  BundlePart,
  DataPlaceKey,
  LogLevel,
  SpanView,
} from "@eta/client-contracts";
import { platform } from "nsh";
import { formatLocale, uiText } from "../i18n";
import { runDuration } from "./run-timing";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MB = 1024 * 1024;

export const KEEP_DAILY = [3, 7, 14, 30] as const;
export const MAX_BACKUP_BYTES = [
  500 * MB,
  1024 * MB,
  5 * 1024 * MB,
  null,
] as const;
export const BUNDLE_RANGES = ["1", "3", "14"] as const;
export const DATA_PROGRAM_DEFAULT = "eta-host";
export const isDesktopPlatform = ["macos", "linux", "windows"].includes(
  platform.os,
);

type DiagnosticsMessageKey = Parameters<typeof uiText>[0];

export const BUNDLE_PARTS: readonly {
  part: BundlePart;
  name: DiagnosticsMessageKey;
  detail: DiagnosticsMessageKey;
}[] = [
  { part: "system", name: "bundleSystem", detail: "bundleSystemDetail" },
  { part: "log", name: "bundleLog", detail: "bundleLogDetail" },
  { part: "runs", name: "bundleRuns", detail: "bundleRunsDetail" },
  { part: "database", name: "bundleDatabase", detail: "bundleDatabaseDetail" },
  {
    part: "crashReports",
    name: "bundleCrashReports",
    detail: "bundleCrashReportsDetail",
  },
  {
    part: "sessionIds",
    name: "bundleSessionIds",
    detail: "bundleSessionIdsDetail",
  },
];

export const DATA_PLACE_LABELS: Readonly<
  Record<DataPlaceKey, DiagnosticsMessageKey>
> = {
  data: "dataPlaceData",
  database: "dataPlaceDatabase",
  logs: "dataPlaceLogs",
  backups: "dataPlaceBackups",
  worktrees: "dataPlaceWorktrees",
};

export const BACKUP_REASON_LABELS: Readonly<
  Record<BackupReason | "reset", DiagnosticsMessageKey>
> = {
  upgrade: "dataReasonUpgrade",
  migration: "dataReasonMigration",
  daily: "dataReasonDaily",
  restore: "dataReasonRestore",
  manual: "dataReasonManual",
  reset: "dataReasonReset",
};

/** `14:03:22`, with the date before it when that is not today. */
export function stamp(at: number) {
  const day = new Date(at);
  const time = day.toLocaleTimeString(formatLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  if (day.toDateString() === new Date().toDateString()) return time;
  const date = day.toLocaleDateString(formatLocale(), {
    month: "2-digit",
    day: "2-digit",
  });
  return `${date} ${time}`;
}

/** "Today 16:24", "Yesterday 03:00", or the date and time: when something was made. */
export function when(at: number) {
  const day = new Date(at);
  const time = day.toLocaleTimeString(formatLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (day.toDateString() === today.toDateString())
    return uiText("dataToday", { time });
  if (day.toDateString() === yesterday.toDateString())
    return uiText("dataYesterday", { time });
  const date = day.toLocaleDateString(formatLocale(), {
    month: "short",
    day: "numeric",
  });
  return `${date} ${time}`;
}

export function duration(ms: number) {
  const length = Math.max(0, ms);
  if (length < HOUR_MS) return runDuration(length);
  const minutes = Math.floor((length % HOUR_MS) / 60_000);
  return `${Math.floor(length / HOUR_MS)}h ${String(minutes).padStart(2, "0")}m`;
}

/** Format an uptime span in the largest whole unit (days / hours / minutes). */
export function lasted(ms: number): string {
  if (ms >= DAY_MS)
    return uiText("overviewDays", { count: String(Math.floor(ms / DAY_MS)) });
  if (ms >= HOUR_MS)
    return uiText("overviewHours", { count: String(Math.floor(ms / HOUR_MS)) });
  return uiText("overviewMinutes", {
    count: String(Math.max(1, Math.floor(ms / MINUTE_MS))),
  });
}

/** A row's mark: colour is for what went wrong. */
export function levelTone(level: LogLevel) {
  return level === "error" ? "red" : level === "warn" ? "warning" : "strong";
}

export const levelName = (level: LogLevel) =>
  uiText(
    (
      {
        debug: "diagnosticsLevelDebug",
        info: "diagnosticsLevelInfo",
        warn: "diagnosticsLevelWarn",
        error: "diagnosticsLevelError",
      } as const
    )[level],
  );

/** A part of a run in everyday words. */
export function spanName(span: SpanView) {
  const name = span.name.replace(/^(?:chat|execute_tool) ?/, "");
  switch (span.kind) {
    case "run":
      return uiText("diagnosticsWholeRun");
    case "compaction":
      return uiText("diagnosticsCompaction");
    case "model":
      return name
        ? uiText("diagnosticsModelSpan", { name })
        : uiText("diagnosticsModel");
    case "tool":
      return name
        ? uiText("diagnosticsToolSpan", { name })
        : uiText("diagnosticsTool");
  }
}

/** "Title · Agent": the conversation's title and who ran it, as far as either is known. */
export const runTitle = (
  agent: string | undefined,
  session: string,
  title?: string | null,
) =>
  [title ?? undefined, agent].filter(Boolean).join(" · ") ||
  session.slice(0, 8);

/** Compute the overall start timestamp and positive duration frame for a trace's spans. */
export function computeTraceFrame(spans: readonly SpanView[]): {
  start: number;
  length: number;
} {
  if (spans.length === 0) return { start: 0, length: 1 };
  const start = spans.reduce(
    (least, span) => Math.min(least, span.startedAt),
    Number.POSITIVE_INFINITY,
  );
  const end = spans.reduce(
    (most, span) => Math.max(most, span.endedAt),
    Number.NEGATIVE_INFINITY,
  );
  return { start, length: Math.max(1, end - start) };
}

/** Compute unaccounted wall-clock time within a root run span after merging child spans. */
export function computeTraceGap(
  root: SpanView | undefined,
  spans: readonly SpanView[],
): number {
  if (!root) return 0;
  const parts = spans
    .filter((span) => span !== root)
    .map((span) => [span.startedAt, span.endedAt] as const)
    .sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let reach = root.startedAt;
  for (const [start, end] of parts) {
    const from = Math.max(start, reach);
    if (end > from) covered += end - from;
    reach = Math.max(reach, end);
  }
  return Math.max(0, root.endedAt - root.startedAt - covered);
}

/** Compute percentage offset and width for rendering a span bar within a trace frame. */
export function spanBarPercent(
  span: Pick<SpanView, "startedAt" | "endedAt">,
  frame: { start: number; length: number },
): { left: number; width: number } {
  const clamp = (at: number) =>
    Math.min(
      100,
      Math.max(0, (100 * (at - frame.start)) / Math.max(1, frame.length)),
    );
  const left = clamp(span.startedAt);
  const right = clamp(span.endedAt);
  return { left, width: Math.max(0, right - left) };
}

/** What a failed setting says, in the reader's words; undefined when it is none of these. */
export function settingProblem(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : String(error);
  const reasons = {
    "invalid_endpoint: not an address": "diagnosticsEndpointNotAddress",
    "invalid_endpoint: not http or https": "diagnosticsEndpointNotHttp",
    "invalid_endpoint: credentials go in a header":
      "diagnosticsEndpointCredentials",
    "invalid_endpoint: no query or fragment": "diagnosticsEndpointQuery",
    "invalid_header: not a header name": "diagnosticsHeaderName",
    "invalid_header: not a header value": "diagnosticsHeaderValue",
    "invalid_header: too many headers": "diagnosticsHeaderTooMany",
  } as const;
  const known = (Object.keys(reasons) as (keyof typeof reasons)[]).find(
    (reason) => message.includes(reason),
  );
  return known && uiText(reasons[known]);
}

/** Whether the headers saved for `saved` go when `next` takes its place: they are its origin's. */
export function leavesOrigin(saved: string, next: string) {
  const origin = (address: string) => {
    try {
      return new URL(address).origin;
    } catch {
      return undefined;
    }
  };
  if (next === "") return saved !== "";
  const to = origin(next);
  return to !== undefined && to !== origin(saved);
}

/** Whether the host runs on this machine: then its folders can be opened here. */
export function onThisMachine(
  address: { origin: string; local?: boolean } | null | undefined,
) {
  if (address?.local) return true;
  if (!address) return false;
  try {
    const name = new URL(address.origin).hostname;
    return name === "127.0.0.1" || name === "localhost" || name === "[::1]";
  } catch {
    return false;
  }
}
