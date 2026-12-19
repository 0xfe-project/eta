import type { BackProgressEvent } from "nsh/mobile";
import { cleanup, computed, effect, platform, signal, untracked } from "nsh";
import { BackHandler } from "nsh/mobile";

export type { BackProgressEvent };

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
  onProgress?: (event: BackProgressEvent) => void;
}

interface NativeNavStackEntry {
  priority: BackPriority;
  enabled: () => boolean;
}

const entries = signal<BackHandlerEntry[]>([]);
const nativeStacks = signal<NativeNavStackEntry[]>([]);
const nativeListeners: symbol[] = [];
const nativeProgressListeners: symbol[] = [];
const nativeProgressCount = signal(0);

function highestActiveNativeStackTier(): number {
  const stacks = nativeStacks();
  let best = PRIORITY_ORDER.length;
  for (let i = 0; i < stacks.length; i++) {
    const stack = stacks[i]!;
    if (!stack.enabled()) continue;
    const idx = PRIORITY_ORDER.indexOf(stack.priority);
    if (idx !== -1 && idx < best) best = idx;
  }
  return best;
}

/**
 * Registers an active native `<NavStack>` so Android `BackHandler` defers
 * lower-priority JS back handlers and detaches native `"progress"` listeners
 * while the stack owns the top-most back interaction (allowing Android's
 * built-in Predictive Back preview and native stack pop without double-pop).
 */
export function registerNativeNavStack(options: {
  enabled: () => boolean;
  priority?: BackPriority;
}): () => void {
  const entry: NativeNavStackEntry = {
    priority: options.priority ?? "detail",
    enabled: options.enabled,
  };
  nativeStacks.update((all) => [...all, entry]);
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    nativeStacks.update((all) => all.filter((item) => item !== entry));
  };
  cleanup(dispose);
  return dispose;
}

let activeGesture: {
  entry: BackHandlerEntry | null;
  lastEdge?: "left" | "right";
  orphaned?: boolean;
} | null = null;

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}

function callUnsub(fn: unknown): void {
  if (typeof fn === "function") {
    fn();
  } else if (fn && typeof (fn as Promise<unknown>).then === "function") {
    void (fn as Promise<unknown>).then((resolved) => {
      if (typeof resolved === "function") resolved();
    });
  }
}

function findTopProgressOwner(): BackHandlerEntry | undefined {
  const all = entries();
  for (const tier of PRIORITY_ORDER) {
    for (let i = all.length - 1; i >= 0; i--) {
      const entry = all[i]!;
      if (entry.priority !== tier) continue;
      if (!entry.enabled()) continue;
      // Root exit handler without `onProgress` delegates to Android's system
      // predictive back-to-home preview instead of locking the gesture.
      if (entry.priority === "root" && !entry.onProgress) continue;
      return entry;
    }
  }
  return undefined;
}

/**
 * Registers a layer in the unified Android/HarmonyOS LIFO back-press stack.
 *
 * Handlers are evaluated by priority (`overlay` > `drawer` > `detail` >
 * `navigation` > `root`), and strictly LIFO (newest registered first) within
 * each priority tier.
 *
 * Because NSH binds `BackHandler.on("press" | "progress", ...)` to the calling
 * component's reactive scope, each registration attaches its own scoped native
 * listener guarded by `nativeListeners.at(-1) === token` (and
 * `nativeProgressListeners.at(-1) === progressToken`) so only the newest active
 * listener dispatches once per hardware press / gesture tick, and unmounting
 * any component in any order leaves remaining listeners intact.
 *
 * Native `"progress"` listeners are attached reactively ONLY while at least
 * one non-root (or `onProgress`-bearing) handler is enabled, so Android 14+'s
 * system predictive back-to-home animation works normally at the app root.
 */
