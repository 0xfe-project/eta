import type { Easing, KeyframeValue, MotionSpec, ViewStyle } from "nsh";
import { createMotion, LayoutAnimation, reduceMotion, signal } from "nsh";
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
  dialogIn: { phone: 360, window: 240 },
  dialogOut: { phone: 260, window: 180 },
  pageIn: 320,
  pageOut: 260,
  menuIn: 240,
  menuOut: 160,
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

export function fadeIn(from: MotionFrom, duration: number): MotionSpec {
  const [channel, start] = away(from);
  return {
    keyframes: { opacity: [0, 1], [channel]: [start, 0] },
    duration,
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
  align: "start" | "end",
  reduced: boolean,
  placement: "top" | "bottom" | "left" | "right" = "bottom",
) {
  if (reduced) return { style: {}, starting: undefined, ending: undefined };
  const away: ViewStyle = {
    opacity: 0,
    transform: [{ scale: motion.menuScale }],
  };
  const vertical = placement === "top" ? "bottom" : "top";
  const horizontal = align === "end" ? "right" : "left";
  return {
    style: {
      transformOrigin: `${vertical} ${horizontal}`,
      transitionProperty: "opacity, transform",
      transitionDuration: motion.menuIn,
      transitionTimingFunction: curve(motion.open),
    } satisfies ViewStyle,
    starting: away,
    ending: {
      ...away,
      transitionDuration: motion.menuOut,
      transitionTimingFunction: curve(motion.close),
    } satisfies ViewStyle,
  };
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

export function fade(to: 0 | 1, duration: number): MotionSpec {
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
  return {
    style: moving.style,
    under: () => under(),
    leaving: () => leaving(),
    async enter() {
      const run = ++runs;
      leaving.set(false);
      under.set(true);
      await moving.play(fadeIn("end", motion.pageIn), true);
      if (run === runs) under.set(false);
    },
    async leave() {
      const run = ++runs;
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
      const shown = await panel.shown();
      await Promise.all([
        scrim.play(scrimOut(motion.dialogOut[pace], shown)),
        panel.play(fadeOut(from, motion.dialogOut[pace], shown)),
      ]);
    },
  };
}
