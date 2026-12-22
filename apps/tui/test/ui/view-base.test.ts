import { describe, expect, it } from "vitest";
import { createStore } from "zustand/vanilla";
import { constant, select } from "../../src/extensions/source";
import { ViewBase } from "../../src/extensions/view";
import { viewScreen } from "../ui-support/view";

describe("sources", () => {
  it("tells its listeners only when the selected value changes", () => {
    const store = createStore(() => ({ a: 1, b: 1 }));
    const source = select(store, (s) => s.a);
    let told = 0;
    const release = source.subscribe(() => {
      told += 1;
    });
    store.setState({ b: 2 });
    expect(told).toBe(0);
    store.setState({ a: 2 });
    expect(told).toBe(1);
    expect(source.get()).toBe(2);
    release();
    store.setState({ a: 3 });
    expect(told).toBe(1);
  });

  it("keeps the same value while the given equality holds", () => {
    const store = createStore(() => ({ list: [1, 2], n: 0 }));
    const source = select(
      store,
      (s) => s.list.map((x) => x * 2),
      (a, b) => a.join() === b.join(),
    );
    let told = 0;
    source.subscribe(() => {
      told += 1;
    });
    const first = source.get();
    store.setState({ n: 1 });
    expect(source.get()).toBe(first);
    expect(told).toBe(0);
    store.setState({ list: [3] });
    expect(source.get()).toEqual([6]);
    expect(told).toBe(1);
  });

  it("is a source of one value that never changes", () => {
    const source = constant("x");
    source.subscribe(() => {
      throw new Error("never");
    });
    expect(source.get()).toBe("x");
  });
});

describe("a view built on ViewBase", () => {
  class Plain extends ViewBase {}

  it("releases what it owns once, newest first, also when one release throws", () => {
    const screen = viewScreen();
    const view = new Plain(screen.look.tui);
    const released: string[] = [];
    view.own(() => released.push("a"));
    view.own(() => {
      released.push("b");
      throw new Error("b failed");
    });
    view.own(() => released.push("c"));
    expect(() => view.dispose()).toThrow("b failed");
    view.dispose();
    expect(released).toEqual(["c", "b", "a"]);
  });

  it("releases at once what is owned after it was disposed", () => {
    const view = new Plain(viewScreen().look.tui);
    view.dispose();
    const released: string[] = [];
    view.own(() => released.push("late"));
    expect(released).toEqual(["late"]);
  });

  it("watches a source until disposed, starting from its value", () => {
    const store = createStore(() => ({ a: 1 }));
    const view = new Plain(viewScreen().look.tui);
    const seen: number[] = [];
    view.watch(
      select(store, (s) => s.a),
      (value) => seen.push(value),
    );
    store.setState({ a: 2 });
    view.dispose();
    store.setState({ a: 3 });
    expect(seen).toEqual([1, 2]);
  });
});
