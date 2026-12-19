import type { Easing, KeyframeValue, MotionSpec, ViewStyle } from "nsh";
import {
  cleanup,
  createMotion,
  LayoutAnimation,
  reduceMotion,
  signal,
} from "nsh";
import { space } from "./tokens";

export const motion = {
  reveal: 300,
  minShown: 500,
  spin: 800,
  spinAction: {
    rampMs: 120,
    rampDeg: 36,
    sustainFirstMs: 480,
    sustainNextMs: 540,
    finishLinearMs: 60,
    minTurnMs: 640,
  },
  dialogIn: { phone: 260, window: 180 },
  dialogOut: { phone: 180, window: 140 },
  pageIn: 220,
  pageOut: 180,
  menuIn: 150,
  menuOut: 110,
  menuScale: 0.96,
  toastIn: 240,
  toastOut: 160,
  fold: 260,
  shift: space[16],
  open: [0.32, 0.72, 0, 1] as Easing,
  close: [0.23, 1, 0.32, 1] as Easing,
  avatarFlick: 60,
  avatarSettle: 160,
  avatarFade: 120,
  faceRamp: 400,
  counter: { period: 700, presence: 600, stagger: 40, fade: 0.3, appear: 120 },
  ring: { settle: 600, sweep: 1600, fade: 160 },
} as const;

export type MotionFrom = "below" | "end" | "start";

function away(from: MotionFrom) {
  const channel = from === "below" ? "translateY" : "translateX";
  return [channel, from === "start" ? -motion.shift : motion.shift] as const;
}

export function fadeIn(
  from: MotionFrom,
  duration: number,
  shown = 0,
): MotionSpec {
  const [channel, start] = away(from);
  return {
    keyframes: {
      opacity: [shown, 1],
      [channel]: [start * (1 - shown), 0],
    },
    duration: duration * (1 - shown),
    easing: motion.open,
  };
}

export function fadeOut(
  from: MotionFrom,
  duration: number,
  shown = 1,
): MotionSpec {
  const [channel, end] = away(from);
  return {
    keyframes: { opacity: [shown, 0], [channel]: [end * (1 - shown), end] },
    duration: duration * shown,
    easing: motion.close,
  };
}

function scrimOut(duration: number, shown: number): MotionSpec {
  return {
    keyframes: { opacity: [shown, 0] },
    duration: duration * shown,
    easing: motion.close,
  };
}

export function menuMotion(
  align: "start" | "center" | "end",
  reduced: boolean,
  placement: "top" | "bottom" | "left" | "right" = "bottom",
) {
  if (reduced) return { style: {}, starting: undefined, ending: undefined };
  const away: ViewStyle = {
    opacity: 0,
    transform: [{ scale: motion.menuScale }],
  };
  let transformOrigin: ViewStyle["transformOrigin"];
  if (placement === "left" || placement === "right") {
    const vertical =
      align === "end" ? "bottom" : align === "center" ? "center" : "top";
    const horizontal = placement === "left" ? "right" : "left";
    transformOrigin = `${vertical} ${horizontal}`;
  } else {
    const vertical = placement === "top" ? "bottom" : "top";
    const horizontal =
      align === "end" ? "right" : align === "center" ? "center" : "left";
    transformOrigin = `${vertical} ${horizontal}`;
  }
  return {
    style: {
      transformOrigin,
      transitionProperty: "opacity, transform",
      transitionDuration: motion.menuIn,
      transitionTimingFunction: curve(motion.close),
    } satisfies ViewStyle,
    starting: away,
    ending: {
      ...away,
      transitionDuration: motion.menuOut,
      transitionTimingFunction: curve(motion.close),
    } satisfies ViewStyle,
  };
}

export function menuEnter(
  origin: ViewStyle["transformOrigin"] = "top left",
): () => ViewStyle {
  if (reduceMotion()) return () => ({});
  const enter = passing();
  void enter.play({
    keyframes: { opacity: [0, 1], scale: [motion.menuScale, 1] },
    duration: motion.menuIn,
    easing: motion.close,
  });
  return () => ({ transformOrigin: origin, ...enter.style() });
}

