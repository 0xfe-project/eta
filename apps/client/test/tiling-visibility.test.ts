import { describe, expect, test } from "nsh/test";
import { tileOnScreen } from "../src/shared/tiling-visibility";

describe("tileOnScreen", () => {
  const view = { x: 1000, width: 1200 };

  test("a column inside the visible span is on screen", () => {
    expect(tileOnScreen({ x: 1100, width: 560 }, view)).toBe(true);
  });

  test("a column off to either side is not", () => {
    expect(tileOnScreen({ x: 300, width: 560 }, view)).toBe(false);
    expect(tileOnScreen({ x: 2300, width: 560 }, view)).toBe(false);
  });

  test("two thirds of a column showing is enough, half of it is not", () => {
    expect(tileOnScreen({ x: 2200 - 374, width: 560 }, view)).toBe(true);
    expect(tileOnScreen({ x: 2200 - 280, width: 560 }, view)).toBe(false);
    expect(tileOnScreen({ x: 1000 - 186, width: 560 }, view)).toBe(true);
    expect(tileOnScreen({ x: 1000 - 280, width: 560 }, view)).toBe(false);
  });

  test("a column wider than the strip counts when it fills most of the strip", () => {
    expect(tileOnScreen({ x: 900, width: 1600 }, view)).toBe(true);
    expect(tileOnScreen({ x: 1800, width: 1600 }, view)).toBe(false);
    // Filling the whole strip counts even though far less than two thirds of the column shows.
    expect(
      tileOnScreen({ x: 1000, width: 2000 }, { x: 1000, width: 900 }),
    ).toBe(true);
  });

  test("nothing laid out yet is not on screen", () => {
    expect(tileOnScreen(undefined, view)).toBe(false);
    expect(tileOnScreen({ x: 1100, width: 560 }, { x: 0, width: 0 })).toBe(
      false,
    );
  });
});
