import type { LogLevel, SpanView } from "@eta/client-contracts";
import { formatLocale, uiText } from "../../../i18n";
import { runDuration } from "../../../shared/run-timing";

const HOUR_MS = 60 * 60 * 1000;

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

/** An agent's name, or enough of the session's id to tell it from others. */
/** "Title · Agent": the conversation's title and who ran it, as far as either is known. */
export const runTitle = (
  agent: string | undefined,
  session: string,
  title?: string | null,
) =>
  [title ?? undefined, agent].filter(Boolean).join(" · ") ||
  session.slice(0, 8);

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
  const name = address ? new URL(address.origin).hostname : "";
  return name === "127.0.0.1" || name === "localhost" || name === "[::1]";
}
