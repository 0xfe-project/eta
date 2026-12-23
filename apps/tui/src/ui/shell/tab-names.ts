import { qualifierCounts } from "../../extensions/qualifiers";

export interface TabName {
  shown: string;
  qualifiers: readonly string[];
}

export function qualifiersToShow(
  names: ReadonlyMap<string, TabName>,
): Map<string, readonly string[]> {
  const byShown = new Map<string, [key: string, name: TabName][]>();
  for (const [key, name] of names)
    byShown.set(name.shown, [...(byShown.get(name.shown) ?? []), [key, name]]);
  const shown = new Map<string, readonly string[]>();
  for (const group of byShown.values()) {
    if (group.length < 2) continue;
    const counts = qualifierCounts(group.map(([, name]) => name));
    group.forEach(([key, name], i) =>
      shown.set(key, name.qualifiers.slice(0, counts[i])),
    );
  }
  return shown;
}
