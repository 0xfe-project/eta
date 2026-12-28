/**
 * The archived groups the Scrollable Tiling strip shows: one picked while archived (from the quick
 * switcher, a notification or a link), for as long as it stays archived. A group archived while its
 * column is open was not picked archived, so it is not one of them and its column closes.
 */
export function archivedTiles(params: {
  /** The archived groups the strip shows now. */
  allowed: readonly string[];
  /** Every archived group. */
  archived: readonly string[];
  /** The group just selected, if the selection changed. */
  picked?: string;
}): string[] {
  const archived = new Set(params.archived);
  const wanted = params.picked
    ? [...params.allowed, params.picked]
    : params.allowed;
  return [...new Set(wanted)].filter((id) => archived.has(id));
}
