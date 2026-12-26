import { expect, test } from "nsh/test";
import { animateFollow } from "../src/shared/scroll-follow";

test("reduced motion turns the animation off", () => {
  expect(animateFollow(false)).toBe(true);
  expect(animateFollow(true)).toBe(false);
});
