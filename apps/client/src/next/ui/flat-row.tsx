import type { JSX, MouseEvent, ViewStyle } from "nsh";
import { View } from "nsh";
import { colors, focusRing, isDarkCanvas, row } from "../../shared/theme";
import { nextShadow, radius, space } from "../../shared/tokens";

export function FlatRow(props: {
  active?: boolean;
  onPress?: () => void;
  onMouseEnter?: (e: MouseEvent) => void;
  onMouseLeave?: (e: MouseEvent) => void;
  accessibilityLabel?: string;
  testID?: string;
  /** Compact nav row (padding 4/8, radius 3) vs standard tonal list row (padding 8/12, radius 4). */
  density?: "compact" | "regular";
  style?: ViewStyle;
  leading?: JSX.Element;
  trailing?: JSX.Element;
  children?: JSX.Element;
}) {
  const c = colors();
  const compact = () => props.density === "compact";
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  return (
    <View
      testID={props.testID}
      role={props.onPress ? "button" : undefined}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={
        props.active !== undefined ? { selected: props.active } : undefined
      }
      onPress={props.onPress}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
      hoverStyle={
        props.onPress && !props.active
          ? { backgroundColor: c().selectedSoft }
          : undefined
      }
      focusVisibleStyle={props.onPress ? focusRing(c(), "inset") : undefined}
      style={{
        ...row,
        justifyContent: "space-between",
        gap: space[8],
        paddingVertical: compact() ? space[4] : space[8],
        paddingHorizontal: compact() ? space[8] : space[12],
        borderRadius: compact() ? radius.md : radius.lg,
        backgroundColor: props.active ? c().canvas : "transparent",
        boxShadow: props.active ? [...shadowSet().btn] : undefined,
        cursor: props.onPress ? "pointer" : undefined,
        ...props.style,
      }}
    >
      <If when={props.leading}>{props.leading}</If>
      <View style={{ flex: 1, minWidth: 0 }}>{props.children}</View>
      <If when={props.trailing}>{props.trailing}</If>
    </View>
  );
}
