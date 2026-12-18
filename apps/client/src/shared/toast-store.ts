import { reduceMotion, signal } from "nsh";

export type ToastTone = "green" | "blue" | "warning" | "red";

export interface ToastNote {
  title: string;
  body?: string;
  tone?: ToastTone;
  /** How long the toast stays visible in ms. Defaults to 3000 ms for short confirmations, and
   * 6000 ms when an `action` (e.g. Undo) or `body` detail is present. */
  duration?: number;
  /** One thing to do about it, after the text ("Undo"); pressing it also dismisses the toast. */
  action?: { label: string; onPress: () => void };
}

export interface ShownToast extends ToastNote {
  id: number;
}

/** Short action-confirmation duration. */
const TOAST_SHORT_MS = 3000;
/** Longer duration when the user can act on the toast (Undo) or read a detail line. */
const TOAST_LONG_MS = 6000;

interface ToastEntry {
  toast: ShownToast;
  leaving: boolean;
}

const toasts = signal<ToastEntry[]>([]);
const entered = new Set<number>();
const views = new Map<number, number>();
let nextId = 0;

function entryOf(id: number): ToastEntry | undefined {
  return toasts().find((entry) => entry.toast.id === id);
}

function setLeaving(id: number): void {
  toasts.update((all) =>
    all.map((entry) =>
      entry.toast.id === id ? { ...entry, leaving: true } : entry,
    ),
  );
}

function removeToast(id: number): void {
  entered.delete(id);
  toasts.update((all) => all.filter((entry) => entry.toast.id !== id));
}

/** Active toasts ordered oldest-to-newest, including the ones on their way out. */
export function activeToasts(): readonly ShownToast[] {
  return toasts().map((entry) => entry.toast);
}

/** Starts a toast's exit by id: it is removed once the exit plays, or at once when no view shows it or motion is reduced. */
export function dismissToast(id: number): void {
  const entry = entryOf(id);
  if (!entry || entry.leaving) return;
  if (!views.has(id) || reduceMotion()) {
    removeToast(id);
    return;
  }
  setLeaving(id);
}

/** Shows a toast over whatever is open; it goes after its duration or on a press. */
export function showToast(note: ToastNote): void {
  const id = ++nextId;
  const duration =
    note.duration ??
    (note.action || note.body ? TOAST_LONG_MS : TOAST_SHORT_MS);
  // At most three that are not leaving: the newest last, nearest the edge.
  toasts.update((all) => {
    const live = all.filter((entry) => !entry.leaving);
    const evicted = new Set(live.slice(0, -2).map((entry) => entry.toast.id));
    evicted.forEach((evictedId) => entered.delete(evictedId));
    return [
      ...all.filter((entry) => !evicted.has(entry.toast.id)),
      { toast: { ...note, id }, leaving: false },
    ];
  });
  // eslint-disable-next-line e18e/prefer-timer-args -- NSH's test clock drops setTimeout's extra arguments.
  setTimeout(() => dismissToast(id), duration);
}

/** Whether any toast is currently visible. */
export function hasToasts(): boolean {
  return toasts().length > 0;
}

export function attachToastView(id: number): () => void {
  views.set(id, (views.get(id) ?? 0) + 1);
  let attached = true;
  return () => {
    if (!attached) return;
    attached = false;
    const left = (views.get(id) ?? 1) - 1;
    if (left > 0) {
      views.set(id, left);
      return;
    }
    views.delete(id);
    void Promise.resolve().then(() => {
      if (!views.has(id) && toastLeaving(id)) removeToast(id);
    });
  };
}

export function claimToastEntrance(id: number): boolean {
  if (entered.has(id)) return false;
  entered.add(id);
  return true;
}

export function toastLeaving(id: number): boolean {
  return entryOf(id)?.leaving ?? false;
}

export function finishToastExit(id: number): void {
  if (toastLeaving(id)) removeToast(id);
}

export function runToastAction(id: number): void {
  const entry = entryOf(id);
  const action = entry?.toast.action;
  if (!entry || entry.leaving || !action) return;
  dismissToast(id);
  action.onPress();
}
