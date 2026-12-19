import type { ViewStyle } from "nsh";
import { cleanup, createMotion, reduceMotion, signal, windowSize } from "nsh";
import { motion } from "./motion";

export const DEFAULT_PUSH_PARALLAX_RATIO = 0.18;
export const DEFAULT_PUSH_SCRIM_OPACITY = 1;
export const MIN_PUSH_TRAVEL_PX = 120;
const MIN_INTERRUPT_MS = 60;

type MaybeAccessor<T> = T | (() => T);

function resolve<T>(value: MaybeAccessor<T> | undefined, fallback: T): T {
  if (value === undefined) return fallback;
  return typeof value === "function" ? (value as () => T)() : value;
}

export interface PushTransitionOptions {
  /** Horizontal slide distance in px (defaults to viewport width). */
  travel?: MaybeAccessor<number>;
  /** Fraction of `travel` the underlying layer shifts left while covered (0 disables parallax). */
  parallaxRatio?: MaybeAccessor<number>;
  /** Peak opacity of the subtle darkening scrim over the underlying layer (0 disables scrim). */
  scrimOpacity?: MaybeAccessor<number>;
  /** Also animate opacity on the pushed layer (off for opaque full-screen pushes, on for subtle desktop panes). */
  fade?: MaybeAccessor<boolean>;
  /** Push duration in ms (defaults to `motion.pageIn` = 220ms). */
  enterDuration?: MaybeAccessor<number>;
  /** Pop duration in ms (defaults to `motion.pageOut` = 180ms). */
  exitDuration?: MaybeAccessor<number>;
}

export interface PushTransition {
  entering: () => boolean;
  leaving: () => boolean;
  animating: () => boolean;
  topStyle: () => ViewStyle;
  underStyle: () => ViewStyle;
  scrimStyle: () => ViewStyle;
  enter: () => Promise<void>;
  leave: () => Promise<void>;
  settle: () => void;
}

/**
 * Interruptible, compositor-only (`translateX` + `opacity`) push/pop transition
 * controller following Emil Kowalski's motion rules:
 * - Enter: 220ms ease-out (`[0.32, 0.72, 0, 1]`)
 * - Exit: 180ms fast-start ease-out (`[0.23, 1, 0.32, 1]`)
 * - Subtle underlying parallax + scrim for spatial continuity
 * - Mid-flight interruption reads current compositor values and scales remaining duration
 * - Respects `reduceMotion()` by settling immediately with zero linger
 */
