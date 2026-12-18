import type { MotionSpec } from "nsh";
import { cleanup, createMotion, effect } from "nsh";
import { motion } from "./motion";
import {
  attachToastView,
  claimToastEntrance,
  finishToastExit,
  toastLeaving,
} from "./toast-store";

const enter: MotionSpec = {
  keyframes: { opacity: [0, 1], translateY: [-motion.shift, 0] },
  duration: motion.toastIn,
  easing: motion.open,
};

export function toastMotion(id: number) {
  const moving = claimToastEntrance(id)
    ? createMotion({ enter })
    : createMotion();
  const detach = attachToastView(id);
  let exiting = false;
  let disposed = false;
  cleanup(() => {
    disposed = true;
    detach();
    moving.stop();
  });

  const exit = async () => {
    const [opacity, translateY] = await Promise.all([
      moving.opacity.getValue(),
      moving.translateY.getValue(),
    ]);
    if (disposed) return;
    await moving.play({
      keyframes: {
        opacity: [opacity, 0],
        translateY: [translateY, -motion.shift],
      },
      duration: motion.toastOut,
      easing: motion.close,
    });
    if (disposed) return;
    finishToastExit(id);
  };

  effect(() => {
    if (!toastLeaving(id) || exiting) return;
    exiting = true;
    void exit();
  });

  return moving.style;
}
