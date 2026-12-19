import type { JSX } from "nsh";
import {
  cleanup,
  createMotion,
  Overlay,
  PanResponder,
  signal,
  View,
  windowSize,
} from "nsh";
import { registerBackHandler } from "../../shared/back-handler";
import { createDismissable } from "../../shared/dismissable";
import { motion } from "../../shared/motion";
import { colors, fill, nextElevation } from "../../shared/theme";
import { border, layer, radius, space } from "../../shared/tokens";

// design-value: Apple WWDC fluid bottom sheet grabber (36x4), continuous 20px top corners, velocity projection horizon 180ms
const grabberWidth = 36;
const grabberHeight = 4;
const sheetCornerRadius = 20;
const sheetMaxHeight = "94%" as const;
const velocityProjectionMs = 180;
const msPerSecond = 1000;
const dismissRatio = 0.3;
const flingVelocityPerSecond = 850;
const restingReleaseMs = 100;
const minExitMs = 120;
const sheetSpring = { stiffness: 420, damping: 34 } as const;

function rubberBand(offset: number): number {
  return -((-offset) ** 0.72);
}

function unrubberBand(displayed: number): number {
  return displayed < 0 ? -((-displayed) ** (1 / 0.72)) : displayed;
}

export function followPosition(shown: number, fingerDy: number): number {
  const free = unrubberBand(shown) + fingerDy;
  return free < 0 ? rubberBand(free) : free;
}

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

function scrimAt(y: number, height: number): number {
  return 1 - Math.min(1, Math.max(0, y / height));
}

function exitMs(fromY: number, height: number): number {
  const remaining = Math.min(1, Math.max(0, (height - fromY) / height));
  return Math.max(minExitMs, motion.dialogOut.phone * remaining);
}

/**
 * Apple-style fluid bottom sheet:
 * - Tracks vertical drag 1:1 from pointer-down
 * - Rubber-bands gently when pulled past the top edge
 * - Projects release velocity forward (`displacement + velocity * 180 ms`, velocity in points per second) so a quick downward flick dismisses cleanly
 * - Settles back with an interruptible native spring (`spring(420, 34)`)
 * - Dismisses by sliding down and fading the scrim, then calls `onClose`; `onBeforeClose` returning false keeps it open and snaps it back
 * - Hands `children` a `close` function so content can dismiss through the same exit
 */
