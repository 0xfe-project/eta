/** A column's (or the strip's visible) horizontal span, in the strip's content coordinates. */
export interface TileSpan {
  x: number;
  width: number;
}

/**
 * Whether a Scrollable Tiling column is on screen enough to count as read: at least two thirds of
 * it (or of the strip, for a column wider than the strip) inside the strip's visible span.
 */
export function tileOnScreen(
  tile: TileSpan | undefined,
  view: TileSpan,
): boolean {
  if (!tile || tile.width <= 0 || view.width <= 0) return false;
  const shown =
    Math.min(tile.x + tile.width, view.x + view.width) -
    Math.max(tile.x, view.x);
  return shown >= (Math.min(tile.width, view.width) * 2) / 3;
}
