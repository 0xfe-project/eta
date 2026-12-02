import type { LogLevel, SpanView } from "@eta/client-contracts";
import { formatLocale, uiText } from "../../../i18n";
import { runDuration } from "../../chat/run/run-timing";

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
export const runTitle = (agent: string | undefined, session: string) =>
  agent ?? session.slice(0, 8);
