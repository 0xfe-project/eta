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
import { NotificationDepth } from "../../shared/notification-depth";
import { screenInsets } from "../../shared/safe-area";
import {
  followPosition,
  releaseDismisses,
  sheetExitMs,
  sheetGrabberHeight,
  sheetGrabberWidth,
  sheetRestingReleaseMs,
  sheetScrimAt,
  sheetSpring,
} from "../../shared/sheet-gesture";
import { colors, fill, nextElevation } from "../../shared/theme";
import { border, control, layer, radius, space } from "../../shared/tokens";
import { NextNotificationHost } from "./notifications";

export { followPosition, releaseDismisses };

// design-value: Apple WWDC fluid bottom sheet continuous 20px top corners
const sheetCornerRadius = 20;
const sheetMaxHeight = "94%" as const;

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
  const insets = screenInsets();
  const parentDepth = NotificationDepth();
  const sheetDepth = () => parentDepth() + 1;
  const sheetHeight = () => {
    const preferred = Math.round(
      windowSize().height * (props.heightFraction ?? 0.86),
    );
    const available = Math.max(0, windowSize().height - insets().top);
    return available > 0 ? Math.min(preferred, available) : preferred;
  };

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
    const duration = sheetExitMs(fromY, height);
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
    scrim.opacity.set(sheetScrimAt(displacement, sheetHeight()));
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
      const vy = e.timestamp - lastMoveAt > sheetRestingReleaseMs ? 0 : g.vy;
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
    <>
      <Overlay style={{ ...fill, zIndex: layer.modal }}>
        <NotificationDepth.Provider value={sheetDepth}>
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
              onPress={requestClose}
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
                paddingBottom: insets().bottom,
                paddingLeft: insets().left,
                paddingRight: insets().right,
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
                hitSlop={{ top: space[8], bottom: space[12] }}
                style={{
                  width: "100%",
                  minHeight: control.lg,
                  paddingTop: space[8],
                  paddingBottom: space[8],
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  cursor: "grab",
                }}
              >
                <View
                  style={{
                    width: sheetGrabberWidth,
                    height: sheetGrabberHeight,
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
        </NotificationDepth.Provider>
      </Overlay>
      <NextNotificationHost active={!leaving()} depth={sheetDepth()} />
    </>
  );
}