export function NextBottomSheet(props: {
  testID?: string;
  heightFraction?: number;
  backgroundColor?: string;
  dismissible?: boolean;
  onEscape?: () => boolean;
  onClose: () => void;
  onBeforeClose?: () => boolean;
  children: (close: () => void) => JSX.Element;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const sheetHeight = () =>
    Math.round(windowSize().height * (props.heightFraction ?? 0.86));

  const enterHeight = sheetHeight();
  const panel = createMotion({
    enter: {
      keyframes: { translateY: [enterHeight, 0] },
      duration: motion.dialogIn.phone,
      easing: motion.open,
    },
  });
  const scrim = createMotion({
    enter: {
      keyframes: { opacity: [0, 1] },
      duration: motion.dialogIn.phone,
      easing: motion.open,
    },
  });

  const leaving = signal(false);
  let gone = false;
  cleanup(() => {
    gone = true;
    panel.stop();
    scrim.stop();
  });

  const springBack = () => {
    void panel.play({
      keyframes: { translateY: [0] },
      spring: sheetSpring,
    });
    void scrim.play({
      keyframes: { opacity: [1] },
      spring: sheetSpring,
    });
  };

  const exit = async () => {
    leaving.set(true);
    const height = sheetHeight();
    const [fromY, fromScrim] = await Promise.all([
      panel.translateY.getValue(),
      scrim.opacity.getValue(),
    ]);
    const duration = exitMs(fromY, height);
    await Promise.all([
      scrim.play({
        keyframes: { opacity: [fromScrim, 0] },
        duration,
        easing: motion.close,
      }),
      panel.play({
        keyframes: { translateY: [fromY, height] },
        duration,
        easing: motion.close,
      }),
    ]);
    if (!gone) props.onClose();
  };

  const canClose = () =>
    !leaving() &&
    props.dismissible !== false &&
    props.onBeforeClose?.() !== false;

  const requestClose = () => {
    if (canClose()) void exit();
  };

  let grabbed: Promise<number> | undefined;
  let lastMoveAt = 0;

  const grab = () => {
    if (!grabbed) {
      grabbed = Promise.all([
        panel.translateY.stop(),
        scrim.opacity.stop(),
      ]).then(([position]) => position.value);
    }
    return grabbed;
  };

  const showAt = (shown: number, dy: number) => {
    const displacement = followPosition(shown, dy);
    panel.translateY.set(displacement);
    scrim.opacity.set(scrimAt(displacement, sheetHeight()));
    return displacement;
  };

  const endGesture = (onShown: (shown: number) => void) => {
    const pending = grab();
    grabbed = undefined;
    void pending.then((shown) => {
      if (!leaving()) onShown(shown);
    });
  };

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () =>
      !leaving() && props.dismissible !== false,
    onPanResponderGrant: (e) => {
      lastMoveAt = e.timestamp;
      if (!leaving()) void grab();
    },
    onPanResponderMove: (e, g) => {
      if (leaving()) return;
      lastMoveAt = e.timestamp;
      const dy = g.dy;
      void grab().then((shown) => {
        if (leaving()) return;
        showAt(shown, dy);
      });
    },
    onPanResponderRelease: (e, g) => {
      if (leaving()) return;
      const dy = g.dy;
      const vy = e.timestamp - lastMoveAt > restingReleaseMs ? 0 : g.vy;
      endGesture((shown) => {
        const displacement = showAt(shown, dy);
        if (
          dy > 0 &&
          releaseDismisses(displacement, vy, sheetHeight()) &&
          canClose()
        ) {
          void exit();
          return;
        }
        springBack();
      });
    },
    onPanResponderTerminate: () => {
      if (leaving()) return;
      endGesture(() => springBack());
    },
  });

  createDismissable({
    enabled: () => props.dismissible !== false,
    onDismiss: () => {
      if (props.onEscape?.()) return;
      requestClose();
    },
  });
  registerBackHandler({
    priority: "overlay",
    onBack: () => {
      if (props.onEscape?.()) return true;
      if (props.dismissible === false) return true;
      requestClose();
      return true;
    },
  });

  return (
    <Overlay style={{ ...fill, zIndex: layer.modal }}>
      <View
        testID={props.testID ?? "next-bottom-sheet"}
        style={{
          ...fill,
          justifyContent: "flex-end",
        }}
      >
        <View
          role="button"
          accessibilityLabel="Close"
          onPress={props.dismissible === false ? undefined : requestClose}
          style={{
            ...fill,
            backgroundColor: el().scrim,
            ...scrim.style,
          }}
        />
        <View
          testID="next-bottom-sheet-panel"
          style={{
            position: "relative",
            width: "100%",
            height: sheetHeight(),
            maxHeight: sheetMaxHeight,
            backgroundColor: props.backgroundColor ?? el().recessed,
            borderTopLeftRadius: sheetCornerRadius,
            borderTopRightRadius: sheetCornerRadius,
            borderCurve: "continuous",
            borderTopWidth: el().isDark ? border.hair : 0,
            borderColor: el().popoverBorder,
            overflow: "hidden",
            ...panel.style,
            pointerEvents: leaving() ? "none" : "auto",
          }}
        >
          <View
            {...responder.panHandlers}
            testID="next-bottom-sheet-handle"
            style={{
              width: "100%",
              paddingTop: space[8],
              paddingBottom: space[4],
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              cursor: "grab",
            }}
          >
            <View
              style={{
                width: grabberWidth,
                height: grabberHeight,
                borderRadius: radius.pill,
                backgroundColor: c().strong,
              }}
            />
          </View>
          <View style={{ flex: 1, minHeight: 0 }}>
            {props.children(requestClose)}
          </View>
        </View>
      </View>
    </Overlay>
  );
}
