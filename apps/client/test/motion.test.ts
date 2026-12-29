import { describe, expect, test } from "nsh/test";
import { easing, motion } from "../src/shared/motion";

const near = (a: number, b: number) => Math.abs(a - b) < 1e-5;

describe("easing", () => {
  test("a linear curve is time itself, and every curve starts at 0 and ends at 1", () => {
    const linear = easing([0, 0, 1, 1]);
    expect(linear(0)).toBe(0);
    expect(linear(1)).toBe(1);
    expect(near(linear(0.25), 0.25)).toBe(true);
    expect(near(linear(0.5), 0.5)).toBe(true);
    expect(near(linear(0.9), 0.9)).toBe(true);
    const close = easing(motion.close);
    expect(close(-1)).toBe(0);
    expect(close(2)).toBe(1);
    expect(close(0)).toBe(0);
    expect(close(1)).toBe(1);
  });

  test("the open and close curves are ease-outs: ahead of time early, never behind it, and steady", () => {
    for (const points of [motion.open, motion.close]) {
      const curve = easing(points);
      let previous = 0;
      for (const time of [0.1, 0.25, 0.5, 0.75, 0.9]) {
        const progress = curve(time);
        expect(progress).toBeGreaterThan(time);
        expect(progress).toBeGreaterThan(previous);
        expect(progress).toBeLessThan(1);
        previous = progress;
      }
    }
  });

  test("a curve is solved where its slope is flat at the start", () => {
    // cubic-bezier(0.00, 1.00, 0.50, 1.00): vertical at 0, where Newton alone cannot start.
    const steep = easing([0, 1, 0.5, 1]);
    // 1.5u² - 0.5u³ = 0.5 at u ≈ 0.6527, where 3u(1 - u) + u³ ≈ 0.9581.
    expect(Math.abs(steep(0.5) - 0.9581) < 1e-4).toBe(true);
    expect(steep(0.25)).toBeGreaterThan(0.5);
    expect(steep(0.25)).toBeLessThan(steep(0.5));
  });
});
