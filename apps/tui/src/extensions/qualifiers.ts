export interface Qualified {
  qualifiers: readonly string[];
}

export function qualifierCounts(group: readonly Qualified[]): number[] {
  const counts = group.map(() => 0);
  for (;;) {
    const labels = group.map((name, i) =>
      JSON.stringify(name.qualifiers.slice(0, counts[i])),
    );
    let added = false;
    group.forEach((name, i) => {
      const alike = labels.filter((label) => label === labels[i]).length > 1;
      if (alike && counts[i]! < name.qualifiers.length) {
        counts[i] += 1;
        added = true;
      }
    });
    if (!added) return counts;
  }
}
