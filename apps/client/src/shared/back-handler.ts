import { cleanup, platform, signal } from "nsh";
import { BackHandler } from "nsh/mobile";

export type BackPriority =
  | "overlay"
  | "drawer"
  | "detail"
  | "navigation"
  | "root";

const PRIORITY_ORDER: readonly BackPriority[] = [
  "overlay",
  "drawer",
  "detail",
  "navigation",
  "root",
];

interface BackHandlerEntry {
  priority: BackPriority;
  enabled: () => boolean;
  onBack: () => boolean;
}

const entries = signal<BackHandlerEntry[]>([]);
const nativeListeners: symbol[] = [];

/**
 * Registers a layer in the unified Android/HarmonyOS LIFO back-press stack.
 *
 * Handlers are evaluated by priority (`overlay` > `drawer` > `detail` >
 * `navigation` > `root`), and strictly LIFO (newest registered first) within
 * each priority tier.
 *
 * Because NSH binds `BackHandler.on("press", ...)` to the calling component's
 * reactive scope, each registration attaches its own scoped native listener
 * guarded by `nativeListeners.at(-1) === token` so only the newest active
 * native listener invokes `dispatchBackPress()` once per hardware press, and
 * unmounting any component in any order leaves remaining listeners intact.
 */
export function registerBackHandler(options: {
  onBack: () => boolean | void;
  enabled?: () => boolean;
  priority?: BackPriority;
}): () => void {
  const priority = options.priority ?? "detail";
  const enabled = () => (options.enabled ? options.enabled() : true);
  const entry: BackHandlerEntry = {
    priority,
    enabled,
    onBack: () => options.onBack() !== false,
  };
  entries.update((all) => [...all, entry]);

  let stopNative: (() => void) | undefined;
  if (platform.os === "android") {
    const token = Symbol("back-handler");
    nativeListeners.push(token);
    const unsubscribe = BackHandler.on("press", () => {
      if (nativeListeners.at(-1) !== token) return false;
      return dispatchBackPress();
    });
    stopNative = () => {
      const idx = nativeListeners.indexOf(token);
      if (idx !== -1) nativeListeners.splice(idx, 1);
      unsubscribe();
    };
  }

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    entries.update((all) => all.filter((item) => item !== entry));
    stopNative?.();
  };
  cleanup(dispose);
  return dispose;
}

export function hasActiveBackHandler(onlyPriority?: BackPriority): boolean {
  const all = entries();
  for (let i = all.length - 1; i >= 0; i--) {
    const entry = all[i]!;
    if (onlyPriority && entry.priority !== onlyPriority) continue;
    if (entry.enabled()) return true;
  }
  return false;
}

export function dispatchBackPress(onlyPriority?: BackPriority): boolean {
  const all = entries();
  const tiers = onlyPriority ? [onlyPriority] : PRIORITY_ORDER;
  for (const tier of tiers) {
    for (let i = all.length - 1; i >= 0; i--) {
      const entry = all[i]!;
      if (entry.priority !== tier) continue;
      if (!entry.enabled()) continue;
      if (entry.onBack()) return true;
    }
  }
  return false;
}

export function exitAppOnBack(): void {
  BackHandler.exitApp();
}
