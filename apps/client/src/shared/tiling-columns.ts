import type { ConversationSummary } from "@eta/client-contracts";
import { clampPaneWidth, paneLimits } from "../app/pane-width";

/**
 * The Scrollable Tiling strip's columns. The left sidebar is the strip's tab bar, so a column
 * keeps the place it was opened at: a new one goes to the end, and activity never moves one. The
 * reader moves one by dragging its title (`draggedTilePlace`, `tileDragGeometry`, `moveTile`).
 */

/** Captain's column in the list of open columns (its conversation may not be known yet). */
export const captainTile = "@captain";

/** A column's two widths: its chat, and its right panel once that was dragged. */
export interface TileSize {
  chat: number;
  panel?: number;
}

/** How narrow and how wide a column's chat can be dragged: narrow enough to sit beside the
 * widest panel in a laptop window, wide enough to read a long line across a desktop. */
export const tileChatLimits = { min: 360, max: 1280 } as const;

/**
 * How wide every column is on a phone, where one is read at a time: the strip's width between its
 * paddings, less `peek` of the next column while there is another to swipe to.
 */
export function phoneTileWidth(params: {
  view: number;
  columns: number;
  gap: number;
  peek: number;
}): number {
  const { view, columns, gap, peek } = params;
  return Math.max(0, view - 2 * gap - (columns > 1 ? peek : 0));
}

/** Which of `columns` equal columns (one every `step`) a strip scrolled to `x` shows. */
export function phoneTileAt(x: number, step: number, columns: number): number {
  if (step <= 0) return 0;
  return Math.max(0, Math.min(columns - 1, Math.round(x / step)));
}

/** A chat width rounded and held to the column's range. */
export function clampTileChatWidth(width: number): number {
  if (!Number.isFinite(width)) return tileChatLimits.min;
  return Math.min(
    tileChatLimits.max,
    Math.max(tileChatLimits.min, Math.round(width)),
  );
}

/**
 * The widest a column's panel can be dragged: the panel's own limit, or where its chat would be
 * at its narrowest (the chat gives up width to the panel, never its last `min` points).
 */
export function tilePanelMax(chat: number, panel: number): number {
  return Math.max(
    paneLimits.nextPanel.min,
    Math.min(paneLimits.nextPanel.max, panel + chat - tileChatLimits.min),
  );
}

/**
 * A column after its panel's edge is dragged to `next`: the column keeps its width, so the edge
 * follows the pointer, and the chat gives up what the panel takes (or takes back what it gives).
 */
export function resizeTilePanel(
  chat: number,
  panel: number,
  next: number,
): { chat: number; panel: number } {
  const total = chat + panel;
  const target = clampPaneWidth("nextPanel", next);
  const chatWidth = clampTileChatWidth(total - target);
  return {
    chat: chatWidth,
    panel: clampPaneWidth("nextPanel", total - chatWidth),
  };
}

const isGroupTile = (id: string) => id !== captainTile;

/** Newest first, the order the sidebar lists groups in. */
function newestFirst(
  groups: readonly ConversationSummary[],
): ConversationSummary[] {
  return [...groups].sort(
    (a, b) =>
      Math.max(b.lastMessageAt ?? 0, b.updatedAt) -
      Math.max(a.lastMessageAt ?? 0, a.updatedAt),
  );
}

/** Opens `id` at the end of the strip; an open column stays where it is. */
export function openTile(open: readonly string[], id: string): string[] {
  return open.includes(id) ? [...open] : [...open, id];
}

/**
 * Closes `id`, the last column too (the strip may be left empty). `next` is the group column that
 * takes the focus if the closed one had it: the nearest to its left, else the first to its right,
 * else none — Captain's column takes the focus then, or nothing is left and nothing is selected.
 */
export function closeTile(
  open: readonly string[],
  id: string,
): { open: string[]; next: string | undefined } | undefined {
  const index = open.indexOf(id);
  if (index < 0) return undefined;
  const rest = open.filter((item) => item !== id);
  const left = open.slice(0, index).filter(isGroupTile).at(-1);
  const right = open.slice(index + 1).find(isGroupTile);
  return { open: rest, next: left ?? right };
}

/** The strip's columns in order, Captain's place showing its conversation once it is known. */
export function tileOrder(
  open: readonly string[],
  captainId: string | undefined,
): string[] {
  return open.flatMap((id) => {
    if (isGroupTile(id)) return [id];
    return captainId ? [captainId] : [];
  });
}

/**
 * Where a column carried `dx` points along the strip from place `from` lands: its place among the
 * other columns once it is let go, past the middle of every one it has crossed (they stand where
 * they were laid out).
 */
export function draggedTilePlace(params: {
  from: number;
  dx: number;
  /** Each column's laid-out width, in order. */
  widths: readonly number[];
  gap: number;
}): number {
  const { from, dx, widths, gap } = params;
  const centers: number[] = [];
  let carried = 0;
  let at = 0;
  for (const [index, width] of widths.entries()) {
    if (index === from) carried = at + width / 2 + dx;
    else centers.push(at + width / 2);
    at += width + gap;
  }
  let place = 0;
  for (const center of centers) if (carried > center) place += 1;
  return place;
}

/** How the strip is drawn while a column is dragged: every column off its laid-out place. */
export interface TileDragGeometry {
  /** How far each column is drawn from where it is laid out (the dragged one's is 0). */
  shifts: readonly number[];
  /** How far the dragged column is drawn where it lands (0 when it does not move). */
  landing: number;
}

