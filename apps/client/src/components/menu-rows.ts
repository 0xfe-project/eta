import type { Signal, ViewRef } from "nsh";
import { signal } from "nsh";

interface MenuRowSource {
  checked: () => boolean;
  disabled: () => boolean;
}

interface Entry extends MenuRowSource {
  view?: ViewRef;
  order: Signal<number | undefined>;
}

export function createMenuRows() {
  const entries = new Set<Entry>();
  let pending: number | undefined;

  async function arrange() {
    const placed = await Promise.all(
      [...entries].map(async (entry) => ({
        entry,
        at: (await entry.view?.measure())?.pagePosition,
      })),
    );
    const shown = placed
      .flatMap(({ entry, at }) => (at ? [{ entry, at }] : []))
      .sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x)
      .map(({ entry }) => entry);
    shown.forEach((entry, index) => entry.order.set(index));
    return shown;
  }

  return {
    add(source: MenuRowSource) {
      const entry: Entry = {
        ...source,
        order: signal<number | undefined>(undefined),
      };
      entries.add(entry);
      return {
        order: entry.order,
        attach: (view: ViewRef) => {
          entry.view = view;
        },
        remove: () => {
          entries.delete(entry);
          if (entries.size === 0 && pending !== undefined) {
            cancelAnimationFrame(pending);
            pending = undefined;
          }
        },
      };
    },
    moved() {
      pending ??= requestAnimationFrame(() => {
        pending = undefined;
        void arrange();
      });
    },
    async focusStart() {
      const enabled = (await arrange()).filter((entry) => !entry.disabled());
      const start = enabled.find((entry) => entry.checked()) ?? enabled[0];
      start?.view?.focus();
    },
  };
}

export type MenuRows = ReturnType<typeof createMenuRows>;
