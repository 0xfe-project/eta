import type { Bounds } from "nsh";
import { signal, Storage } from "nsh";

export type SidebarUtilityNavId =
  | "pending"
  | "tasks"
  | "routines"
  | "plugins"
  | "market"
  | "usage";

export type SidebarNavBucket = "pinned" | "more";

export interface SidebarNavLayout {
  pinned: SidebarUtilityNavId[];
  more: SidebarUtilityNavId[];
}

export type RightTabId =
  | "members"
  | "pending"
  | "tasks"
  | "artifacts"
  | "files"
  | "terminal";

export const SIDEBAR_NAV_STORAGE_KEY = "eta.next.sidebar.nav";
export const RIGHT_TABS_STORAGE_KEY = "eta.next.chat.rightTabs";

export const DEFAULT_SIDEBAR_NAV_LAYOUT: {
  readonly pinned: readonly SidebarUtilityNavId[];
  readonly more: readonly SidebarUtilityNavId[];
} = {
  pinned: ["pending", "tasks"],
  more: ["routines", "plugins", "market", "usage"],
};

export const DEFAULT_RIGHT_TAB_ORDER: readonly RightTabId[] = [
  "members",
  "pending",
  "tasks",
  "artifacts",
  "files",
  "terminal",
];

const SIDEBAR_NAV_IDS: ReadonlySet<string> = new Set<SidebarUtilityNavId>([
  "pending",
  "tasks",
  "routines",
  "plugins",
  "market",
  "usage",
]);

const RIGHT_TAB_IDS: ReadonlySet<string> = new Set<RightTabId>([
  "members",
  "pending",
  "tasks",
  "artifacts",
  "files",
  "terminal",
]);

function isSidebarUtilityNavId(value: unknown): value is SidebarUtilityNavId {
  return typeof value === "string" && SIDEBAR_NAV_IDS.has(value);
}

function isRightTabId(value: unknown): value is RightTabId {
  return typeof value === "string" && RIGHT_TAB_IDS.has(value);
}

function defaultSidebarNavLayout(): SidebarNavLayout {
  return {
    pinned: [...DEFAULT_SIDEBAR_NAV_LAYOUT.pinned],
    more: [...DEFAULT_SIDEBAR_NAV_LAYOUT.more],
  };
}

function defaultRightTabOrder(): RightTabId[] {
  return [...DEFAULT_RIGHT_TAB_ORDER];
}

