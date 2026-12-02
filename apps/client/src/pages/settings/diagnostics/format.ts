import type { LogLevel } from "@eta/client-contracts";
import { formatLocale, uiText } from "../../../i18n";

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
