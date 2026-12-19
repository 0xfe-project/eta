import type { JSX } from "nsh";
import type {
  BackPriority,
  BackProgressEvent,
} from "../../shared/back-handler";
import { cleanup, effect, View, windowSize } from "nsh";
import { registerBackHandler } from "../../shared/back-handler";
import { motion } from "../../shared/motion";
import {
  createPushTransition,
  DEFAULT_PUSH_PARALLAX_RATIO,
  DEFAULT_PUSH_SCRIM_OPACITY,
  MIN_PUSH_TRAVEL_PX,
} from "../../shared/push-transition";
import { colors, fill, grow } from "../../shared/theme";

const END_FALLBACK_MS = 32;

export interface PushStackProps {
  /** Whether the pushed layer is currently open. */
  open: boolean;
  /** Whether push/pop transitions animate (e.g. `isPhone()`). Default `true`. */
  animated?: boolean;
  /** Horizontal slide distance in px (defaults to viewport width). */
  travel?: number;
  /** Underlying parallax ratio (default `0.18`). */
  parallaxRatio?: number;
  /** Peak scrim opacity over the base layer while transitioning (default `0.14`). */
  scrimOpacity?: number;
  /** Also fade opacity on the pushed layer (default `false`). */
  fade?: boolean;
  /** Push duration in ms (defaults to `motion.pageIn`). */
  enterDuration?: number;
  /** Pop duration in ms (defaults to `motion.pageOut`). */
  exitDuration?: number;
  /** Optional Android/hardware back handler invoked when `open` is true. */
  onBack?: () => void;
  /** Optional guard allowing the caller to temporarily disable back interception. */
  backEnabled?: boolean;
  /** BackHandler priority tier (default `"detail"`). */
  backPriority?: BackPriority;
  /** Optional testID for the outer container. */
  testID?: string;
  /** Optional testID for the pushed layer container. */
  pushedTestID?: string;
  /** Base layer (e.g. list or root page). */
  base: () => JSX.Element;
  /** Pushed layer (e.g. detail or subpage). Kept mounted during pop exit. */
  pushed: () => JSX.Element;
}

/**
 * Declarative two-layer push/pop navigation container.
 * Mounts both layers only while animating or scrubbing so idle views carry zero
 * off-screen layout or scroll cost, blocks pointer events on a leaving or
 * scrubbed layer, and wires `registerBackHandler` (including Android 14+
 * predictive-back `onProgress` preview) when `onBack` is supplied.
 */
export function PushStack(props: PushStackProps) {
  const c = colors();
  const tx = createPushTransition({
    travel: () =>
      props.travel !== undefined
        ? props.travel
        : Math.max(MIN_PUSH_TRAVEL_PX, Math.round(windowSize().width)),
    parallaxRatio: () => props.parallaxRatio ?? DEFAULT_PUSH_PARALLAX_RATIO,
    scrimOpacity: () => props.scrimOpacity ?? DEFAULT_PUSH_SCRIM_OPACITY,
    fade: () => props.fade ?? false,
    enterDuration: () => props.enterDuration ?? motion.pageIn,
    exitDuration: () => props.exitDuration ?? motion.pageOut,
  });

  let endFallbackTimer: ReturnType<typeof setTimeout> | undefined;
  const clearEndFallback = () => {
    if (endFallbackTimer !== undefined) {
      clearTimeout(endFallbackTimer);
      endFallbackTimer = undefined;
    }
  };
  cleanup(clearEndFallback);

  let prevOpen = props.open;
  effect(() => {
    const isOpen = props.open;
    const isAnimated = props.animated !== false;
    clearEndFallback();
    if (!isAnimated) {
      prevOpen = isOpen;
      tx.settle();
      return;
    }
    if (isOpen === prevOpen) return;
    prevOpen = isOpen;
    if (isOpen) void tx.enter();
    else void tx.leave();
  });

  if (props.onBack) {
    registerBackHandler({
      priority: props.backPriority ?? "detail",
      enabled: () => props.open && (props.backEnabled ?? true),
      onBack: () => {
        clearEndFallback();
        props.onBack?.();
        return true;
      },
      onProgress: (event: BackProgressEvent) => {
        clearEndFallback();
        if (props.animated === false || !props.open) return;
        if (event.phase === "start" || event.phase === "move") {
          tx.scrub(event.progress, event.edge);
        } else if (event.phase === "cancel") {
          void tx.cancelScrub();
        } else if (event.phase === "end") {
          // Keep scrubbed frame alive across the 0ms gap until "press" triggers `onBack` -> `tx.leave()`.
          // If `onBack` never closes `props.open`, recover cleanly after 2 frames.
          endFallbackTimer = setTimeout(() => {
            endFallbackTimer = undefined;
            if (props.open && tx.scrubbing()) {
              void tx.cancelScrub();
            }
          }, END_FALLBACK_MS);
        }
      },
    });
  }

  const showBase = () => !props.open || tx.animating();
  const showPushed = () => props.open || tx.leaving();
  const showScrim = () =>
    tx.animating() && (props.scrimOpacity ?? DEFAULT_PUSH_SCRIM_OPACITY) > 0;

  return (
    <View
      testID={props.testID}
      style={{
        ...grow,
        position: "relative",
        overflow: "hidden",
        minHeight: 0,
      }}
    >
      <If when={showBase()}>
        <View
          style={{
            ...grow,
            minHeight: 0,
            pointerEvents: props.open ? "none" : "auto",
            ...tx.underStyle(),
          }}
        >
          {props.base()}
        </View>
      </If>

      <If when={showScrim()}>
        <View
          style={{
            ...fill,
            backgroundColor: c().scrim,
            pointerEvents: "none",
            ...tx.scrimStyle(),
          }}
        />
      </If>

      <If when={showPushed()}>
        <View
          testID={props.pushedTestID}
          style={{
            ...fill,
            backgroundColor: c().canvas,
            pointerEvents: tx.leaving() || tx.scrubbing() ? "none" : "auto",
            ...tx.topStyle(),
          }}
        >
          {props.pushed()}
        </View>
      </If>
    </View>
  );
}
