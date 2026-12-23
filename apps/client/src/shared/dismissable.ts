import type { LayerEntry, LayerStack } from "nsh-ui-sdk/behaviors";
import { cleanup, effect, keymap, signal, untracked } from "nsh";
import { createLayerStack } from "nsh-ui-sdk/behaviors";

// Centralized Escape-key dismissal stack for overlays (Modal, Sheet, Popover, Menu).
// Only the topmost dismissable receives Escape; non-dismissable entries remain on top and
// block layers underneath from dismissing behind a busy confirmation dialog.

function createReactiveLayerStack(): LayerStack {
  const layers = createLayerStack();
  const revision = signal(0);
  const changed = () => revision.update((n) => n + 1);
  const remove = (id: string) => {
    layers.remove(id);
    changed();
  };
  return {
    push(entry) {
      layers.push(entry);
      changed();
      return () => remove(entry.id);
    },
    remove,
    top() {
      revision();
      return layers.top();
    },
    isTop(id) {
      revision();
      return layers.isTop(id);
    },
    dismissTop: (reason) => layers.dismissTop(reason),
    size() {
      revision();
      return layers.size();
    },
    ids() {
      revision();
      return layers.ids();
    },
    clear() {
      layers.clear();
      changed();
    },
  };
}

export const layerStack = createReactiveLayerStack();

let nextDismissableId = 0;

function bindEscape(overFocused?: boolean) {
  keymap.bind("escape", () => layerStack.dismissTop("escape-key"), {
    when: "always",
    ...(overFocused ? { overFocused: true } : {}),
  });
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
  const entry: LayerEntry = {
    id: `dismissable-${++nextDismissableId}`,
    dismiss: () => {
      if (active() && enabled()) options.onDismiss();
    },
  };
  let registered = false;
  const attach = () => {
    if (registered) return;
    registered = true;
    layerStack.push(entry);
  };
  const detach = () => {
    if (!registered) return;
    registered = false;
    layerStack.remove(entry.id);
  };
  if (untracked(active)) attach();
  effect(() => {
    if (active()) attach();
    else detach();
  });
  cleanup(detach);
  return {
    dismiss: () => entry.dismiss("escape-key"),
    isTop: () => layerStack.isTop(entry.id),
  };
}
