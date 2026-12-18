import { expect, test } from "nsh/test";
import { fadeOut, menuMotion, motion } from "../src/components/motion";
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
  expect(menuMotion("end", false).style.transformOrigin).toBe("top right");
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
    duration: 72,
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
