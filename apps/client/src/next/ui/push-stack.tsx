import type { JSX } from "nsh";
import type {
  BackPriority,
  BackProgressEvent,
} from "../../shared/back-handler";
import { cleanup, effect, platform, View, windowSize } from "nsh";
import { createNavStack, NavPage, NavStack } from "nsh/base";
import {
  registerBackHandler,
  registerNativeNavStack,
} from "../../shared/back-handler";
import { motion } from "../../shared/motion";
import {
  createPushTransition,
  DEFAULT_PUSH_PARALLAX_RATIO,
  DEFAULT_PUSH_SCRIM_OPACITY,
  MIN_PUSH_TRAVEL_PX,
} from "../../shared/push-transition";
import { colors, fill, grow } from "../../shared/theme";

const END_FALLBACK_MS = 32;

type PushRoute = "base" | "pushed";

function isNativeMobilePlatform(): boolean {
  return platform.os === "ios" || platform.os === "android";
}

export interface PushStackProps {
  /** Whether the pushed layer is currently open. */
  open: boolean;
  /** Whether push/pop transitions animate (e.g. `isPhone()`). Default `true`. */
  animated?: boolean;
  /** A static split view can paint its panes behind the status bar. */
  clip?: boolean;
  /** The pushed page paints its own ground, so the window material can show through it. */
  clear?: boolean;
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
  /** Hide the native iOS bottom TabBar while the pushed page is on top (default `true`). */
  hidesBottomBarWhenPushed?: boolean;
  /** Force compositor mode (`false`) even on iOS/Android. Defaults to `true` on mobile phone stacks. */
  native?: boolean;
  /** Base layer (e.g. list or root page). */
  base: () => JSX.Element;
  /** Pushed layer (e.g. detail or subpage). Kept mounted during pop exit. */
  pushed: () => JSX.Element;
}

function NativePushStack(props: PushStackProps) {
  const c = colors();
  const stack = createNavStack<PushRoute>(
    props.open ? ["base", "pushed"] : ["base"],
  );
  let popNotified = false;

  if (props.onBack) {
    registerNativeNavStack({
      priority: props.backPriority ?? "detail",
      enabled: () => props.open && (props.backEnabled ?? true),
    });
  }

  effect(() => {
    const isOpen = props.open;
    const depth = stack.routes().length;
    if (isOpen && depth < 2) {
      popNotified = false;
      stack.push("pushed");
    } else if (!isOpen && depth > 1) {
      stack.popToRoot();
    }
  });

  const handleUserPop = () => {
    if (popNotified || !props.open) return;
    popNotified = true;
    props.onBack?.();
  };

  const canPop = () => Boolean(props.onBack) && (props.backEnabled ?? true);

  return (
    <NavStack
      testID={props.testID}
      state={stack}
      style={{
        ...grow,
        minHeight: 0,
      }}
      onChange={(event) => {
        if (event.routes.length < 2) {
          handleUserPop();
        } else {
          popNotified = false;
        }
      }}
    >
      {(route) =>
        route === "base" ? (
          <NavPage headerVisible={false} style={{ ...grow, minHeight: 0 }}>
            {props.base()}
          </NavPage>
        ) : (
          <NavPage
            testID={props.pushedTestID}
            headerVisible={false}
            hidesBottomBarWhenPushed={props.hidesBottomBarWhenPushed ?? true}
            popOnBack={canPop()}
            popOnSwipe={canPop()}
            animation={props.animated === false ? "none" : undefined}
            onDismiss={handleUserPop}
            style={{
              ...grow,
              minHeight: 0,
              backgroundColor: c().canvas,
            }}
          >
            {props.pushed()}
          </NavPage>
        )
      }
    </NavStack>
  );
}

/**
 * Declarative two-layer push/pop navigation container.
 *
 * - On **iOS & Android** phone stacks (no custom `fade` / `travel` override),
 *   delegates to NSH's native `<NavStack>` + `<NavPage headerVisible={false}>`
 *   for real `UINavigationController` swipe-back, Android native Predictive
 *   Back, preserved underlying page state, and `hidesBottomBarWhenPushed`
 *   coordination.
 * - On **Desktop & Web** (and tablet subtle fade-slide transitions), mounts
 *   both layers only while animating or scrubbing via `createPushTransition`,
 *   blocks pointer events on a leaving or scrubbed layer, and wires
 *   `registerBackHandler` when `onBack` is supplied.
 */
export function PushStack(props: PushStackProps) {
  if (!isNativeMobilePlatform() || props.fade || props.travel !== undefined)
    return <CompositorPushStack {...props} />;

  // Android's native stack clips to the safe content. When a foldable opens
  // into a split workspace, switch stacks so the panes can paint above it.
  if (platform.os === "android" && props.native !== undefined) {
    return (
      <If when={props.native} else={<CompositorPushStack {...props} />}>
        <NativePushStack {...props} />
      </If>
    );
  }
  return props.native === false ? (
    <CompositorPushStack {...props} />
  ) : (
    <NativePushStack {...props} />
  );
}

function CompositorPushStack(props: PushStackProps) {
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
        overflow: props.clip === false ? "visible" : "hidden",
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
            backgroundColor: props.clear ? undefined : c().canvas,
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
