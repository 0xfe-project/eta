import type { Point, ViewRef } from "nsh";

interface DropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DropZoneTarget<K extends string = string> {
  key: K;
  rect: DropRect;
}

/** Pure point-in-rect hit-tester shared by Board column drops and Plan edge drops. */
export function hitTestDropZone<K extends string>(
  point: Point,
  zones: readonly DropZoneTarget<K>[],
): K | null {
  for (const zone of zones) {
    const { x, y, width, height } = zone.rect;
    if (
      point.x >= x &&
      point.x <= x + width &&
      point.y >= y &&
      point.y <= y + height
    ) {
      return zone.key;
    }
  }
  return null;
}

export interface DropZoneRegistry<K extends string> {
  bindRef: (key: K) => (el: ViewRef | null) => void;
  measure: () => Promise<DropZoneTarget<K>[]>;
  hitTest: (point: Point) => Promise<K | null>;
}

/** Collects `ViewRef` targets keyed by lane/task id and measures viewport rects on drag. */
export function createDropZoneRegistry<K extends string>(
  keys: () => readonly K[],
): DropZoneRegistry<K> {
  const refs = new Map<K, ViewRef>();

  const bindRef = (key: K) => (el: ViewRef | null) => {
    if (el) refs.set(key, el);
    else refs.delete(key);
  };

  const measure = async (): Promise<DropZoneTarget<K>[]> => {
    const measured = await Promise.all(
      keys().map(async (key): Promise<DropZoneTarget<K> | null> => {
        const ref = refs.get(key);
        if (!ref) return null;
        try {
          const box = await ref.measure();
          if (
            !box ||
            (box.bounds.size.width <= 0 && box.bounds.size.height <= 0)
          ) {
            return null;
          }
          return {
            key,
            rect: {
              x: box.pagePosition.x,
              y: box.pagePosition.y,
              width: box.bounds.size.width,
              height: box.bounds.size.height,
            },
          };
        } catch {
          return null;
        }
      }),
    );
    return measured.filter(
      (entry): entry is DropZoneTarget<K> => entry !== null,
    );
  };

  const hitTest = async (point: Point): Promise<K | null> => {
    const zones = await measure();
    return hitTestDropZone(point, zones);
  };

  return { bindRef, measure, hitTest };
}
