import { cleanup, effect, keymap, signal, untracked } from "nsh";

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
  active?: () => boolean;
  enabled?: () => boolean;
  overFocused?: boolean;
}) {
  bindEscape(options.overFocused);
  const active = () => (options.active ? options.active() : true);
  const enabled = () => (options.enabled ? options.enabled() : true);
  const entry: DismissEntry = {
    dismiss: () => {
      if (active() && enabled()) options.onDismiss();
    },
    enabled,
  };
  let registered = false;
  const attach = () => {
    if (registered) return;
    registered = true;
    stack.update((all) => [...all.filter((item) => item !== entry), entry]);
  };
  const detach = () => {
    if (!registered) return;
    registered = false;
    stack.update((all) => all.filter((item) => item !== entry));
  };
  if (untracked(active)) attach();
  effect(() => {
    if (active()) attach();
    else detach();
  });
  cleanup(detach);
  return {
    dismiss: entry.dismiss,
    isTop: () => stack().at(-1) === entry,
  };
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
