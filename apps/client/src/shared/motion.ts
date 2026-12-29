import type { Easing, KeyframeValue, MotionSpec, ViewStyle } from "nsh";
import { cleanup, createMotion, reduceMotion, signal } from "nsh";
import { space } from "./tokens";

/** The curves: what comes in, and what goes out (an ease-out both, the exit the quicker). */
const openCurve: [number, number, number, number] = [0.32, 0.72, 0, 1];
const closeCurve: [number, number, number, number] = [0.23, 1, 0.32, 1];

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
  switchSlide: 150,
  toastIn: 240,
  toastOut: 160,
  shift: space[16],
  open: openCurve,
  close: closeCurve,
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

export function originToward(
  placement: "top" | "bottom" | "left" | "right",
  align: "start" | "center" | "end",
): ViewStyle["transformOrigin"] {
  if (placement === "left" || placement === "right") {
    const vertical =
      align === "end" ? "bottom" : align === "center" ? "center" : "top";
    const horizontal = placement === "left" ? "right" : "left";
    return `${vertical} ${horizontal}`;
  }
  const vertical = placement === "top" ? "bottom" : "top";
  const horizontal =
    align === "end" ? "right" : align === "center" ? "center" : "left";
  return `${vertical} ${horizontal}`;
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
  return {
    style: {
      transformOrigin: originToward(placement, align),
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

export function switchTransition(property: string): ViewStyle {
  if (reduceMotion()) return {};
  return {
    transitionProperty: property,
    transitionDuration: motion.switchSlide,
    transitionTimingFunction: curve(motion.open),
  };
}

function curve(points: Easing) {
  return `cubic-bezier(${(points as number[]).join(", ")})` as const;
}

/**
 * A Bézier curve of `motion`, as a function of time (0..1) giving progress (0..1), solved the way
 * browsers solve `cubic-bezier()`: for what a transition cannot glide (a width the engine lays
 * out), the caller moves it frame by frame along the curve instead.
 */
export function easing(points: readonly [number, number, number, number]) {
  const [x1, y1, x2, y2] = points;
  const coordinate = (u: number, a: number, b: number) =>
    3 * a * u * (1 - u) ** 2 + 3 * b * u ** 2 * (1 - u) + u ** 3;
  return (time: number) => {
    if (time <= 0) return 0;
    if (time >= 1) return 1;
    // Newton from a first guess; a halving search where that does not settle.
    let u = time;
    for (let i = 0; i < 8; i++) {
      const offset = coordinate(u, x1, x2) - time;
      if (Math.abs(offset) < 1e-5) return coordinate(u, y1, y2);
      const slope =
        3 * x1 * (1 - u) * (1 - 3 * u) + 3 * x2 * u * (2 - 3 * u) + 3 * u * u;
      if (Math.abs(slope) < 1e-6) break;
      u -= offset / slope;
    }
    let low = 0;
    let high = 1;
    u = time;
    for (let i = 0; i < 24; i++) {
      const at = coordinate(u, x1, x2);
      if (Math.abs(at - time) < 1e-5) break;
      if (at < time) low = u;
      else high = u;
      u = (low + high) / 2;
    }
    return coordinate(u, y1, y2);
  };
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
      if (!reduceMotion()) {
        for (const [channel, frames] of Object.entries(spec.keyframes)) {
          const first = (frames as KeyframeValue[])[0];
          if (typeof first === "number")
            moving[channel as "opacity"].set(first);
        }
        playing.set(true);
        if (afterMount) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          if (run !== runs) return { finished: false };
        }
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

const DIALOG_SCRUB_SCALE_DELTA = 0.06;
const DIALOG_SCRUB_SHIFT_X = 12;
const DIALOG_SCRUB_SHIFT_Y = 8;
const DIALOG_SCRUB_OPACITY_DELTA = 0.12;
const DIALOG_SCRUB_SCRIM_DELTA = 0.35;
const DIALOG_EXIT_SCRUB_SCALE = 0.92;
const DIALOG_EXIT_SCRUB_X_FACTOR = 1.25;
const DIALOG_MIN_EXIT_MS = 60;

export function dialogPresence(
  from: MotionFrom,
  pace: DialogPace,
  animated: boolean,
) {
  const willAnimate = animated && !reduceMotion();
  const [awayChannel, awayStart] = away(from);
  const scrim = createMotion(
    willAnimate ? { initial: { opacity: 0 } } : undefined,
  );
  const panel = createMotion(
    willAnimate
      ? { initial: { opacity: 0, [awayChannel]: awayStart } }
      : undefined,
  );
  const scrimPlaying = signal(false);
  const panelPlaying = signal(false);
  let runs = 0;
  let disposed = false;
  let scrubSnap: {
    opacity: number;
    scrim: number;
    tx: number;
    ty: number;
    scale: number;
  } | null = null;

  cleanup(() => {
    disposed = true;
    ++runs;
    scrubSnap = null;
    void scrim.stop();
    void panel.stop();
  });

  if (willAnimate) {
    const enterRun = ++runs;
    scrimPlaying.set(true);
    panelPlaying.set(true);
    void Promise.all([
      scrim.play(fade(1, motion.dialogIn[pace])).then((result) => {
        if (result.finished && !disposed && enterRun === runs)
          scrimPlaying.set(false);
      }),
      panel.play(fadeIn(from, motion.dialogIn[pace])).then((result) => {
        if (result.finished && !disposed && enterRun === runs)
          panelPlaying.set(false);
      }),
    ]);
  }

  return {
    scrim: (): ViewStyle => (scrimPlaying() ? scrim.style : {}),
    panel: (): ViewStyle => (panelPlaying() ? panel.style : {}),
    scrub(progress: number, edge?: "left" | "right") {
      if (disposed || !animated || reduceMotion()) return;
      ++runs;
      void scrim.stop();
      void panel.stop();
      const p = Number.isFinite(progress)
        ? Math.max(0, Math.min(1, progress))
        : 0;
      const scale = 1 - DIALOG_SCRUB_SCALE_DELTA * p;
      const tx = Math.round(
        (edge === "right" ? -1 : 1) * DIALOG_SCRUB_SHIFT_X * p,
      );
      const ty = Math.round(DIALOG_SCRUB_SHIFT_Y * p);
      const panelOpacity = 1 - DIALOG_SCRUB_OPACITY_DELTA * p;
      const scrimOpacity = 1 - DIALOG_SCRUB_SCRIM_DELTA * p;
      scrubSnap = { opacity: panelOpacity, scrim: scrimOpacity, tx, ty, scale };
      scrim.opacity.set(scrimOpacity);
      panel.opacity.set(panelOpacity);
      panel.translateX.set(tx);
      panel.translateY.set(ty);
      panel.scale.set(scale);
      scrimPlaying.set(true);
      panelPlaying.set(true);
    },
    async cancelScrub() {
      const snap = scrubSnap;
      if (!snap) return;
      scrubSnap = null;
      const run = ++runs;
      if (disposed || !animated || reduceMotion()) {
        scrimPlaying.set(false);
        panelPlaying.set(false);
        return;
      }
      scrimPlaying.set(true);
      panelPlaying.set(true);
      await Promise.all([
        scrim.play({
          keyframes: { opacity: [snap.scrim, 1] },
          duration: motion.dialogOut[pace],
          easing: motion.open,
        }),
        panel.play({
          keyframes: {
            opacity: [snap.opacity, 1],
            translateX: [snap.tx, 0],
            translateY: [snap.ty, 0],
            scale: [snap.scale, 1],
          },
          duration: motion.dialogOut[pace],
          easing: motion.open,
        }),
      ]);
      if (!disposed && run === runs) {
        scrimPlaying.set(false);
        panelPlaying.set(false);
      }
    },
    async leave() {
      if (disposed || !animated || reduceMotion()) return;
      const snap = scrubSnap;
      scrubSnap = null;
      const run = ++runs;
      if (snap) {
        const duration = Math.max(
          DIALOG_MIN_EXIT_MS,
          Math.round(motion.dialogOut[pace] * snap.opacity),
        );
        scrimPlaying.set(true);
        panelPlaying.set(true);
        await Promise.all([
          scrim.play({
            keyframes: { opacity: [snap.scrim, 0] },
            duration,
            easing: motion.close,
          }),
          panel.play({
            keyframes: {
              opacity: [snap.opacity, 0],
              translateX: [
                snap.tx,
                Math.round(snap.tx * DIALOG_EXIT_SCRUB_X_FACTOR),
              ],
              translateY: [snap.ty, motion.shift],
              scale: [snap.scale, DIALOG_EXIT_SCRUB_SCALE],
            },
            duration,
            easing: motion.close,
          }),
        ]);
        if (!disposed && run === runs) {
          scrimPlaying.set(false);
          panelPlaying.set(false);
        }
        return;
      }
      const shown = panelPlaying() ? await panel.opacity.getValue() : 1;
      if (disposed || run !== runs) return;
      scrimPlaying.set(true);
      panelPlaying.set(true);
      await Promise.all([
        scrim.play(scrimOut(motion.dialogOut[pace], shown)),
        panel.play(fadeOut(from, motion.dialogOut[pace], shown)),
      ]);
      if (!disposed && run === runs) {
        scrimPlaying.set(false);
        panelPlaying.set(false);
      }
    },
  };
}
