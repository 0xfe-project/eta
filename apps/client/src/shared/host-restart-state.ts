import type { UpgradePhase, UpgradeStatusView } from "@eta/client-contracts";
import type { Signal } from "nsh";
import type { useHost } from "../services/host";
import type { ProgressHandle } from "./progress-store";
import type { UpgradeResult } from "./update-progress";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { uiText } from "../i18n";
import { startProgress } from "./progress-store";
import { showToast } from "./toast-store";
import { downloadPercent, megabytes, resultNotice } from "./update-progress";

const SERVICE_DOWN = new Set<UpgradePhase>([
  "stopping",
  "backing-up",
  "restarting",
  "verifying",
  "rolling-back",
]);

/** How long the Host may stay away before the screen says that is not normal. */
const SLOW_MS = 5 * 60_000;
/** How long "Updated to …" stays once the new version answers. */
const DONE_MS = 1200;

export function formatUpgradeElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export type HostRestartStepState =
  | "done"
  | "current"
  | "todo"
  | "failed"
  | "restoring";

/** Where a phase is in the steps after the download, 1 to 4. */
const restartStepOf: Partial<Record<UpgradePhase, number>> = {
  stopping: 1,
  "backing-up": 2,
  restarting: 3,
  verifying: 4,
};

export function buildHostRestartSteps(
  status: UpgradeStatusView,
  downloaded: number | undefined,
): { text: string; state: HostRestartStepState }[] {
  const to = status.to ?? "";
  const done = status.state === "done";
  const rolling = status.phase === "rolling-back";
  const current = done ? 5 : rolling ? 3 : (restartStepOf[status.phase] ?? 1);
  const at = (index: number): HostRestartStepState =>
    index < current ? "done" : index === current ? "current" : "todo";
  const state = (index: number, now: string, then: string) => ({
    text: at(index) === "done" ? then : now,
    state: at(index),
  });
  return [
    {
      text:
        downloaded === undefined
          ? uiText("updateStepDownloadedPlain")
          : uiText("updateStepDownloaded", { size: megabytes(downloaded) }),
      state: "done",
    },
    state(1, uiText("updateStepStopping"), uiText("updateStepStopped")),
    state(2, uiText("updateStepBackingUp"), uiText("updateStepBackedUp")),
    rolling
      ? {
          text: uiText("updateStepDidNotHold", { version: to }),
          state: "failed",
        }
      : state(
          3,
          uiText("updateStepRestarting", { version: to }),
          uiText("updateStepRestarted", { version: to }),
        ),
    rolling
      ? {
          text: uiText("updateStepRestoring", { version: status.from }),
          state: "restoring",
        }
      : state(4, uiText("updateStepChecking"), uiText("updateStepChecked")),
  ];
}

export function hostRestartProgressFraction(status: UpgradeStatusView): number {
  if (status.state === "done") return 1;
  if (status.phase === "rolling-back") return 0.85;
  const idx = restartStepOf[status.phase];
  if (!idx) return 0.2;
  return idx / 4;
}

interface HostTracker {
  watched: Signal<string | undefined>;
  dismissed: Signal<string | undefined>;
  downloaded: Signal<number | undefined>;
  shownAt: Signal<number | undefined>;
  awaySince: Signal<number | undefined>;
}

const trackers = new WeakMap<object, HostTracker>();

function trackerFor(host: object): HostTracker {
  let tracker = trackers.get(host);
  if (!tracker) {
    tracker = {
      watched: signal<string | undefined>(undefined),
      dismissed: signal<string | undefined>(undefined),
      downloaded: signal<number | undefined>(undefined),
      shownAt: signal<number | undefined>(undefined),
      awaySince: signal<number | undefined>(undefined),
    };
    trackers.set(host, tracker);
  }
  return tracker;
}

/**
 * Shared host upgrade/restart state controller used by both `HostRestartScreen`
 * and `NextHostRestartScreen`. Keyed per `host` so switching UI versions live
 * mid-upgrade preserves tracked state seamlessly.
 */
