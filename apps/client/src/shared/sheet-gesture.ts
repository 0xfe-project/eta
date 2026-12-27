import type { GestureResponderEvent, PressEvent } from "nsh";
import { cleanup, createMotion, PanResponder, reduceMotion } from "nsh";
import { motion } from "./motion";

// design-value: Apple WWDC fluid bottom sheet grabber (36x4), velocity projection horizon 180ms
export const sheetGrabberWidth = 36;
export const sheetGrabberHeight = 4;
const velocityProjectionMs = 180;
const msPerSecond = 1000;
const dismissRatio = 0.3;
const flingVelocityPerSecond = 850;
export const sheetRestingReleaseMs = 100;
const minExitMs = 120;
export const sheetSpring = { stiffness: 420, damping: 34 } as const;

function rubberBand(offset: number): number {
  return -((-offset) ** 0.72);
}

function unrubberBand(displayed: number): number {
  return displayed < 0 ? -((-displayed) ** (1 / 0.72)) : displayed;
}

/** Tracks vertical drag 1:1 downward and rubber-bands gently past the top resting edge. */
export function followPosition(shown: number, fingerDy: number): number {
  const free = unrubberBand(shown) + fingerDy;
  return free < 0 ? rubberBand(free) : free;
}

/** Decides whether releasing a dragged sheet should dismiss it using distance + 180ms velocity projection. */
export function releaseDismisses(
  displacement: number,
  velocityPerSecond: number,
  height: number,
): boolean {
  const projected =
    displacement + (velocityPerSecond * velocityProjectionMs) / msPerSecond;
  return (
    projected > height * dismissRatio ||
    velocityPerSecond > flingVelocityPerSecond
  );
}

/** Derives linked backdrop scrim opacity from the sheet's current drag displacement. */
export function sheetScrimAt(y: number, height: number): number {
  if (height <= 0) return 1;
  return 1 - Math.min(1, Math.max(0, y / height));
}

/** Computes remaining exit duration proportional to distance left to travel. */
export function sheetExitMs(fromY: number, height: number): number {
  if (height <= 0) return minExitMs;
  const remaining = Math.min(1, Math.max(0, (height - fromY) / height));
  return Math.max(minExitMs, motion.dialogOut.phone * remaining);
}

const lightboxDragDeadzone = 8;
const lightboxSwipeThreshold = 48;
const lightboxFlingVx = 650;
const lightboxFallbackHeight = 600;

/**
 * 1:1 gesture controller for photo lightboxes:
 * - Horizontal drag tracks 1:1 with edge rubber-banding and velocity-projected paging
 * - Downward vertical drag tracks 1:1 with linked backdrop fade and flick-to-dismiss
 */
export function createLightboxGesture(options: {
  enabled: () => boolean;
  canPrev: () => boolean;
  canNext: () => boolean;
  stageHeight: () => number;
  onStep: (by: -1 | 1) => void;
  onDismiss: () => void;
  onZoom: () => void;
}) {
  const stage = createMotion();
  const backdrop = createMotion();
  cleanup(() => {
    stage.stop();
    backdrop.stop();
  });

  let axis: "x" | "y" | null = null;
  let lastMoveAt = 0;
  // A press can arrive after the pan release (or after a scroll in actual-size
  // mode). Keep the decision for the entire pointer sequence, including drags
  // which never claim the pan responder. The next touch starts a fresh tap.
  let startX = 0;
  let startY = 0;
  let suppressPress = false;
  let dismissing = false;

  const springReset = () => {
    void stage.play({
      keyframes: { translateX: [0], translateY: [0] },
      spring: sheetSpring,
    });
    void backdrop.play({
      keyframes: { opacity: [1] },
      spring: sheetSpring,
    });
  };

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_e, g) => {
      if (!options.enabled()) return false;
      if (Math.hypot(g.dx, g.dy) < lightboxDragDeadzone) return false;
      if (Math.abs(g.dx) >= Math.abs(g.dy)) {
        axis = "x";
        return true;
      }
      if (g.dy > 0) {
        axis = "y";
        return true;
      }
      return false;
    },
    onPanResponderGrant: (e) => {
      suppressPress = true;
      lastMoveAt = e.timestamp;
      void stage.stop();
      void backdrop.stop();
    },
    onPanResponderMove: (e, g) => {
      lastMoveAt = e.timestamp;
      if (axis === "x") {
        const atEdge =
          (g.dx > 0 && !options.canPrev()) || (g.dx < 0 && !options.canNext());
        const dx = atEdge ? Math.sign(g.dx) * Math.abs(g.dx) ** 0.72 : g.dx;
        stage.translateX.set(dx);
      } else if (axis === "y") {
        const dy = followPosition(0, g.dy);
        const h = options.stageHeight() || lightboxFallbackHeight;
        stage.translateY.set(dy);
        backdrop.opacity.set(sheetScrimAt(dy, h));
      }
    },
    onPanResponderRelease: (e, g) => {
      const currentAxis = axis;
      axis = null;
      const rested = e.timestamp - lastMoveAt > sheetRestingReleaseMs;
      if (currentAxis === "x") {
        const vx = rested ? 0 : g.vx;
        const projected = g.dx + (vx * velocityProjectionMs) / msPerSecond;
        const goNext =
          (projected <= -lightboxSwipeThreshold || vx <= -lightboxFlingVx) &&
          options.canNext();
        const goPrev =
          (projected >= lightboxSwipeThreshold || vx >= lightboxFlingVx) &&
          options.canPrev();
        if (goNext || goPrev) {
          stage.translateX.set(0);
          options.onStep(goNext ? 1 : -1);
        } else {
          springReset();
        }
      } else if (currentAxis === "y") {
        const vy = rested ? 0 : g.vy;
        const dy = followPosition(0, g.dy);
        const h = options.stageHeight() || lightboxFallbackHeight;
        if (g.dy > 0 && releaseDismisses(dy, vy, h)) {
          if (dismissing) return;
          dismissing = true;
          if (reduceMotion()) {
            options.onDismiss();
          } else {
            const exitMs = sheetExitMs(dy, h);
            void Promise.all([
              stage.play({
                keyframes: { translateY: [dy, h] },
                duration: exitMs,
                easing: motion.close,
              }),
              backdrop.play({
                keyframes: { opacity: [sheetScrimAt(dy, h), 0] },
                duration: exitMs,
                easing: motion.close,
              }),
            ]).then(() => {
              options.onDismiss();
            });
          }
        } else {
          springReset();
        }
      }
    },
    onPanResponderTerminate: () => {
      axis = null;
      springReset();
    },
  });

  const onZoom = () => {
    if (!suppressPress && !dismissing) options.onZoom();
  };
  const dismiss = () => {
    if (!suppressPress && !dismissing) options.onDismiss();
  };
  return {
    backdropHandlers: {
      onTouchStartCapture(e: GestureResponderEvent) {
        startX = e.pageX;
        startY = e.pageY;
        suppressPress = e.touches.length > 1;
      },
      onTouchMoveCapture(e: GestureResponderEvent) {
        if (
          Math.hypot(e.pageX - startX, e.pageY - startY) >= lightboxDragDeadzone
        )
          suppressPress = true;
      },
      onPress: dismiss,
    },
    // The fitted image (or the scrolled image itself) wins hit testing over
    // the stage. Keep keyboard / assistive activation of the stage as zoom.
    onStagePress: (event: PressEvent) => {
      if (event.clickCount === 0) options.onZoom();
      else dismiss();
    },
    onZoom,
    panHandlers: responder.panHandlers,
    stageStyle: stage.style,
    backdropStyle: backdrop.style,
  };
}
