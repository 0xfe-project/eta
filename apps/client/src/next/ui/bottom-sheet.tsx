import type { JSX, ViewStyle } from "nsh";
import {
  Overlay,
  PanResponder,
  reduceMotion,
  signal,
  View,
  windowSize,
} from "nsh";
import { createDismissable } from "../../shared/dismissable";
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
const dragThreshold = 4;
const sheetSpring = "spring(420, 34)" as const;

function rubberBand(offset: number): number {
  return -((-offset) ** 0.72);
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

/**
 * Apple-style fluid bottom sheet:
 * - Tracks vertical drag 1:1 from pointer-down
 * - Rubber-bands gently when pulled past the top edge
 * - Projects release velocity forward (`displacement + velocity * 180 ms`, velocity in points per second) so a quick downward flick dismisses cleanly
 * - Settles with an interruptible native spring (`spring(420, 34)`)
 */
export function NextBottomSheet(props: {
  testID?: string;
  heightFraction?: number;
  backgroundColor?: string;
  onClose: () => void;
  style?: ViewStyle;
  children?: JSX.Element;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const dragY = signal(0);
  const dragging = signal(false);
  let lastMoveAt = 0;

  const sheetHeight = () =>
    Math.round(windowSize().height * (props.heightFraction ?? 0.86));

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_e, g) =>
      Math.abs(g.dy) > dragThreshold && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderGrant: (e) => {
      lastMoveAt = e.timestamp;
      dragging.set(true);
    },
    onPanResponderMove: (e, g) => {
      lastMoveAt = e.timestamp;
      dragY.set(g.dy < 0 ? rubberBand(g.dy) : g.dy);
    },
    onPanResponderRelease: (e, g) => {
      dragging.set(false);
      const vy = e.timestamp - lastMoveAt > restingReleaseMs ? 0 : g.vy;
      if (releaseDismisses(g.dy, vy, sheetHeight())) {
        props.onClose();
        return;
      }
      dragY.set(0);
    },
    onPanResponderTerminate: () => {
      dragging.set(false);
      dragY.set(0);
    },
  });

  const scrimOpacity = () => {
    const progress = Math.max(0, Math.min(1, dragY() / sheetHeight()));
    return 1 - progress * 0.85;
  };

  createDismissable({ onDismiss: props.onClose });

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
          onPress={props.onClose}
          style={{
            ...fill,
            backgroundColor: el().scrim,
            opacity: scrimOpacity(),
            ...(dragging() || reduceMotion()
              ? {}
              : {
                  transitionProperty: "opacity",
                  transitionDuration: 200,
                  transitionTimingFunction: "ease-out",
                }),
          }}
        />
        <View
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
            transform: [{ translateY: dragY() }],
            ...(dragging() || reduceMotion()
              ? {}
              : {
                  transitionProperty: "transform",
                  transitionTimingFunction: sheetSpring,
                }),
            ...props.style,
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
          <View style={{ flex: 1, minHeight: 0 }}>{props.children}</View>
        </View>
      </View>
    </Overlay>
  );
}
