import type { IconName } from "./icons";
import { signal, untracked } from "nsh";
import { uiText } from "../i18n";
import { motion } from "./motion";

const ETA_WARMUP_MS = 1000;
const DEFAULT_SLOW_MS = 10_000;
export const INDETERMINATE_MS = 1400;

interface ProgressCount {
  completed: number;
  total: number;
}

export interface ProgressOptions {
  /** Stable identifier; starting with an existing id replaces that card. */
  id?: string;
  /** Leading icon while running (defaults to `"download"`). */
  icon?: IconName;
  /** Short title ("Exporting PDF", "Downloading update"). */
  title: string;
  /** Optional subtitle/stage line ("Preparing archive…"). */
  detail?: string;
  /** Determinate fraction 0..1; omit for indeterminate work. */
  progress?: number;
  /** Optional item count (`completed / total`). */
  count?: ProgressCount;
  /** Called when the user cancels a running notification. */
  onCancel?: () => void;
  /** Milliseconds before indeterminate work shows "Taking longer than usual…" (default 10000). */
  slowAfterMs?: number;
}

interface ProgressUpdate {
  title?: string;
  detail?: string;
  progress?: number;
  count?: ProgressCount;
  onCancel?: (() => void) | undefined;
}

interface ProgressComplete {
  title?: string;
  detail?: string;
  /** Invoked when clicking the completed card; also dismisses it. */
  onOpen?: () => void;
  /** A saved file's full path: shown in monospace under the title, with a Copy path button. */
  path?: string;
  /** Show the completed card even if the operation finished before the 300 ms reveal delay. */
  showWhenQuick?: boolean;
}

interface ProgressFailure {
  title?: string;
  detail?: string;
  onRetry?: () => void;
}

export interface ProgressHandle {
  id: string;
  update: (patch: ProgressUpdate) => void;
  complete: (done?: ProgressComplete) => void;
  fail: (failure?: ProgressFailure) => void;
  dismiss: () => void;
}

type ProgressPhase = "running" | "done" | "error";

export interface ProgressEntry {
  id: string;
  icon: IconName;
  title: string;
  detail?: string;
  progress?: number;
  count?: ProgressCount;
  phase: ProgressPhase;
  startedAt: number;
  firstProgressAt?: number;
  lastProgressAt?: number;
  slowAfterMs: number;
  showWhenQuick?: boolean;
  path?: string;
  revealed: boolean;
  slow: boolean;
  etaNow: number;
  onCancel?: () => void;
  onOpen?: () => void;
  onRetry?: () => void;
}

interface EntryTimers {
  reveal?: ReturnType<typeof setTimeout>;
  slow?: ReturnType<typeof setTimeout>;
  eta?: ReturnType<typeof setTimeout>;
}

const entries = signal<ProgressEntry[]>([]);
const entryTimers = new Map<string, EntryTimers>();
let nextId = 0;

function clampProgress(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.min(1, value));
}

function clearTimer(id: string, kind: keyof EntryTimers) {
  const timers = entryTimers.get(id);
  const handle = timers?.[kind];
  if (!handle) return;
  clearTimeout(handle);
  delete timers[kind];
  if (!timers.reveal && !timers.slow && !timers.eta) entryTimers.delete(id);
}

function clearEntryTimers(id: string) {
  const timers = entryTimers.get(id);
  if (!timers) return;
  clearTimeout(timers.reveal);
  clearTimeout(timers.slow);
  clearTimeout(timers.eta);
  entryTimers.delete(id);
}

function setEntryTimer(
  id: string,
  kind: keyof EntryTimers,
  delayMs: number,
  run: () => void,
) {
  clearTimer(id, kind);
  let timers = entryTimers.get(id);
  if (!timers) {
    timers = {};
    entryTimers.set(id, timers);
  }
  timers[kind] = setTimeout(
    () => {
      clearTimer(id, kind);
      run();
    },
    Math.max(0, delayMs),
  );
}