export function useHostRestartController(host: ReturnType<typeof useHost>) {
  const tracker = trackerFor(host);
  const status = host.upgrade;
  const running = () => status()?.state === "running";
  const down = computed(() => {
    const now = status();
    if (now?.state !== "running") return false;
    return (
      SERVICE_DOWN.has(now.phase) ||
      (host.upgradeUnreachable() && host.state().status !== "open")
    );
  });

  let hostProgress: ProgressHandle | undefined;
  effect(() => {
    const now = status();
    if (now?.state === "running" && now.id !== untracked(tracker.watched))
      tracker.watched.set(now.id);
    const download = now?.download;
    if (download) tracker.downloaded.set(download.total ?? download.received);
  });

  // Mirror non-blocking host upgrade phases (starting / downloading / waiting) into the
  // cross-page ProgressNotification stack; dismiss once the full-window restart screen
  // takes over or the run finishes.
  effect(() => {
    const now = status();
    const inBackground =
      now?.state === "running" &&
      (now.phase === "starting" ||
        now.phase === "downloading" ||
        now.phase === "waiting");
    if (!inBackground) {
      hostProgress?.dismiss();
      hostProgress = undefined;
      return;
    }
    const percent = downloadPercent(now.download);
    const detail =
      now.phase === "downloading" && now.download
        ? now.download.total
          ? uiText("updateDownloadedOf", {
              received: megabytes(now.download.received),
              total: megabytes(now.download.total),
            })
          : uiText("updateDownloadedSome", {
              received: megabytes(now.download.received),
            })
        : now.phase === "waiting"
          ? uiText("updateWaitingDetail")
          : uiText("updatePreparing");
    const onCancel = host.can("upgrade.cancel")
      ? () => {
          hostProgress = undefined;
          void host.call("upgrade", "cancel", {}).catch(() => {});
        }
      : undefined;
    const fraction =
      now.phase === "downloading" && percent !== undefined
        ? percent / 100
        : undefined;
    const title = now.to
      ? uiText("updateToVersion", { version: now.to })
      : uiText("updatingTheHost");
    if (!hostProgress) {
      hostProgress = startProgress({
        id: "host-update",
        icon: "arrowCircleUp",
        title,
        detail,
        progress: fraction,
        onCancel,
      });
    } else {
      hostProgress.update({ title, detail, progress: fraction, onCancel });
    }
  });

  cleanup(() => {
    hostProgress?.dismiss();
    hostProgress = undefined;
  });

  const ended = () => {
    const now = status();
    return now && now.state !== "running" && now.id === tracker.watched()
      ? now
      : undefined;
  };
  const told = () => {
    const now = ended();
    return now &&
      now.id !== tracker.dismissed() &&
      (now.state === "done" ||
        now.state === "rolled-back" ||
        now.state === "broken")
      ? now
      : undefined;
  };

  const now = signal(Date.now());
  let tick: ReturnType<typeof setInterval> | undefined;
  effect(() => {
    const shown = down();
    untracked(() => {
      if (shown && tracker.shownAt() === undefined)
        tracker.shownAt.set(Date.now());
      if (!shown) tracker.shownAt.set(undefined);
    });
    clearInterval(tick);
    tick = shown ? setInterval(() => now.set(Date.now()), 1000) : undefined;
    now.set(Date.now());
  });
  effect(() => {
    const away = down() && host.upgradeUnreachable();
    untracked(() => {
      if (away && tracker.awaySince() === undefined)
        tracker.awaySince.set(Date.now());
      if (!away) tracker.awaySince.set(undefined);
    });
  });
  const slow = () => {
    const since = tracker.awaySince();
    return since !== undefined && now() - since >= SLOW_MS;
  };

  const doneId = computed(() => {
    const result = told();
    return result?.state === "done" ? result.id : undefined;
  });
  const open = computed(() => host.state().status === "open");
  let doneTimer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    const id = doneId();
    const connected = open();
    clearTimeout(doneTimer);
    if (id && connected)
      doneTimer = setTimeout(() => {
        tracker.dismissed.set(id);
        const result = untracked(status);
        if (result?.id === id) showToast(resultNotice(result as UpgradeResult));
      }, DONE_MS);
  });
  cleanup(() => {
    clearInterval(tick);
    clearTimeout(doneTimer);
  });

  const shown = () => (down() ? status() : told());
  const elapsedMs = () => now() - (tracker.shownAt() ?? now());

  return {
    shown,
    running,
    slow,
    downloaded: tracker.downloaded,
    elapsedMs,
    dismiss: (id: string) => tracker.dismissed.set(id),
  };
}
