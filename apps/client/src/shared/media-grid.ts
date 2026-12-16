import type { PixelSize } from "./picture-viewer-state";

const SINGLE_MAX_WIDTH = 440;
const SINGLE_DEFAULT_WIDTH = 360;
const SINGLE_MIN_WIDTH = 180;
const SINGLE_MIN_HEIGHT = 120;
const SINGLE_MAX_HEIGHT = 320;

const GRID_NARROW_BREAKPOINT = 240;
const GRID_THREE_COL_THREE_ITEMS_BREAKPOINT = 460;
const GRID_THREE_COL_MANY_BREAKPOINT = 480;
const GRID_MIN_IMAGE_HEIGHT = 112;
const GRID_MAX_IMAGE_HEIGHT = 200;
const GRID_PREFERRED_CELL_2COL = 220;
const GRID_PREFERRED_CELL_3COL = 180;

const DEFAULT_ASPECT_RATIO = 0.625;
const FALLBACK_CELL_WIDTH_2COL = 280;
const FALLBACK_CELL_WIDTH_3COL = 200;

/**
 * Computes an aspect-ratio-preserving bounding box for a single expanded image preview card.
 * Keeps landscape, portrait, and unknown-size images balanced within `containerWidth`.
 */
export function singlePictureBox(
  natural: PixelSize | undefined,
  containerWidth: number,
): PixelSize {
  const maxW = Math.min(
    containerWidth > 0 ? containerWidth : SINGLE_MAX_WIDTH,
    SINGLE_MAX_WIDTH,
  );
  const minW = Math.min(maxW, SINGLE_MIN_WIDTH);

  if (!natural || natural.width <= 0 || natural.height <= 0) {
    const w = Math.min(maxW, SINGLE_DEFAULT_WIDTH);
    const h = Math.max(
      SINGLE_MIN_HEIGHT,
      Math.min(SINGLE_MAX_HEIGHT, Math.round(w * DEFAULT_ASPECT_RATIO)),
    );
    return { width: Math.round(w), height: h };
  }

  const aspect = natural.width / natural.height;
  let w = Math.min(maxW, Math.max(minW, natural.width));
  let h = w / aspect;

  if (h > SINGLE_MAX_HEIGHT) {
    h = SINGLE_MAX_HEIGHT;
    w = Math.max(minW, Math.min(maxW, h * aspect));
  }
  if (h < SINGLE_MIN_HEIGHT) {
    h = SINGLE_MIN_HEIGHT;
    w = Math.max(minW, Math.min(maxW, h * aspect));
  }

  return { width: Math.round(w), height: Math.round(h) };
}

/**
 * Chooses a symmetrical multi-column count (`1`, `2`, or `3`) for `count` images inside
 * `containerWidth`, yielding clean `1×2`, `1×3`, and `2×2` layouts on desktop widths.
 */
export function mediaGridColumns(
  count: number,
  containerWidth: number,
): number {
  if (count <= 1) return 1;
  if (containerWidth > 0 && containerWidth < GRID_NARROW_BREAKPOINT) return 1;
  if (count === 2 || count === 4) return 2;
  if (count === 3) {
    return containerWidth === 0 ||
      containerWidth >= GRID_THREE_COL_THREE_ITEMS_BREAKPOINT
      ? 3
      : 2;
  }
  return containerWidth === 0 ||
    containerWidth >= GRID_THREE_COL_MANY_BREAKPOINT
    ? 3
    : 2;
}

/** Splits `items` into equal-length rows of `columns` items for balanced grid rendering. */
export function mediaGridRows<T>(items: readonly T[], columns: number): T[][] {
  const step = Math.max(1, columns);
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    rows.push(items.slice(i, i + step));
  }
  return rows;
}

/** Preferred flex-basis width (4px grid) per column count in multi-column image grids. */
export function mediaGridPreferredCellWidth(columns: number): number {
  if (columns <= 1) return SINGLE_DEFAULT_WIDTH;
  if (columns === 2) return GRID_PREFERRED_CELL_2COL;
  return GRID_PREFERRED_CELL_3COL;
}

/** Computes a consistent image stage height across every cell in a multi-column grid. */
export function mediaGridImageHeight(
  columns: number,
  containerWidth: number,
  gap: number,
): number {
  const cols = Math.max(1, columns);
  const cellW =
    containerWidth > 0
      ? Math.floor((containerWidth - (cols - 1) * gap) / cols)
      : cols === 2
        ? FALLBACK_CELL_WIDTH_2COL
        : FALLBACK_CELL_WIDTH_3COL;
  return Math.max(
    GRID_MIN_IMAGE_HEIGHT,
    Math.min(GRID_MAX_IMAGE_HEIGHT, Math.round(cellW * DEFAULT_ASPECT_RATIO)),
  );
}