/**
 * The drag's drawing: the column from `from` landing at `to` (its place among the others), the
 * ones it crosses drawn a column's width and a gap out of its way.
 */
export function tileDragGeometry(params: {
  from: number;
  to: number;
  widths: readonly number[];
  gap: number;
}): TileDragGeometry {
  const { from, to, widths, gap } = params;
  const others = widths.filter((_, index) => index !== from);
  let laidOutAt = 0;
  for (let index = 0; index < from; index += 1)
    laidOutAt += widths[index]! + gap;
  let landingAt = 0;
  for (let index = 0; index < to; index += 1) landingAt += others[index]! + gap;
  const step = widths[from]! + gap;
  return {
    shifts: widths.map((_, index) => {
      if (index === from) return 0;
      const among = index < from ? index : index - 1;
      const place = among < to ? among : among + 1;
      return place === index ? 0 : place > index ? step : -step;
    }),
    landing: landingAt - laidOutAt,
  };
}

/** The columns with the one at `from` moved to `to` (its place among the others). */
export function moveTile<T>(
  order: readonly T[],
  from: number,
  to: number,
): T[] {
  const moved = order[from];
  if (moved === undefined) return [...order];
  const rest = order.filter((_, index) => index !== from);
  rest.splice(to, 0, moved);
  return rest;
}

/**
 * The open columns after the groups or the selection changed. Columns of groups that are gone
 * or archived close; the selected group opens at the end when it is not open (not while the strip
 * is kept as Captain's column alone: that comes back so, whatever is selected). A strip never
 * filled yet starts with the selected group and the newest other one (the first two groups when
 * nothing is selected, `select` then naming the group to select), once the kept columns are read
 * back; one the reader emptied since (Captain's column alone) stays as it is.
 */
export function reconcileTiles(params: {
  open: readonly string[];
  /** The live (not archived) groups. */
  groups: readonly ConversationSummary[];
  selected: string;
  /** Whether the strip has been filled once: only the first fill adds a neighbor. */
  started: boolean;
  /** Whether the kept columns have been read back: a strip with no group column is filled only once they have. */
  settled?: boolean;
  /** Columns kept from the last visit: they replace the open ones when any of them still exist; an empty list is a strip the reader emptied, which comes back empty. */
  restored?: readonly string[];
}): { open: string[]; started: boolean; select?: string } {
  const valid = new Set(params.groups.map((g) => g.id));
  const keep = (id: string) => !isGroupTile(id) || valid.has(id);
  let open = params.open.filter(keep);
  let started = params.started;
  const kept = params.restored?.filter(keep);
  // Columns kept from the last visit replace the open ones — an empty list too (the reader closed
  // every column); kept ones that all disappeared leave the strip to be filled afresh.
  if (kept && (kept.length > 0 || params.restored?.length === 0)) {
    open = kept;
    started = true;
    // Kept as Captain's column alone: it comes back so, whatever is selected (the shell keeps a
    // group selected); a group picked opens its column then.
    if (kept.length > 0 && kept.every((id) => !isGroupTile(id)))
      return { open, started };
  }
  const selected = valid.has(params.selected) ? params.selected : "";
  if (selected) open = openTile(open, selected);
  const groupCount = open.filter(isGroupTile).length;
  if (params.groups.length === 0) return { open, started };
  const recent = newestFirst(params.groups);
  if (groupCount === 0) {
    // Filled once before (the reader may have closed every group column since), or not yet known
    // to be new: it stays as it is.
    if (started || params.settled === false) return { open, started };
    const first = recent.slice(0, 2).map((g) => g.id);
    return {
      open: [...open, ...first],
      started: true,
      ...(selected || !first[0] ? {} : { select: first[0] }),
    };
  }
  if (!started && groupCount === 1 && recent.length > 1) {
    const only = open.find(isGroupTile);
    const neighbor = recent.find((g) => g.id !== only);
    return { open: neighbor ? [...open, neighbor.id] : open, started: true };
  }
  return { open, started: true };
}

/** The open columns kept for a host, or `undefined` when nothing usable is stored. */
export function parseStoredTiles(
  raw: string | null | undefined,
): string[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.every((id): id is string => typeof id === "string" && id !== "")
    ) {
      return [...new Set(parsed)];
    }
  } catch {
    // A list written by something else: start over.
  }
  return undefined;
}

/** Where the strip keeps its open columns for a host (conversation ids belong to one host). */
export function storedTilesKey(origin: string | undefined): string {
  return `eta.next.tiling.open:${origin ?? "local"}`;
}

/** Where a host's columns keep the widths they were dragged to. */
export function storedTileSizesKey(origin: string | undefined): string {
  return `eta.next.tiling.sizes:${origin ?? "local"}`;
}

/**
 * The widths kept for a host, by column; `undefined` when nothing usable is stored. A column
 * written some other way is left out, and the widths are held to their ranges.
 */
export function parseStoredTileSizes(
  raw: string | null | undefined,
): Record<string, TileSize> | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return undefined;
    }
    const sizes: Record<string, TileSize> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (id === "" || typeof value !== "object" || value === null) continue;
      const { chat, panel } = value as Record<string, unknown>;
      if (typeof chat !== "number" || !Number.isFinite(chat)) continue;
      sizes[id] = {
        chat: clampTileChatWidth(chat),
        ...(typeof panel === "number" && Number.isFinite(panel)
          ? { panel: clampPaneWidth("nextPanel", panel) }
          : {}),
      };
    }
    return sizes;
  } catch {
    // Widths written by something else: start over.
  }
  return undefined;
}