export function registerBackHandler(options: {
  onBack: () => boolean | void;
  enabled?: () => boolean;
  priority?: BackPriority;
  onProgress?: (event: BackProgressEvent) => void;
}): () => void {
  const priority = options.priority ?? "detail";
  const enabled = () => (options.enabled ? options.enabled() : true);
  const entry: BackHandlerEntry = {
    priority,
    enabled,
    onBack: () => options.onBack() !== false,
    onProgress: options.onProgress,
  };
  entries.update((all) => [...all, entry]);

  let disposed = false;
  let stopNative: (() => void) | undefined;
  let stopProgress: (() => void) | undefined;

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
      callUnsub(unsubscribe);
    };

    const progressToken = Symbol("back-progress");
    let progressAttached = false;
    let unsubProgress: unknown;

    const attachProgress = () => {
      if (disposed || progressAttached) return;
      progressAttached = true;
      nativeProgressListeners.push(progressToken);
      nativeProgressCount.set(nativeProgressListeners.length);
      unsubProgress = BackHandler.on("progress", (ev) => {
        if (nativeProgressListeners.at(-1) !== progressToken) return;
        dispatchBackProgress(ev);
      });
    };

    const detachProgress = () => {
      if (!progressAttached) return;
      progressAttached = false;
      const idx = nativeProgressListeners.indexOf(progressToken);
      if (idx !== -1) nativeProgressListeners.splice(idx, 1);
      nativeProgressCount.set(nativeProgressListeners.length);
      const fn = unsubProgress;
      unsubProgress = undefined;
      callUnsub(fn);
    };

    const myTier = PRIORITY_ORDER.indexOf(priority);
    const wantsProgress = computed(
      () =>
        !disposed &&
        enabled() &&
        (priority !== "root" || options.onProgress !== undefined) &&
        myTier <= highestActiveNativeStackTier(),
    );

    if (untracked(wantsProgress)) attachProgress();
    effect(() => {
      if (wantsProgress()) {
        attachProgress();
        return () => detachProgress();
      }
      detachProgress();
      return undefined;
    });
    stopProgress = detachProgress;
  }

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (activeGesture?.entry === entry && !activeGesture.orphaned) {
      const edge = activeGesture.lastEdge;
      activeGesture = { entry: null, lastEdge: edge, orphaned: true };
      entry.onProgress?.(
        edge
          ? { phase: "cancel", progress: 0, edge }
          : { phase: "cancel", progress: 0 },
      );
    }
    entries.update((all) => all.filter((item) => item !== entry));
    stopProgress?.();
    stopNative?.();
  };
  cleanup(dispose);
  return dispose;
}

export function isProgressListenerAttached(): boolean {
  return nativeProgressCount() > 0;
}

export function hasActiveBackHandler(onlyPriority?: BackPriority): boolean {
  const all = entries();
  for (let i = all.length - 1; i >= 0; i--) {
    const entry = all[i]!;
    if (onlyPriority && entry.priority !== onlyPriority) continue;
    if (entry.enabled()) return true;
  }
  const stacks = nativeStacks();
  for (let i = stacks.length - 1; i >= 0; i--) {
    const stack = stacks[i]!;
    if (onlyPriority && stack.priority !== onlyPriority) continue;
    if (stack.enabled()) return true;
  }
  return false;
}

export function dispatchBackProgress(event: BackProgressEvent): boolean {
  const progress = clamp01(event.progress);
  const normalized: BackProgressEvent = event.edge
    ? { phase: event.phase, progress, edge: event.edge }
    : { phase: event.phase, progress };

  if (event.phase === "start") {
    if (activeGesture?.entry && !activeGesture.orphaned) {
      const prevEdge = activeGesture.lastEdge;
      activeGesture.entry.onProgress?.(
        prevEdge
          ? { phase: "cancel", progress: 0, edge: prevEdge }
          : { phase: "cancel", progress: 0 },
      );
    }
    const owner = findTopProgressOwner();
    if (!owner) {
      activeGesture = null;
      return false;
    }
    activeGesture = { entry: owner, lastEdge: event.edge };
    owner.onProgress?.(normalized);
    return true;
  }

  if (!activeGesture) return false;
  if (event.edge) activeGesture.lastEdge = event.edge;

  if (activeGesture.orphaned || !activeGesture.entry) {
    if (event.phase === "end" || event.phase === "cancel") {
      activeGesture = null;
    }
    return false;
  }

  const locked = activeGesture.entry;
  if (event.phase === "move" && !locked.enabled()) {
    const edge = activeGesture.lastEdge;
    activeGesture = { entry: null, lastEdge: edge, orphaned: true };
    locked.onProgress?.(
      edge
        ? { phase: "cancel", progress: 0, edge }
        : { phase: "cancel", progress: 0 },
    );
    return false;
  }

  if (event.phase === "end" || event.phase === "cancel") {
    activeGesture = null;
  }
  locked.onProgress?.(normalized);
  return true;
}

export function dispatchBackPress(onlyPriority?: BackPriority): boolean {
  const all = entries();
  const tiers = onlyPriority ? [onlyPriority] : PRIORITY_ORDER;
  const nativeTier = onlyPriority
    ? PRIORITY_ORDER.length
    : highestActiveNativeStackTier();
  for (const tier of tiers) {
    for (let i = all.length - 1; i >= 0; i--) {
      const entry = all[i]!;
      if (entry.priority !== tier) continue;
      if (!entry.enabled()) continue;
      if (entry.onBack()) return true;
    }
    if (!onlyPriority && PRIORITY_ORDER.indexOf(tier) >= nativeTier) {
      // Yield to NSH's native `<NavStack>` so the system pops the top route
      // instead of falling through to lower-priority JS handlers (tab/root).
      return false;
    }
  }
  return false;
}

export function exitAppOnBack(): void {
  BackHandler.exitApp();
}

if (platform.os === "web") {
  (globalThis as Record<string, unknown>).__etaBackHandler = {
    dispatchBackProgress,
    dispatchBackPress,
    hasActiveBackHandler,
  };
}
