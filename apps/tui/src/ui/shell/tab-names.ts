export interface TabName {
  shown: string;
  qualifiers: readonly string[];
}

function qualifierCounts(group: readonly TabName[]): number[] {
  const counts = group.map(() => 0);
  for (;;) {
    const labels = group.map((name, i) =>
      JSON.stringify(name.qualifiers.slice(0, counts[i])),
    );
    let added = false;
    group.forEach((name, i) => {
      const alike = labels.filter((label) => label === labels[i]).length > 1;
      const count = counts[i] ?? 0;
      if (alike && count < name.qualifiers.length) {
        counts[i] = count + 1;
        added = true;
      }
    });
    if (!added) return counts;
  }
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
