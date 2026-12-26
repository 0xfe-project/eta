export function createMemory<K extends object, V>(): (
  key: K,
  inputs: readonly unknown[],
  make: () => V,
) => V {
  const kept = new WeakMap<K, { inputs: readonly unknown[]; value: V }>();
  return (key, inputs, make) => {
    const was = kept.get(key);
    if (
      was !== undefined &&
      was.inputs.length === inputs.length &&
      inputs.every((input, at) => input === was.inputs[at])
    )
      return was.value;
    const value = make();
    kept.set(key, { inputs, value });
    return value;
  };
}
