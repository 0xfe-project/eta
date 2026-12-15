import type { ViewStyle } from "nsh";
import { cleanup, reduceMotion, signal, View } from "nsh";
import { nextTransition } from "../../shared/motion";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import { opacity, radius, space, weight } from "../../shared/tokens";
import { NextText } from "./text";

export interface SegOption<T extends string | number = string> {
  value: T;
  label: string;
  meta?: string | number;
  dotColor?: string;
}

// design-value: concept v73 .seg-item is 26px tall, 10px horizontal padding, 6px status dot
const segItemHeight = 26;
const segItemPadX = 10;
const dotSize = 6;

export function SegControl<T extends string | number = string>(props: {
  value: T;
  options: readonly SegOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const rects = signal<
    Record<string, { x: number; y: number; width: number; height: number }>
  >({});
  const animate = signal(false);
  let frameHandle: number | undefined;
  cleanup(() => {
    if (frameHandle === undefined) return;
    if (typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frameHandle);
    } else {
      clearTimeout(frameHandle);
    }
  });

  const activeKey = () => String(props.value);
  const activeRect = () => rects()[activeKey()];

  const scheduleAnimate = () => {
    if (animate() || frameHandle !== undefined || reduceMotion()) return;
    const arm = () => {
      frameHandle = undefined;
      animate.set(true);
    };
    if (typeof requestAnimationFrame === "function") {
      frameHandle = requestAnimationFrame(arm);
    } else {
      frameHandle = setTimeout(arm, 0) as unknown as number;
    }
  };

  return (
    <View
      testID={props.testID}
      role="tablist"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.disabled ? { disabled: true } : undefined}
      style={{
        position: "relative",
        ...row,
        alignSelf: "flex-start",
        ...el().surfaceStyle,
        padding: space[2],
        borderRadius: radius.md,
        gap: space[2],
        flexShrink: 0,
        opacity: props.disabled ? opacity.disabled : 1,
        ...props.style,
      }}
    >
      <If when={activeRect()}>
        {(rect) => (
          <View
            testID={props.testID ? `${props.testID}-indicator` : undefined}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              pointerEvents: "none",
              width: rect().width,
              height: rect().height,
              borderRadius: radius.sm,
              ...el().cardStyle,
              transform: [{ translateX: rect().x }, { translateY: rect().y }],
              ...(animate() ? nextTransition("seg") : {}),
              zIndex: 0,
            }}
          />
        )}
      </If>
      <Each of={props.options} key={(opt) => String(opt.value)}>
        {(opt) => {
          const optKey = () => String(opt().value);
          const active = () => props.value === opt().value;
          return (
            <View
              role="tab"
              accessibilityLabel={opt().label}
              accessibilityState={{
                selected: active(),
                ...(props.disabled ? { disabled: true } : {}),
              }}
              onLayout={({ bounds }) => {
                const next = {
                  x: bounds.origin.x,
                  y: bounds.origin.y,
                  width: bounds.size.width,
                  height: bounds.size.height,
                };
                if (next.width <= 0 || next.height <= 0) return;
                const prev = rects()[optKey()];
                if (
                  prev &&
                  prev.x === next.x &&
                  prev.y === next.y &&
                  prev.width === next.width &&
                  prev.height === next.height
                ) {
                  return;
                }
                rects.update((map) => ({ ...map, [optKey()]: next }));
                if (optKey() === activeKey()) scheduleAnimate();
              }}
              onPress={() => {
                if (!props.disabled) props.onChange(opt().value);
              }}
              hoverStyle={
                props.disabled || active()
                  ? undefined
                  : { backgroundColor: el().cardHover }
              }
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: segItemHeight,
                paddingHorizontal: segItemPadX,
                borderRadius: radius.sm,
                gap: space[4],
                zIndex: 1,
                ...(!activeRect() && active()
                  ? el().cardStyle
                  : el().cardGhostStyle),
                ...nextTransition("hover"),
                cursor: props.disabled ? "default" : "pointer",
              }}
            >
              <If when={opt().dotColor}>
                {(dot) => (
                  <View
                    style={{
                      width: dotSize,
                      height: dotSize,
                      borderRadius: radius.pill,
                      backgroundColor: dot(),
                      flexShrink: 0,
                    }}
                  />
                )}
              </If>
              <NextText
                variant="small"
                tone={active() ? "ink" : "muted"}
                weight={weight.medium}
              >
                {opt().label}
              </NextText>
              <If when={opt().meta !== undefined}>
                <NextText variant="caption" tone="faint" mono tabular>
                  {opt().meta}
                </NextText>
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
