export interface Source<T> {
  get: () => T;
  subscribe: (listener: () => void) => () => void;
}

export interface SelectableStore<S> {
  getState: () => S;
  subscribe: (listener: () => void) => () => void;
}

export function select<S, T>(
  store: SelectableStore<S>,
  selector: (state: S) => T,
  equal: (a: T, b: T) => boolean = Object.is,
): Source<T> {
  let last: { value: T } | undefined;
  const get = () => {
    const value = selector(store.getState());
    if (last === undefined || !equal(last.value, value)) last = { value };
    return last.value;
  };
  return {
    get,
    subscribe: (listener) => {
      let told = get();
      return store.subscribe(() => {
        const value = get();
        if (equal(told, value)) return;
        told = value;
        listener();
      });
    },
  };
}

export function constant<T>(value: T): Source<T> {
  return { get: () => value, subscribe: () => () => {} };
}