export function createPushTransition(
  options: PushTransitionOptions = {},
): PushTransition {
  const top = createMotion();
  const under = createMotion();
  const scrim = createMotion();
  const entering = signal(false);
  const leaving = signal(false);

  const getTravel = () =>
    resolve(
      options.travel,
      Math.max(MIN_PUSH_TRAVEL_PX, Math.round(windowSize().width)),
    );
  const getParallaxRatio = () =>
    resolve(options.parallaxRatio, DEFAULT_PUSH_PARALLAX_RATIO);
  const getScrimMax = () =>
    resolve(options.scrimOpacity, DEFAULT_PUSH_SCRIM_OPACITY);
  const getFade = () => resolve(options.fade, false);
  const getEnterDuration = () => resolve(options.enterDuration, motion.pageIn);
  const getExitDuration = () => resolve(options.exitDuration, motion.pageOut);

  let runs = 0;
  let disposed = false;

  const stopAll = () => {
    void top.stop();
    void under.stop();
    void scrim.stop();
  };

  cleanup(() => {
    disposed = true;
    ++runs;
    stopAll();
  });

  const settle = () => {
    ++runs;
    entering.set(false);
    leaving.set(false);
    stopAll();
  };

  const nextTick = () =>
    new Promise<void>((resolveTick) => setTimeout(resolveTick, 0));

  const enter = async () => {
    const run = ++runs;
    if (disposed || reduceMotion()) {
      entering.set(false);
      leaving.set(false);
      stopAll();
      return;
    }

    const wasMoving = entering() || leaving();
    const dist = Math.max(1, getTravel());
    const parallaxRatio = getParallaxRatio();
    const scrimMax = getScrimMax();
    const fade = getFade();
    const enterDuration = getEnterDuration();
    const underEnd = parallaxRatio > 0 ? -Math.round(dist * parallaxRatio) : 0;

    let fromX = dist;
    let fromUnderX = 0;
    let fromScrim = 0;
    let fromOpacity = fade ? 0 : 1;

    if (wasMoving) {
      const [xRes, uRes, sRes, oRes] = await Promise.all([
        top.translateX.stop(),
        parallaxRatio > 0
          ? under.translateX.stop()
          : Promise.resolve({ value: 0 }),
        scrimMax > 0 ? scrim.opacity.stop() : Promise.resolve({ value: 0 }),
        fade ? top.opacity.stop() : Promise.resolve({ value: 1 }),
      ]);
      if (disposed || run !== runs) return;
      fromX = Math.max(0, Math.min(dist, xRes.value));
      fromUnderX = uRes.value;
      fromScrim = Math.max(0, Math.min(scrimMax, sRes.value));
      fromOpacity = Math.max(0, Math.min(1, oRes.value));
    } else {
      top.translateX.set(dist);
      if (fade) top.opacity.set(0);
      if (parallaxRatio > 0) under.translateX.set(0);
      if (scrimMax > 0) scrim.opacity.set(0);
    }

    leaving.set(false);
    entering.set(true);

    if (!wasMoving) {
      await nextTick();
      if (disposed || run !== runs) return;
    }

    const ratio = fromX / dist;
    const duration = wasMoving
      ? Math.max(MIN_INTERRUPT_MS, Math.round(enterDuration * ratio))
      : enterDuration;

    const tasks: Promise<unknown>[] = [
      top.play({
        keyframes: fade
          ? { translateX: [fromX, 0], opacity: [fromOpacity, 1] }
          : { translateX: [fromX, 0] },
        duration,
        easing: motion.open,
      }),
    ];
    if (parallaxRatio > 0) {
      tasks.push(
        under.play({
          keyframes: { translateX: [fromUnderX, underEnd] },
          duration,
          easing: motion.open,
        }),
      );
    }
    if (scrimMax > 0) {
      tasks.push(
        scrim.play({
          keyframes: { opacity: [fromScrim, scrimMax] },
          duration,
          easing: motion.open,
        }),
      );
    }

    await Promise.all(tasks);
    if (!disposed && run === runs) entering.set(false);
  };

  const leave = async () => {
    const run = ++runs;
    if (disposed || reduceMotion()) {
      entering.set(false);
      leaving.set(false);
      stopAll();
      return;
    }

    const wasMoving = entering() || leaving();
    const dist = Math.max(1, getTravel());
    const parallaxRatio = getParallaxRatio();
    const scrimMax = getScrimMax();
    const fade = getFade();
    const exitDuration = getExitDuration();
    const underStart =
      parallaxRatio > 0 ? -Math.round(dist * parallaxRatio) : 0;

    let fromX = 0;
    let fromUnderX = underStart;
    let fromScrim = scrimMax;
    let fromOpacity = 1;

    if (wasMoving) {
      const [xRes, uRes, sRes, oRes] = await Promise.all([
        top.translateX.stop(),
        parallaxRatio > 0
          ? under.translateX.stop()
          : Promise.resolve({ value: underStart }),
        scrimMax > 0
          ? scrim.opacity.stop()
          : Promise.resolve({ value: scrimMax }),
        fade ? top.opacity.stop() : Promise.resolve({ value: 1 }),
      ]);
      if (disposed || run !== runs) return;
      fromX = Math.max(0, Math.min(dist, xRes.value));
      fromUnderX = uRes.value;
      fromScrim = Math.max(0, Math.min(scrimMax, sRes.value));
      fromOpacity = Math.max(0, Math.min(1, oRes.value));
    } else {
      top.translateX.set(0);
      if (fade) top.opacity.set(1);
      if (parallaxRatio > 0) under.translateX.set(underStart);
      if (scrimMax > 0) scrim.opacity.set(scrimMax);
    }

    entering.set(false);
    leaving.set(true);

    if (!wasMoving) {
      await nextTick();
      if (disposed || run !== runs) return;
    }

    const remaining = Math.max(0, (dist - fromX) / dist);
    const duration = wasMoving
      ? Math.max(MIN_INTERRUPT_MS, Math.round(exitDuration * remaining))
      : exitDuration;

    const tasks: Promise<unknown>[] = [
      top.play({
        keyframes: fade
          ? { translateX: [fromX, dist], opacity: [fromOpacity, 0] }
          : { translateX: [fromX, dist] },
        duration,
        easing: motion.close,
      }),
    ];
    if (parallaxRatio > 0) {
      tasks.push(
        under.play({
          keyframes: { translateX: [fromUnderX, 0] },
          duration,
          easing: motion.close,
        }),
      );
    }
    if (scrimMax > 0) {
      tasks.push(
        scrim.play({
          keyframes: { opacity: [fromScrim, 0] },
          duration,
          easing: motion.close,
        }),
      );
    }

    await Promise.all(tasks);
    if (!disposed && run === runs) leaving.set(false);
  };

  const animating = () => entering() || leaving();

  return {
    entering,
    leaving,
    animating,
    topStyle: () => (animating() ? top.style : {}),
    underStyle: () =>
      animating() && getParallaxRatio() > 0 ? under.style : {},
    scrimStyle: () => (animating() && getScrimMax() > 0 ? scrim.style : {}),
    enter,
    leave,
    settle,
  };
}

/**
 * Retains the last truthy value so a pushed detail view keeps rendering its
 * content while sliding out during a pop transition.
 */
export function createLeavingSnapshot<T>(
  current: () => T | undefined | null | false,
): () => T | undefined {
  let last: T | undefined;
  return () => {
    const value = current();
    if (value) {
      last = value;
      return value;
    }
    return last;
  };
}
