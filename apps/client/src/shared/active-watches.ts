import type { ConversationWatchView } from "@eta/client-contracts";
import { uiText } from "../i18n";

/** Format a remaining duration for an active conversation watch (`null` when due now). */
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

export interface WatchInlineStatus {
  text: string;
  tone: "muted" | "warningInk";
  mono: boolean;
}

export interface WatchDetailLine {
  text: string;
  tone: "muted" | "red";
  mono: boolean;
  lines?: number;
}

/** Non-timer watches keep cadence, expiry, and backoff details behind progressive disclosure. */
export function watchHasTimingDetails(watch: ConversationWatchView): boolean {
  return watch.mode !== "timer";
}

/**
 * Compact inline status shown on one watch row.
 * Live countdown is shown ONLY for `timer` mode (wake countdown); polling and event
 * watches show their current phase/status (or `"Backing off"` on probe errors).
 */
export function watchRowInlineStatus(
  watch: ConversationWatchView,
  now: number,
): WatchInlineStatus {
  if (watch.mode === "timer") {
    const formatted = formatWatchDuration(watch.nextCheckAt - now, {
      showSecondsUnder10m: true,
    });
    return {
      text:
        formatted === null
          ? uiText("watchDueNowShort")
          : uiText("watchCountdownLeft", { time: formatted }),
      tone: "muted",
      mono: true,
    };
  }
  if ((watch.consecutiveFailures ?? 0) > 0) {
    return {
      text: uiText("watchPhaseBackingOff"),
      tone: "warningInk",
      mono: false,
    };
  }
  const phase = watch.phaseLabel?.trim() || watch.currentState?.trim() || "";
  return {
    text:
      phase ||
      (watch.mode === "event"
        ? uiText("watchPhaseWaiting")
        : uiText("watchPhaseMonitoring")),
    tone: "muted",
    mono: false,
  };
}

/** Timing, expiry, and error/backoff lines revealed when a non-timer watch row is expanded. */
export function watchTimingDetails(
  watch: ConversationWatchView,
  now: number,
): WatchDetailLine[] {
  if (watch.mode === "timer") return [];
  const lines: WatchDetailLine[] = [];
  const failures = watch.consecutiveFailures ?? 0;
  const phase = watch.phaseLabel?.trim() || watch.currentState?.trim() || "";

  if (failures > 0) {
    const failLabel =
      failures === 1
        ? uiText("watchBackoffOne")
        : uiText("watchBackoffMany", { count: failures });
    lines.push({
      text: phase ? `${phase} · ${failLabel}` : failLabel,
      tone: "red",
      mono: true,
    });
    if (watch.lastError?.trim()) {
      lines.push({
        text: watch.lastError.trim(),
        tone: "red",
        mono: true,
        lines: 2,
      });
    }
  }

  const exp = formatWatchDuration(watch.deadlineAt - now);
  const expText =
    exp === null
      ? uiText("watchExpiresDueNow")
      : uiText("watchExpiresIn", { time: exp });

  if (watch.mode === "event") {
    lines.push({
      text: `${uiText("watchEventDriven")} · ${expText}`,
      tone: "muted",
      mono: true,
    });
    if (failures === 0 && watch.lastError?.trim()) {
      lines.push({
        text: watch.lastError.trim(),
        tone: "red",
        mono: true,
        lines: 2,
      });
    }
    return lines;
  }

  const nextDur = formatWatchDuration(watch.nextCheckAt - now, {
    showSecondsUnder10m: true,
  });
  const nextText =
    nextDur === null
      ? uiText("watchNextCheckDueNow")
      : uiText("watchNextCheckIn", { time: nextDur });
  const everyDur =
    failures === 0 && (watch.intervalMs ?? 0) > 0
      ? formatWatchDuration(watch.intervalMs!)
      : null;
  lines.push({
    text: everyDur
      ? `${uiText("watchPollsEvery", { time: everyDur })} · ${nextText}`
      : nextText,
    tone: "muted",
    mono: true,
  });
  lines.push({
    text: expText,
    tone: "muted",
    mono: true,
  });
  return lines;
}

/** Compact inline label placed below the originating agent reply (`3 triggers running`). */
export function replyWatchesTriggerText(count: number): string {
  return count === 1
    ? uiText("watchReplyRunningOne")
    : uiText("watchReplyRunningMany", { count });
}

/**
 * Group active conversation watches by the agent reply message that created them.
 * Entries without a non-empty `turnMessageId` are skipped; items within each
 * reply are ordered newest-first so the popover lists the most recently added trigger on top.
 */
export function groupWatchesByTurnMessageId(
  watches: readonly ConversationWatchView[],
): Map<string, ConversationWatchView[]> {
  const grouped = new Map<string, ConversationWatchView[]>();
  for (const watch of watches) {
    const turnId = watch.turnMessageId?.trim();
    if (!turnId) continue;
    const list = grouped.get(turnId);
    if (list) list.push(watch);
    else grouped.set(turnId, [watch]);
  }
  for (const list of grouped.values()) {
    list.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  }
  return grouped;
}
