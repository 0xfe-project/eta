export function keptIndex(
  keys: readonly (string | undefined)[],
  wanted: string | undefined,
  previous: number,
): number {
  const found = wanted === undefined ? -1 : keys.indexOf(wanted);
  if (found >= 0) return found;
  return Math.max(0, Math.min(keys.length - 1, previous));
}
