import { signal } from "nsh";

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

const toasts = signal<ShownToast[]>([]);
let nextId = 0;

/** Active toasts ordered oldest-to-newest. */
export function activeToasts(): readonly ShownToast[] {
  return toasts();
}

/** Dismisses a visible toast by id. */
export function dismissToast(id: number): void {
  toasts.update((all) => all.filter((toast) => toast.id !== id));
}

/** Shows a toast over whatever is open; it goes after its duration or on a press. */
export function showToast(note: ToastNote): void {
  const id = ++nextId;
  const duration =
    note.duration ??
    (note.action || note.body ? TOAST_LONG_MS : TOAST_SHORT_MS);
  // At most three: the newest last, nearest the edge.
  toasts.update((all) => [...all.slice(-2), { ...note, id }]);
  // eslint-disable-next-line e18e/prefer-timer-args -- NSH's test clock drops setTimeout's extra arguments.
  setTimeout(() => dismissToast(id), duration);
}

/** Whether any toast is currently visible. */
export function hasToasts(): boolean {
  return toasts().length > 0;
}
