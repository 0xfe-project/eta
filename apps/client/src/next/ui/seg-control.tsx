import type { ViewStyle } from "nsh";
import { View, windowSize } from "nsh";
import { choiceKey } from "../../shared/choice-key";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import { canHover } from "../../shared/pointer";
import { createTabSelection, TabParts } from "../../shared/tab-selection";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import { control, opacity, radius, space, weight } from "../../shared/tokens";
import { NextChromeText, NextText } from "./text";

export interface SegOption<T extends string | number = string> {
  value: T;
  label: string;
  meta?: string | number;
  dotColor?: string;
  disabled?: boolean;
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
  const selection = createTabSelection<T>({
    value: () => props.value,
    options: () => props.options,
    disabled: () => Boolean(props.disabled),
    onChange: (value) => props.onChange(value),
  });

  return (
    <TabParts.Root
      testID={props.testID}
      role="tablist"
      value={selection.value()}
      onValueChange={selection.onValueChange}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.disabled ? { disabled: true } : undefined}
      style={{
        ...row,
        alignSelf: "flex-start",
        ...el().surfaceStyle,
        padding: space[2],
        borderRadius: radius.lg,
        gap: space[2],
        maxWidth: "100%",
        minWidth: 0,
        flexShrink: 1,
        opacity: props.disabled ? opacity.disabled : 1,
        ...props.style,
      }}
    >
      <NextChromeText>
        <Each of={props.options} key={(opt) => String(opt.value)}>
          {(opt, index) => {
            const active = () => props.value === opt().value;
            const itemDisabled = () => selection.isDisabled(opt());
            return (
              <TabParts.Tab
                testID=""
                value={choiceKey(opt().value)}
                order={index()}
                label={opt().label}
                disabled={itemDisabled()}
                focusable={selection.isTabStop(opt().value)}
                onPress={() => props.onChange(opt().value)}
                hitSlop={
                  windowSize().width < NEXT_PHONE_WIDTH
                    ? (control.touch - control.lg) / 2
                    : undefined
                }
                hoverStyle={
                  !canHover || itemDisabled() || active()
                    ? undefined
                    : { backgroundColor: el().cardHover }
                }
                activeStyle={
                  itemDisabled() ? undefined : { opacity: opacity.hover }
                }
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height:
                    windowSize().width < NEXT_PHONE_WIDTH
                      ? control.lg
                      : segItemHeight,
                  paddingHorizontal: segItemPadX,
                  borderRadius: radius.md,
                  gap: space[4],
                  minWidth: 0,
                  flexShrink: 1,
                  ...(active() ? el().cardStyle : el().cardGhostStyle),
                  opacity:
                    !props.disabled && opt().disabled ? opacity.disabled : 1,
                  cursor: itemDisabled() ? "default" : "pointer",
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
                  weight={weight.medium}
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {opt().label}
                </NextText>
                <If when={opt().meta !== undefined}>
                  <NextText
                    variant="caption"
                    tone="faint"
                    mono
                    tabular
                    lines={1}
                    style={{ flexShrink: 0 }}
                  >
                    {opt().meta}
                  </NextText>
                </If>
              </TabParts.Tab>
            );
          }}
        </Each>
      </NextChromeText>
    </TabParts.Root>
  );
}