/** Dismisses a progress notification entry and cancels its pending timers. */
export function dismissProgressEntry(id: string): void {
  clearEntryTimers(id);
  entries.update((all) => all.filter((entry) => entry.id !== id));
}

function updateEntry(
  id: string,
  transform: (entry: ProgressEntry) => ProgressEntry,
) {
  entries.update((all) =>
    all.map((entry) => (entry.id === id ? transform(entry) : entry)),
  );
}

function scheduleEtaWarmup(id: string) {
  setEntryTimer(id, "eta", ETA_WARMUP_MS, () => {
    updateEntry(id, (entry) =>
      entry.phase === "running" ? { ...entry, etaNow: Date.now() } : entry,
    );
  });
}

function scheduleSlowHint(id: string, delayMs: number) {
  setEntryTimer(id, "slow", delayMs, () => {
    updateEntry(id, (entry) =>
      entry.phase === "running" && entry.progress === undefined
        ? { ...entry, slow: true }
        : entry,
    );
  });
}

/** Formats remaining milliseconds into a concise localized ETA string. */
export function formatRemaining(remainingMs: number): string {
  const seconds = Math.round(remainingMs / 1000);
  if (seconds < 1) return uiText("progressLessThanSecond");
  if (seconds < 60) return uiText("progressSecondsLeft", { seconds });
  const minutes = Math.floor(seconds / 60);
  const remSeconds = seconds % 60;
  if (remSeconds === 0) return uiText("progressMinutesLeft", { minutes });
  return uiText("progressMinutesSecondsLeft", {
    minutes,
    seconds: remSeconds,
  });
}

/** Formats the subtitle line (detail, count/percent, ETA) for a progress entry. */
export function formatProgressStatusLine(
  item: ProgressEntry,
): string | undefined {
  if (item.phase !== "running") return item.detail;
  const parts: string[] = [];
  if (item.count) {
    parts.push(
      uiText("progressCount", {
        completed: item.count.completed,
        total: item.count.total,
      }),
    );
  } else if (item.progress !== undefined) {
    parts.push(`${Math.round(item.progress * 100)}%`);
  }
  if (item.progress !== undefined && item.firstProgressAt !== undefined) {
    const elapsed = Math.max(
      item.etaNow - item.firstProgressAt,
      (item.lastProgressAt ?? item.firstProgressAt) - item.firstProgressAt,
    );
    if (elapsed < ETA_WARMUP_MS || item.progress <= 0) {
      parts.push(uiText("progressEstimating"));
    } else if (item.progress < 1) {
      const remainingMs = (elapsed * (1 - item.progress)) / item.progress;
      parts.push(formatRemaining(remainingMs));
    }
  }
  if (item.detail) parts.unshift(item.detail);
  return parts.length ? parts.join(" · ") : undefined;
}

