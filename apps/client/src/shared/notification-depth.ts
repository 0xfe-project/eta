import { cleanup, context, effect, signal, untracked } from "nsh";

interface ActiveHost {
  id: number;
  depth: number;
  seq: number;
}

/** Current dialog/modal nesting depth so root hosts never shadow open dialogs regardless of mount order. */
export const NotificationDepth = context<() => number>(() => 0);

const activeHosts = signal<ActiveHost[]>([]);
let nextHostId = 0;
let nextHostSeq = 0;

function topHostId(hosts: readonly ActiveHost[]): number | undefined {
  let best: ActiveHost | undefined;
  for (const entry of hosts) {
    if (
      !best ||
      entry.depth > best.depth ||
      (entry.depth === best.depth && entry.seq > best.seq)
    ) {
      best = entry;
    }
  }
  return best?.id;
}

/**
 * Registers a notification host portal and returns a reactive signal indicating
 * whether it currently holds topmost rendering ownership.
 */
export function registerNotificationHost(params: {
  active: () => boolean;
  depth: () => number;
}): () => boolean {
  const id = ++nextHostId;

  effect(() => {
    const active = params.active();
    const depth = params.depth();
    untracked(() => {
      if (active) {
        activeHosts.update((all) => {
          const existing = all.find((entry) => entry.id === id);
          if (existing && existing.depth === depth) return all;
          return [
            ...all.filter((entry) => entry.id !== id),
            { id, depth, seq: ++nextHostSeq },
          ];
        });
      } else {
        activeHosts.update((all) => all.filter((entry) => entry.id !== id));
      }
    });
  });

  cleanup(() =>
    activeHosts.update((all) => all.filter((entry) => entry.id !== id)),
  );

  return () => topHostId(activeHosts()) === id;
}

/** Whether the global host error alert's raw Details section is expanded. */
export const errorDetailsOpen = signal(false);
let lastErrorKey = "";

/** Collapses the shared host error details drawer when the error payload changes. */
export function syncHostErrorDetails(error: string, detail: string): void {
  const key = `${error}\0${detail}`;
  if (key !== lastErrorKey) {
    lastErrorKey = key;
    errorDetailsOpen.set(false);
  }
}

/** Resets shared host error details expansion when dismissed. */
export function resetHostErrorDetails(): void {
  errorDetailsOpen.set(false);
  lastErrorKey = "";
}
