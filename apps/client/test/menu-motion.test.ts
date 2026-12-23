import { expect, test } from "nsh/test";
import {
  fadeOut,
  menuMotion,
  motion,
  originToward,
} from "../src/components/motion";
import { modelPopupLimit } from "../src/ui/select";

test("an upward menu grows from its bottom edge and does not translate", () => {
  const rise = menuMotion("end", false, "top");
  expect(rise.style.transformOrigin).toBe("bottom right");
  expect(rise.starting?.transform).toEqual([{ scale: motion.menuScale }]);
  expect(rise.ending?.transform).toEqual([{ scale: motion.menuScale }]);
});

test("a downward menu still grows from its top edge", () => {
  expect(menuMotion("start", false, "bottom").style.transformOrigin).toBe(
    "top left",
  );
  expect(menuMotion("center", false, "bottom").style.transformOrigin).toBe(
    "top center",
  );
  expect(menuMotion("end", false).style.transformOrigin).toBe("top right");
});

test("side-placed menus grow from the edge touching their trigger", () => {
  expect(menuMotion("start", false, "left").style.transformOrigin).toBe(
    "top right",
  );
  expect(menuMotion("center", false, "left").style.transformOrigin).toBe(
    "center right",
  );
  expect(menuMotion("end", false, "right").style.transformOrigin).toBe(
    "bottom left",
  );
});

test("a centred tooltip grows from the edge that faces its trigger", () => {
  expect(originToward("bottom", "center")).toBe("top center");
  expect(originToward("top", "center")).toBe("bottom center");
  expect(originToward("left", "center")).toBe("center right");
  expect(originToward("right", "center")).toBe("center left");
});

test("reduced motion leaves a menu where it is", () => {
  expect(menuMotion("end", true, "top")).toEqual({
    style: {},
    starting: undefined,
    ending: undefined,
  });
});

test("a dialog closed before it fully opened exits from the opacity it shows", () => {
  expect(fadeOut("below", motion.dialogOut.window, 0.4)).toEqual({
    keyframes: { opacity: [0.4, 0], translateY: [9.6, 16] },
    duration: motion.dialogOut.window * 0.4,
    easing: motion.close,
  });
});

test("the model popup cap is the room beside the trigger, and never more than 312", () => {
  expect(modelPopupLimit(undefined, 640, 0, 0)).toBe(312);
  // Above is the larger side and under 312, so a fixed 312 would leave the clamp.
  expect(modelPopupLimit({ y: 300, height: 32 }, 480, 0, 0)).toBe(290);
  expect(modelPopupLimit({ y: 120, height: 32 }, 900, 0, 0)).toBe(312);
  expect(modelPopupLimit({ y: 40, height: 32 }, 200, 20, 0)).toBe(118);
  expect(modelPopupLimit({ y: 0, height: 80 }, 40, 0, 0)).toBe(312);
});

type Curve = [number, number, number, number];

function progressAt(curve: Curve, time: number) {
  const [x1, y1, x2, y2] = curve;
  const along = (a: number, b: number, s: number) =>
    3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 60; step++) {
    const mid = (low + high) / 2;
    if (along(x1, x2, mid) < time) low = mid;
    else high = mid;
  }
  return along(y1, y2, (low + high) / 2);
}

test("a closing motion covers more than half its distance in the first half of its time", () => {
  expect(progressAt(motion.close as Curve, 0.5)).toBeGreaterThan(0.5);
});
