import { cleanup, keymap, signal } from "nsh";

// Centralized Escape-key dismissal stack for overlays (Modal, Sheet, Popover, Menu).
// Only the topmost dismissable receives Escape; non-dismissable entries remain on top and
// block layers underneath from dismissing behind a busy confirmation dialog.

interface DismissEntry {
  dismiss: () => void;
  enabled: () => boolean;
}

const stack = signal<DismissEntry[]>([]);

function bindEscape(overFocused?: boolean) {
  keymap.bind(
    "escape",
    () => {
      const top = stack().at(-1);
      if (top && top.enabled()) top.dismiss();
    },
    { when: "always", ...(overFocused ? { overFocused: true } : {}) },
  );
}

export function createDismissable(options: {
  onDismiss: () => void;
  enabled?: () => boolean;
  overFocused?: boolean;
}) {
  bindEscape(options.overFocused);
  const enabled = () => (options.enabled ? options.enabled() : true);
  const entry: DismissEntry = {
    dismiss: () => {
      if (enabled()) options.onDismiss();
    },
    enabled,
  };
  stack.update((all) => [...all, entry]);
  cleanup(() => {
    stack.update((all) => all.filter((item) => item !== entry));
  });
  return {
    dismiss: entry.dismiss,
    isTop: () => stack().at(-1) === entry,
  };
}

export function topDismissable(): "absent" | "dismissable" | "blocked" {
  const top = stack().at(-1);
  if (!top) return "absent";
  return top.enabled() ? "dismissable" : "blocked";
}

export function dismissTop(): boolean {
  const top = stack().at(-1);
  if (top && top.enabled()) {
    top.dismiss();
    return true;
  }
  return false;
}

export function dismissStackSize() {
  return stack().length;
}
