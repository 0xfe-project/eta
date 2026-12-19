import type { JSX, ViewStyle } from "nsh";
import {
  Overlay,
  PanResponder,
  reduceMotion,
  signal,
  View,
  windowSize,
} from "nsh";
import { registerBackHandler } from "../../shared/back-handler";
import { createDismissable } from "../../shared/dismissable";
import { colors, fill, nextElevation } from "../../shared/theme";
import { border, layer, radius, space } from "../../shared/tokens";

// design-value: Apple WWDC fluid bottom sheet grabber (36x4), continuous 20px top corners, velocity projection horizon 180ms
const grabberWidth = 36;
const grabberHeight = 4;
const sheetCornerRadius = 20;
const sheetMaxHeight = "94%" as const;
const velocityProjectionMs = 180;
const dismissRatio = 0.3;
const dragThreshold = 4;
const sheetSpring = "spring(420, 34)" as const;

function rubberBand(offset: number): number {
  return -((-offset) ** 0.72);
}

/**
 * Apple-style fluid bottom sheet:
 * - Tracks vertical drag 1:1 from pointer-down
 * - Rubber-bands gently when pulled past the top edge
 * - Projects release velocity forward (`dy + vy * 180`) so a quick downward flick dismisses cleanly
 * - Settles with an interruptible native spring (`spring(420, 34)`)
 */
export function NextBottomSheet(props: {
  testID?: string;
  heightFraction?: number;
  backgroundColor?: string;
  dismissible?: boolean;
  onEscape?: () => boolean;
  onClose: () => void;
  style?: ViewStyle;
  children?: JSX.Element;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const dragY = signal(0);
  const dragging = signal(false);

  const sheetHeight = () =>
    Math.round(windowSize().height * (props.heightFraction ?? 0.86));

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_e, g) =>
      Math.abs(g.dy) > dragThreshold && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderGrant: () => {
      dragging.set(true);
    },
    onPanResponderMove: (_e, g) => {
      dragY.set(g.dy < 0 ? rubberBand(g.dy) : g.dy);
    },
    onPanResponderRelease: (_e, g) => {
      dragging.set(false);
      const projected = g.dy + g.vy * velocityProjectionMs;
      if (projected > sheetHeight() * dismissRatio || g.vy > 0.85) {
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

  createDismissable({
    enabled: () => props.dismissible !== false,
    onDismiss: () => {
      if (props.onEscape?.()) return;
      props.onClose();
    },
  });
  registerBackHandler({
    priority: "overlay",
    onBack: () => {
      if (props.onEscape?.()) return true;
      if (props.dismissible === false) return true;
      props.onClose();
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
          onPress={props.dismissible === false ? undefined : props.onClose}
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
