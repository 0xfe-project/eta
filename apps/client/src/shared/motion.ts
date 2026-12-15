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
  fold: 200,
  micro: {
    hover: 180,
    control: 200,
    seg: 220,
    toggle: 220,
    collapse: 200,
  },
  shift: space[16],
  open: [0.32, 0.72, 0, 1] as Easing,
  close: [0.32, 0, 0.67, 0] as Easing,
  easeOut: [0.22, 1, 0.36, 1] as Easing,
  springThumb: [0.34, 1.4, 0.64, 1] as Easing,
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

export function fadeOut(from: MotionFrom, duration: number): MotionSpec {
  const [channel, end] = away(from);
  return {
    keyframes: { opacity: [1, 0], [channel]: [0, end] },
    duration,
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
  return `cubic-bezier(${(points as readonly number[]).join(", ")})` as const;
}

export type NextTransitionKind =
  | "hover"
  | "control"
  | "seg"
  | "toggle"
  | "toggleTrack"
  | "chevron";

/** Smooth 180–220ms ease-out/spring transitions for Next UI controls, honoring `reduceMotion()`. */
export function nextTransition(
  kind: NextTransitionKind,
  reduced = reduceMotion(),
): Partial<ViewStyle> {
  if (reduced) return {};
  switch (kind) {
    case "hover":
      return {
        transitionProperty:
          "background-color, border-color, box-shadow, opacity",
        transitionDuration: motion.micro.hover,
        transitionTimingFunction: curve(motion.easeOut),
      };
    case "control":
      return {
        transitionProperty:
          "background-color, border-color, box-shadow, opacity, transform",
        transitionDuration: motion.micro.control,
        transitionTimingFunction: curve(motion.easeOut),
      };
    case "seg":
      return {
        transitionProperty: "opacity, transform",
        transitionDuration: motion.micro.seg,
        transitionTimingFunction: curve(motion.easeOut),
      };
    case "toggle":
      return {
        transitionProperty: "transform, background-color",
        transitionDuration: motion.micro.toggle,
        transitionTimingFunction: curve(motion.springThumb),
      };
    case "toggleTrack":
      return {
        transitionProperty: "background-color, border-color",
        transitionDuration: motion.micro.collapse,
        transitionTimingFunction: curve(motion.easeOut),
      };
    case "chevron":
      return {
        transitionProperty: "transform",
        transitionDuration: motion.micro.hover,
        transitionTimingFunction: curve(motion.easeOut),
      };
  }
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
      await moving.play({
        keyframes: {
          opacity: [from, 0],
          translateX: [motion.shift * (1 - from), motion.shift],
        },
        duration: motion.pageOut * from,
        easing: motion.close,
      });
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
