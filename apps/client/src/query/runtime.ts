import type { createHost } from "../services/host";
import {
  environmentManager,
  focusManager,
  notifyManager,
  onlineManager,
} from "@tanstack/query-core";
import { batch, effect, lifecycle, untracked } from "nsh";

let runtimeInstalled = false;
let activeHostToken: symbol | undefined;

type RuntimeHost = Pick<ReturnType<typeof createHost>, "state" | "paused"> & {
  attachEffect?: (run: () => void) => void;
};

/**
 * Installs global `@tanstack/query-core` runtime bridges for `nsh` (Web + LLRT native).
 * Idempotent across mounts and test fixtures.
 */
export function installQueryRuntime(): void {
  // LLRT native runtimes have `typeof window === "undefined"`. Force client mode
  // so staleTime/refetchInterval timers stay active and gcTime is not Infinity.
  environmentManager.setIsServer(() => false);
  if (runtimeInstalled) return;
  runtimeInstalled = true;

  notifyManager.setBatchNotifyFunction(batch);
  notifyManager.setScheduler((cb) => queueMicrotask(cb));
  focusManager.setEventListener((handleFocus) => {
    handleFocus(untracked(lifecycle) === "active");
    return undefined;
  });
  onlineManager.setEventListener(() => undefined);
}

/**
 * Syncs `nsh` foreground lifecycle and the host WebSocket state into query-core's
 * `focusManager` and `onlineManager`.
 */
export function bindHostToQueryRuntime(host: RuntimeHost): () => void {
  installQueryRuntime();
  const token = Symbol("eta-query-host");
  activeHostToken = token;
  let disposed = false;

  const syncFocus = () => {
    const focused = lifecycle() === "active";
    if (!disposed && activeHostToken === token) {
      focusManager.setFocused(focused);
    }
  };

  const syncOnline = () => {
    const online =
      (host.state?.().status ?? "open") === "open" &&
      !(host.paused?.() ?? false);
    if (!disposed && activeHostToken === token) {
      onlineManager.setOnline(online);
    }
  };

  untracked(() => {
    syncFocus();
    syncOnline();
  });

  if (host.attachEffect) {
    host.attachEffect(syncFocus);
    host.attachEffect(syncOnline);
  } else {
    effect(syncFocus);
    effect(syncOnline);
  }

  return () => {
    disposed = true;
    if (activeHostToken === token) {
      onlineManager.setOnline(false);
    }
  };
}
