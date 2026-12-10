import type { JSX, ViewStyle } from "nsh";
import { View } from "nsh";
import { colors, focusRing, isDarkCanvas } from "../../shared/theme";
import { nextShadow, radius, space } from "../../shared/tokens";

// design-value: concept v73 .card padding is 10px 12px and gap is 7px (tightened to grid-friendly 8/12)
const cardPadY = space[8];
const cardPadX = space[12];

export function TonalCard(props: {
  /** `"elevated"` is canvas + subtle shadow (.card); `"surface"` is borderless tonal surface (.surface-box). */
  variant?: "elevated" | "surface";
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
  style?: ViewStyle;
  children?: JSX.Element;
}) {
  const c = colors();
  const elevated = () => (props.variant ?? "elevated") === "elevated";
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  return (
    <View
      testID={props.testID}
      role={props.onPress ? "button" : undefined}
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      hoverStyle={
        props.onPress
          ? {
              backgroundColor: elevated() ? c().selectedSoft : c().selected,
            }
          : undefined
      }
      focusVisibleStyle={props.onPress ? focusRing(c()) : undefined}
      style={{
        backgroundColor: elevated() ? c().canvas : c().surface,
        borderRadius: radius.lg,
        boxShadow: elevated() ? [...shadowSet().btn] : undefined,
        paddingVertical: cardPadY,
        paddingHorizontal: cardPadX,
        gap: space[8],
        cursor: props.onPress ? "pointer" : undefined,
        ...props.style,
      }}
    >
      {props.children}
    </View>
  );
}
