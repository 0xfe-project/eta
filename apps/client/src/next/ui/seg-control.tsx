import type { ViewStyle } from "nsh";
import { View } from "nsh";
import { colors, focusRing, isDarkCanvas, row } from "../../shared/theme";
import { nextShadow, radius, space, weight } from "../../shared/tokens";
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
  testID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  return (
    <View
      testID={props.testID}
      role="tablist"
      style={{
        ...row,
        alignSelf: "flex-start",
        backgroundColor: c().surface,
        padding: space[2],
        borderRadius: radius.lg,
        gap: space[2],
        flexShrink: 0,
        ...props.style,
      }}
    >
      <Each of={props.options} key={(opt) => String(opt.value)}>
        {(opt) => {
          const active = () => props.value === opt().value;
          return (
            <View
              role="tab"
              accessibilityLabel={opt().label}
              accessibilityState={{ selected: active() }}
              onPress={() => props.onChange(opt().value)}
              hoverStyle={
                active() ? undefined : { backgroundColor: c().selectedSoft }
              }
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: segItemHeight,
                paddingHorizontal: segItemPadX,
                borderRadius: radius.md,
                gap: space[4],
                backgroundColor: active() ? c().canvas : "transparent",
                boxShadow: active() ? [...shadowSet().btn] : undefined,
                cursor: "pointer",
              }}
            >
              <If when={opt().dotColor}>
                {(dot) => (
                  <View
                    style={{
                      width: dotSize,
                      height: dotSize,
                      borderRadius: radius.none,
                      backgroundColor: dot(),
                      flexShrink: 0,
                    }}
                  />
                )}
              </If>
              <NextText
                variant="small"
                tone={active() ? "ink" : "muted"}
                weight={active() ? weight.strong : weight.medium}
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
