import { cleanup, signal } from "nsh";

/**
 * Stack of page-level back handlers for Android system back (innermost last).
 *
 * Unlike the Escape/dismissable stack, a disabled entry does not block outer
 * entries: pages that stay mounted while their sub-view toggles on and off can
 * register once with an `enabled` predicate, and whichever active layer is
 * innermost handles the press.
 */
interface BackLayerEntry {
  onBack: () => void;
  enabled: () => boolean;
}

const stack = signal<BackLayerEntry[]>([]);

export function registerBackLayer(options: {
  onBack: () => void;
  enabled?: () => boolean;
}) {
  const enabled = () => (options.enabled ? options.enabled() : true);
  const entry: BackLayerEntry = {
    onBack: () => {
      if (enabled()) options.onBack();
    },
    enabled,
  };
  stack.update((all) => [...all, entry]);
  const dispose = () => {
    stack.update((all) => all.filter((item) => item !== entry));
  };
  cleanup(dispose);
  return dispose;
}

function topActive(): BackLayerEntry | undefined {
  const all = stack();
  for (let i = all.length - 1; i >= 0; i--) {
    const entry = all[i]!;
    if (entry.enabled()) return entry;
  }
  return undefined;
}

export function hasBackLayer(): boolean {
  return topActive() !== undefined;
}

export function popBackLayer(): boolean {
  const top = topActive();
  if (!top) return false;
  top.onBack();
  return true;
}