/** Starts a non-blocking, cross-page progress notification (revealed after `motion.reveal`). */
export function startProgress(options: ProgressOptions): ProgressHandle {
  const id = options.id ?? `progress-${++nextId}`;
  clearEntryTimers(id);
  const now = Date.now();
  const initialProgress = clampProgress(options.progress);
  const slowAfterMs = options.slowAfterMs ?? DEFAULT_SLOW_MS;
  const next: ProgressEntry = {
    id,
    icon: options.icon ?? "download",
    title: options.title,
    detail: options.detail,
    progress: initialProgress,
    count: options.count,
    phase: "running",
    startedAt: now,
    firstProgressAt: initialProgress !== undefined ? now : undefined,
    lastProgressAt: initialProgress !== undefined ? now : undefined,
    slowAfterMs,
    revealed: false,
    slow: false,
    etaNow: now,
    onCancel: options.onCancel,
  };
  const current = untracked(entries);
  const kept = current.filter((entry) => entry.id !== id);
  const dropped = kept.slice(0, Math.max(0, kept.length - 3));
  for (const entry of dropped) clearEntryTimers(entry.id);
  entries.set([...kept.slice(-3), next]);

  setEntryTimer(id, "reveal", motion.reveal, () => {
    updateEntry(id, (entry) =>
      entry.phase === "running" ? { ...entry, revealed: true } : entry,
    );
  });

  if (initialProgress === undefined) scheduleSlowHint(id, slowAfterMs);
  else scheduleEtaWarmup(id);

  return {
    id,
    update(patch) {
      const ts = Date.now();
      const existing = untracked(entries).find((entry) => entry.id === id);
      if (!existing || existing.phase !== "running") return;
      const nextProgress =
        "progress" in patch ? clampProgress(patch.progress) : existing.progress;
      const becameDeterminate =
        existing.firstProgressAt === undefined && nextProgress !== undefined;
      const switchedToIndeterminate =
        "progress" in patch &&
        nextProgress === undefined &&
        existing.progress !== undefined;
      if (nextProgress !== undefined) clearTimer(id, "slow");
      if (becameDeterminate) scheduleEtaWarmup(id);
      let slow = nextProgress !== undefined ? false : existing.slow;
      if (switchedToIndeterminate) {
        const left = existing.slowAfterMs - (ts - existing.startedAt);
        if (left <= 0) slow = true;
        else scheduleSlowHint(id, left);
      }
      updateEntry(id, (entry) => {
        if (entry.phase !== "running") return entry;
        const progress =
          "progress" in patch ? clampProgress(patch.progress) : entry.progress;
        const firstProgressAt =
          entry.firstProgressAt ?? (progress !== undefined ? ts : undefined);
        const lastProgressAt =
          progress !== undefined ? ts : entry.lastProgressAt;
        return {
          ...entry,
          title: patch.title ?? entry.title,
          detail: "detail" in patch ? patch.detail : entry.detail,
          progress,
          count: "count" in patch ? patch.count : entry.count,
          onCancel: "onCancel" in patch ? patch.onCancel : entry.onCancel,
          firstProgressAt,
          lastProgressAt,
          slow: progress !== undefined ? false : slow,
          etaNow: ts,
        };
      });
    },
    complete(done) {
      clearEntryTimers(id);
      const existing = untracked(entries).find((entry) => entry.id === id);
      if (!existing) return;
      // Dismiss quick completions that never crossed the 300 ms reveal delay unless asked to show.
      if (!existing.revealed && !done?.showWhenQuick) {
        dismissProgressEntry(id);
        return;
      }
      updateEntry(id, (entry) => ({
        ...entry,
        phase: "done",
        revealed: true,
        slow: false,
        progress: 1,
        title: done?.title ?? entry.title,
        detail: done && "detail" in done ? done.detail : entry.detail,
        onOpen: done?.onOpen,
        path: done?.path,
        onCancel: undefined,
        showWhenQuick: done?.showWhenQuick,
      }));
    },
    fail(failure) {
      clearEntryTimers(id);
      updateEntry(id, (entry) => ({
        ...entry,
        phase: "error",
        revealed: true,
        slow: false,
        title: failure?.title ?? entry.title,
        detail: failure && "detail" in failure ? failure.detail : entry.detail,
        onRetry: failure?.onRetry,
        onCancel: undefined,
      }));
    },
    dismiss() {
      dismissProgressEntry(id);
    },
  };
}

function isEntryVisible(entry: ProgressEntry) {
  if (entry.phase === "error") return true;
  if (entry.phase === "done")
    return entry.revealed || Boolean(entry.showWhenQuick);
  return entry.revealed;
}

/** Currently revealed and visible progress notification entries. */
export function visibleProgressEntries(): ProgressEntry[] {
  return entries().filter(isEntryVisible);
}

/** Whether any progress notification is currently revealed and visible. */
export function hasVisibleProgress(): boolean {
  return visibleProgressEntries().length > 0;
}
