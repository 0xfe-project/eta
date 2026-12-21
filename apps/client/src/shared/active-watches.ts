import type { ConversationWatchView } from "@eta/client-contracts";
import { uiText } from "../i18n";

/** Format a remaining duration for the chat active watch strip (`null` when due now). */
export function formatWatchDuration(
  ms: number,
  options?: { showSecondsUnder10m?: boolean },
): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const totalSeconds = Math.ceil(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  if (totalSeconds < 3600) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    if (options?.showSecondsUnder10m && totalSeconds < 600 && secs !== 0) {
      return `${mins}m ${String(secs).padStart(2, "0")}s`;
    }
    return `${Math.max(1, mins)}m`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const remMins = Math.floor((totalSeconds % 3600) / 60);
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

/** Countdown string shown for one watch row (`1h 48m left`, `4m 12s left`, or `due now`). */
export function watchRowCountdownText(
  watch: ConversationWatchView,
  now: number,
): string {
  const targetAt =
    watch.mode === "timer" ? watch.nextCheckAt : watch.deadlineAt;
  const formatted = formatWatchDuration(targetAt - now, {
    showSecondsUnder10m: watch.mode === "timer",
  });
  return formatted === null
    ? uiText("watchDueNowShort")
    : uiText("watchCountdownLeft", { time: formatted });
}

/** Summary bar label when 2–10 watches are active (`2 active waits · next in 4m`). */
export function watchSummaryHeaderText(
  watches: readonly ConversationWatchView[],
  now: number,
): string {
  let soonest = Number.POSITIVE_INFINITY;
  for (const watch of watches) {
    const due = Math.min(watch.nextCheckAt, watch.deadlineAt);
    if (due < soonest) soonest = due;
  }
  const formatted = Number.isFinite(soonest)
    ? formatWatchDuration(soonest - now)
    : null;
  return formatted === null
    ? uiText("watchSummaryDueNow", { count: watches.length })
    : uiText("watchSummaryCollapsed", {
        count: watches.length,
        time: formatted,
      });
}