function parseJsonIfString(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

/**
 * Normalizes a persisted or candidate sidebar utility navigation layout.
 * Deduplicates across buckets (`pinned` wins on conflict), drops unknown IDs,
 * and restores any missing default IDs into their default bucket.
 */
export function normalizeSidebarNavLayout(raw: unknown): SidebarNavLayout {
  const parsed = parseJsonIfString(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return defaultSidebarNavLayout();
  }

  const record = parsed as { pinned?: unknown; more?: unknown };
  const rawPinned = Array.isArray(record.pinned) ? record.pinned : [];
  const rawMore = Array.isArray(record.more) ? record.more : [];

  const seen = new Set<SidebarUtilityNavId>();
  const pinned: SidebarUtilityNavId[] = [];
  const more: SidebarUtilityNavId[] = [];

  for (const item of rawPinned) {
    if (isSidebarUtilityNavId(item) && !seen.has(item)) {
      seen.add(item);
      pinned.push(item);
    }
  }

  for (const item of rawMore) {
    if (isSidebarUtilityNavId(item) && !seen.has(item)) {
      seen.add(item);
      more.push(item);
    }
  }

  for (const id of DEFAULT_SIDEBAR_NAV_LAYOUT.pinned) {
    if (!seen.has(id)) {
      seen.add(id);
      pinned.push(id);
    }
  }

  for (const id of DEFAULT_SIDEBAR_NAV_LAYOUT.more) {
    if (!seen.has(id)) {
      seen.add(id);
      more.push(id);
    }
  }

  return { pinned, more };
}

/**
 * Purely moves `itemId` to `targetBucket` at `targetIndex` (clamped to valid range).
 */
export function moveSidebarNavItem(
  layout: SidebarNavLayout,
  itemId: SidebarUtilityNavId,
  targetBucket: SidebarNavBucket,
  targetIndex: number,
): SidebarNavLayout {
  const normalized = normalizeSidebarNavLayout(layout);
  if (!isSidebarUtilityNavId(itemId)) return normalized;

  const pinned = normalized.pinned.filter((id) => id !== itemId);
  const more = normalized.more.filter((id) => id !== itemId);
  const dest = targetBucket === "pinned" ? pinned : more;
  const idx = Number.isFinite(targetIndex)
    ? Math.max(0, Math.min(dest.length, Math.trunc(targetIndex)))
    : dest.length;
  dest.splice(idx, 0, itemId);

  return { pinned, more };
}

export function isDefaultSidebarNavLayout(layout: SidebarNavLayout): boolean {
  return (
    layout.pinned.length === DEFAULT_SIDEBAR_NAV_LAYOUT.pinned.length &&
    layout.more.length === DEFAULT_SIDEBAR_NAV_LAYOUT.more.length &&
    layout.pinned.every(
      (id, idx) => id === DEFAULT_SIDEBAR_NAV_LAYOUT.pinned[idx],
    ) &&
    layout.more.every((id, idx) => id === DEFAULT_SIDEBAR_NAV_LAYOUT.more[idx])
  );
}

/**
 * Normalizes a persisted or candidate Chat right-sidebar tab order.
 * Deduplicates, drops unknown IDs, and appends any missing default tabs.
 */
export function normalizeRightTabOrder(raw: unknown): RightTabId[] {
  const parsed = parseJsonIfString(raw);
  if (!Array.isArray(parsed)) return defaultRightTabOrder();

  const seen = new Set<RightTabId>();
  const order: RightTabId[] = [];

  for (const item of parsed) {
    if (isRightTabId(item) && !seen.has(item)) {
      seen.add(item);
      order.push(item);
    }
  }

  for (const id of DEFAULT_RIGHT_TAB_ORDER) {
    if (!seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }

  return order;
}

/**
 * Purely moves `tabId` to `targetIndex` (clamped to valid range).
 */
export function moveRightTab(
  order: readonly RightTabId[],
  tabId: RightTabId,
  targetIndex: number,
): RightTabId[] {
  const normalized = normalizeRightTabOrder(order);
  if (!isRightTabId(tabId)) return normalized;

  const next = normalized.filter((id) => id !== tabId);
  const idx = Number.isFinite(targetIndex)
    ? Math.max(0, Math.min(next.length, Math.trunc(targetIndex)))
    : next.length;
  next.splice(idx, 0, tabId);

  return next;
}

export function isDefaultRightTabOrder(order: readonly RightTabId[]): boolean {
  return (
    order.length === DEFAULT_RIGHT_TAB_ORDER.length &&
    order.every((id, idx) => id === DEFAULT_RIGHT_TAB_ORDER[idx])
  );
}

export interface SidebarNavDropTarget {
  bucket: SidebarNavBucket;
  slotIndex: number;
  targetIndex: number;
  overMoreHeader: boolean;
  indicatorY: number;
  indented: boolean;
  isNoOp: boolean;
}

/**
 * Resolves the target bucket, insertion index, and accent indicator Y coordinate
 * inside the sidebar nav container from synchronous `onLayout` bounds.
 */
export function resolveSidebarNavDrop(params: {
  layout: SidebarNavLayout;
  draggedId: SidebarUtilityNavId;
  sourceBucket: SidebarNavBucket;
  pointerY: number;
  moreOpen: boolean;
  pinnedFrames: ReadonlyMap<SidebarUtilityNavId, Bounds>;
  moreHeaderFrame: Bounds | null;
  moreListFrame: Bounds | null;
  moreFrames: ReadonlyMap<SidebarUtilityNavId, Bounds>;
}): SidebarNavDropTarget | null {
  const {
    layout,
    draggedId,
    sourceBucket,
    pointerY,
    moreOpen,
    pinnedFrames,
    moreHeaderFrame,
    moreListFrame,
    moreFrames,
  } = params;

  const fromIndex = layout[sourceBucket].indexOf(draggedId);
  if (fromIndex === -1) return null;

  let targetBucket: SidebarNavBucket = sourceBucket;
  let moreBottom = 0;

  if (moreHeaderFrame) {
    const moreTop = moreHeaderFrame.origin.y;
    moreBottom = moreTop + moreHeaderFrame.size.height;
    const moreMid = moreTop + moreHeaderFrame.size.height / 2;

    if (sourceBucket === "pinned") {
      if (pointerY < moreTop) {
        targetBucket = "pinned";
      } else if (pointerY <= moreBottom) {
        return {
          bucket: "more",
          slotIndex: 0,
          targetIndex: 0,
          overMoreHeader: true,
          indicatorY: moreBottom,
          indented: false,
          isNoOp: false,
        };
      } else {
        targetBucket = "more";
      }
    } else {
      targetBucket = pointerY < moreMid ? "pinned" : "more";
    }
  }

  if (targetBucket === "pinned") {
    if (layout.pinned.length === 0) {
      return {
        bucket: "pinned",
        slotIndex: 0,
        targetIndex: 0,
        overMoreHeader: false,
        indicatorY: moreHeaderFrame ? Math.max(0, moreHeaderFrame.origin.y) : 0,
        indented: false,
        isNoOp: false,
      };
    }

    let slotIndex = layout.pinned.length;
    for (let i = 0; i < layout.pinned.length; i += 1) {
      const frame = pinnedFrames.get(layout.pinned[i]!);
      if (!frame) continue;
      if (pointerY < frame.origin.y + frame.size.height / 2) {
        slotIndex = i;
        break;
      }
    }

    let indicatorY = 0;
    if (slotIndex === 0) {
      indicatorY = pinnedFrames.get(layout.pinned[0]!)?.origin.y ?? 0;
    } else if (slotIndex >= layout.pinned.length) {
      const last = pinnedFrames.get(layout.pinned[layout.pinned.length - 1]!);
      indicatorY = last ? last.origin.y + last.size.height : 0;
    } else {
      const prev = pinnedFrames.get(layout.pinned[slotIndex - 1]!);
      const next = pinnedFrames.get(layout.pinned[slotIndex]!);
      if (prev && next) {
        indicatorY = (prev.origin.y + prev.size.height + next.origin.y) / 2;
      } else if (next) {
        indicatorY = next.origin.y;
      } else if (prev) {
        indicatorY = prev.origin.y + prev.size.height;
      }
    }

    const isNoOp =
      sourceBucket === "pinned" &&
      (slotIndex === fromIndex || slotIndex === fromIndex + 1);
    const targetIndex =
      sourceBucket === "pinned" && slotIndex > fromIndex
        ? slotIndex - 1
        : slotIndex;

    return {
      bucket: "pinned",
      slotIndex,
      targetIndex,
      overMoreHeader: false,
      indicatorY,
      indented: false,
      isNoOp,
    };
  }

  if (layout.more.length === 0) {
    return {
      bucket: "more",
      slotIndex: 0,
      targetIndex: 0,
      overMoreHeader: false,
      indicatorY: moreListFrame ? moreListFrame.origin.y : moreBottom,
      indented: true,
      isNoOp: false,
    };
  }

  if (!moreOpen || !moreListFrame) {
    return {
      bucket: "more",
      slotIndex: 0,
      targetIndex: 0,
      overMoreHeader: false,
      indicatorY: moreBottom,
      indented: false,
      isNoOp: sourceBucket === "more" && fromIndex === 0,
    };
  }

  const listY = moreListFrame.origin.y;
  let slotIndex = layout.more.length;
  for (let i = 0; i < layout.more.length; i += 1) {
    const frame = moreFrames.get(layout.more[i]!);
    if (!frame) continue;
    if (pointerY < listY + frame.origin.y + frame.size.height / 2) {
      slotIndex = i;
      break;
    }
  }

  let indicatorY = listY;
  if (slotIndex === 0) {
    const first = moreFrames.get(layout.more[0]!);
    indicatorY = first ? listY + first.origin.y : listY;
  } else if (slotIndex >= layout.more.length) {
    const last = moreFrames.get(layout.more[layout.more.length - 1]!);
    indicatorY = last
      ? listY + last.origin.y + last.size.height
      : listY + moreListFrame.size.height;
  } else {
    const prev = moreFrames.get(layout.more[slotIndex - 1]!);
    const next = moreFrames.get(layout.more[slotIndex]!);
    if (prev && next) {
      indicatorY =
        listY + (prev.origin.y + prev.size.height + next.origin.y) / 2;
    } else if (next) {
      indicatorY = listY + next.origin.y;
    } else if (prev) {
      indicatorY = listY + prev.origin.y + prev.size.height;
    }
  }

  const isNoOp =
    sourceBucket === "more" &&
    (slotIndex === fromIndex || slotIndex === fromIndex + 1);
  const targetIndex =
    sourceBucket === "more" && slotIndex > fromIndex
      ? slotIndex - 1
      : slotIndex;

  return {
    bucket: "more",
    slotIndex,
    targetIndex,
    overMoreHeader: false,
    indicatorY,
    indented: true,
    isNoOp,
  };
}

export interface HorizontalTabDropTarget {
  slotIndex: number;
  targetIndex: number;
  indicatorX: number;
  isNoOp: boolean;
}

/**
 * Resolves the target insertion slot and vertical bar X coordinate
 * inside the horizontal tablist from synchronous `onLayout` bounds.
 */
export function resolveHorizontalTabDrop(params: {
  order: readonly RightTabId[];
  draggedId: RightTabId;
  pointerX: number;
  frames: ReadonlyMap<RightTabId, Bounds>;
}): HorizontalTabDropTarget | null {
  const { order, draggedId, pointerX, frames } = params;

  const fromIndex = order.indexOf(draggedId);
  if (fromIndex === -1) return null;

  let slotIndex = order.length;
  for (let i = 0; i < order.length; i += 1) {
    const frame = frames.get(order[i]!);
    if (!frame) continue;
    if (pointerX < frame.origin.x + frame.size.width / 2) {
      slotIndex = i;
      break;
    }
  }

  const isNoOp = slotIndex === fromIndex || slotIndex === fromIndex + 1;
  const targetIndex = slotIndex > fromIndex ? slotIndex - 1 : slotIndex;

  let indicatorX = 0;
  if (slotIndex === 0) {
    const first = frames.get(order[0]!);
    indicatorX = first ? Math.max(4, first.origin.x - 4) : 4;
  } else if (slotIndex >= order.length) {
    const last = frames.get(order[order.length - 1]!);
    indicatorX = last ? last.origin.x + last.size.width + 4 : 0;
  } else {
    const prev = frames.get(order[slotIndex - 1]!);
    const next = frames.get(order[slotIndex]!);
    if (prev && next) {
      indicatorX = (prev.origin.x + prev.size.width + next.origin.x) / 2 - 1;
    } else if (next) {
      indicatorX = Math.max(0, next.origin.x - 2);
    } else if (prev) {
      indicatorX = prev.origin.x + prev.size.width + 2;
    }
  }

  return {
    slotIndex,
    targetIndex,
    indicatorX,
    isNoOp,
  };
}

const sidebarNavSignal = signal<SidebarNavLayout>(defaultSidebarNavLayout());
let sidebarNavLoaded = false;
let sidebarNavTouched = false;

function loadSidebarNav(): void {
  if (sidebarNavLoaded) return;
  sidebarNavLoaded = true;
  void Storage.getItem(SIDEBAR_NAV_STORAGE_KEY)
    .then((raw) => {
      // A drag made before storage answered is newer than what it held.
      if (raw !== null && !sidebarNavTouched) {
        sidebarNavSignal.set(normalizeSidebarNavLayout(raw));
      }
    })
    .catch(() => {});
}

export function sidebarNavLayout(): SidebarNavLayout {
  loadSidebarNav();
  return sidebarNavSignal();
}

export function setSidebarNavLayout(next: SidebarNavLayout): void {
  loadSidebarNav();
  sidebarNavTouched = true;
  const normalized = normalizeSidebarNavLayout(next);
  sidebarNavSignal.set(normalized);
  void Storage.setItem(
    SIDEBAR_NAV_STORAGE_KEY,
    JSON.stringify(normalized),
  ).catch(() => {});
}

export function resetSidebarNavLayout(): SidebarNavLayout {
  sidebarNavTouched = true;
  const reset = defaultSidebarNavLayout();
  sidebarNavSignal.set(reset);
  void Storage.setItem(SIDEBAR_NAV_STORAGE_KEY, JSON.stringify(reset)).catch(
    () => {},
  );
  return reset;
}

const rightTabsSignal = signal<RightTabId[]>(defaultRightTabOrder());
const rightTabsHydratedSignal = signal(false);
let rightTabsLoaded = false;
let rightTabsTouched = false;

function loadRightTabs(): void {
  if (rightTabsLoaded) return;
  rightTabsLoaded = true;
  void Storage.getItem(RIGHT_TABS_STORAGE_KEY)
    .then((raw) => {
      // A drag made before storage answered is newer than what it held.
      if (raw !== null && !rightTabsTouched) {
        rightTabsSignal.set(normalizeRightTabOrder(raw));
      }
      rightTabsHydratedSignal.set(true);
    })
    .catch(() => {
      rightTabsHydratedSignal.set(true);
    });
}

export function rightTabOrder(): RightTabId[] {
  loadRightTabs();
  return rightTabsSignal();
}

export function rightTabsHydrated(): boolean {
  loadRightTabs();
  return rightTabsHydratedSignal();
}

export function setRightTabOrder(next: readonly RightTabId[]): void {
  loadRightTabs();
  rightTabsTouched = true;
  const normalized = normalizeRightTabOrder(next);
  rightTabsSignal.set(normalized);
  void Storage.setItem(
    RIGHT_TABS_STORAGE_KEY,
    JSON.stringify(normalized),
  ).catch(() => {});
}

export function resetRightTabOrder(): RightTabId[] {
  rightTabsTouched = true;
  const reset = defaultRightTabOrder();
  rightTabsSignal.set(reset);
  void Storage.setItem(RIGHT_TABS_STORAGE_KEY, JSON.stringify(reset)).catch(
    () => {},
  );
  return reset;
}
