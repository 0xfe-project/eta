import type { JSX, ViewStyle } from "nsh";
import { View } from "nsh";
import { canHover } from "../../shared/pointer";
import { colors, focusRing, nextElevation } from "../../shared/theme";
import { opacity, radius, space } from "../../shared/tokens";

// design-value: concept v73 .card padding is 10px 12px and gap is 7px (tightened to grid-friendly 8/12)
const cardPadY = space[8];
const cardPadX = space[12];

export function TonalCard(props: {
  /** `"elevated"` is elevated card surface + shadow (.card); `"surface"` is recessed tonal surface (.surface-box). */
  variant?: "elevated" | "surface";
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityLabel?: string;
  accessibilityState?: {
    selected?: boolean;
    disabled?: boolean;
    expanded?: boolean;
  };
  testID?: string;
  style?: ViewStyle;
  children?: JSX.Element;
}) {
  const c = colors();
  const elevated = () => (props.variant ?? "elevated") === "elevated";
  const el = () => nextElevation(c());

  return (
    <View
      testID={props.testID}
      role={props.onPress ? "button" : undefined}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.accessibilityState}
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      hoverStyle={
        canHover && props.onPress
          ? {
              backgroundColor: elevated() ? el().cardHover : el().cardActive,
              ...(el().isDark && elevated()
                ? { borderColor: el().cardBorderHover }
                : {}),
            }
          : undefined
      }
      focusVisibleStyle={props.onPress ? focusRing(c()) : undefined}
      activeStyle={props.onPress ? { opacity: opacity.hover } : undefined}
      style={{
        ...(elevated() ? el().cardStyle : el().surfaceStyle),
        borderRadius: radius.lg,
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