function curve(points: Easing) {
  return `cubic-bezier(${(points as number[]).join(", ")})` as const;
}

export function foldNext() {
  if (reduceMotion()) return;
  LayoutAnimation.configureNext({
    duration: motion.fold,
    update: { type: "easeInEaseOut" },
    create: {
      type: "easeInEaseOut",
      property: "opacity",
      duration: motion.fold / 2,
      delay: motion.fold / 2,
    },
    delete: {
      type: "easeInEaseOut",
      property: "opacity",
      duration: motion.fold * 0.3,
    },
  });
}

function fade(to: 0 | 1, duration: number): MotionSpec {
  return {
    keyframes: { opacity: to ? [0, 1] : [1, 0] },
    duration,
    easing: to ? motion.open : motion.close,
  };
}

export function passing() {
  const moving = createMotion();
  const playing = signal(false);
  let runs = 0;
  return {
    style: (): ViewStyle => (playing() ? moving.style : {}),
    async play(spec: MotionSpec, afterMount = false) {
      const run = ++runs;
      if (afterMount && !reduceMotion()) {
        for (const [channel, frames] of Object.entries(spec.keyframes)) {
          const first = (frames as KeyframeValue[])[0];
          if (typeof first === "number")
            moving[channel as "opacity"].set(first);
        }
        playing.set(true);
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (run !== runs) return { finished: false };
      }
      playing.set(true);
      const result = await moving.play(spec);
      if (run === runs) playing.set(false);
      return result;
    },
    async shown() {
      return playing() ? moving.opacity.getValue() : 1;
    },
  };
}

export function pushed() {
  const moving = passing();
  const under = signal(false);
  const leaving = signal(false);
  let runs = 0;
  cleanup(() => {
    ++runs;
    under.set(false);
    leaving.set(false);
  });
  return {
    style: moving.style,
    under: () => under(),
    leaving: () => leaving(),
    async enter() {
      const run = ++runs;
      if (reduceMotion()) {
        under.set(false);
        leaving.set(false);
        return;
      }
      const wasLeaving = leaving();
      leaving.set(false);
      under.set(true);
      if (wasLeaving) {
        const from = await moving.shown();
        if (run !== runs) return;
        await moving.play(fadeIn("end", motion.pageIn, from), false);
      } else {
        await moving.play(fadeIn("end", motion.pageIn), true);
      }
      if (run === runs) under.set(false);
    },
    async leave() {
      const run = ++runs;
      if (reduceMotion()) {
        under.set(false);
        leaving.set(false);
        return;
      }
      under.set(false);
      leaving.set(true);
      const from = await moving.shown();
      if (run !== runs) return;
      await moving.play(fadeOut("end", motion.pageOut, from));
      if (run === runs) leaving.set(false);
    },
    swap(from: MotionFrom) {
      ++runs;
      under.set(false);
      leaving.set(false);
      if (reduceMotion()) return;
      void moving.play(fadeIn(from, motion.pageIn), true);
    },
    settle() {
      ++runs;
      under.set(false);
      leaving.set(false);
    },
  };
}

type DialogPace = "phone" | "window";

export function dialogPresence(
  from: MotionFrom,
  pace: DialogPace,
  animated: boolean,
) {
  const scrim = passing();
  const panel = passing();
  if (animated) {
    void scrim.play(fade(1, motion.dialogIn[pace]));
    void panel.play(fadeIn(from, motion.dialogIn[pace]));
  }
  return {
    scrim: scrim.style,
    panel: panel.style,
    async leave() {
      if (!animated || reduceMotion()) return;
      const shown = await panel.shown();
      await Promise.all([
        scrim.play(scrimOut(motion.dialogOut[pace], shown)),
        panel.play(fadeOut(from, motion.dialogOut[pace], shown)),
      ]);
    },
  };
}
