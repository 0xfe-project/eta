import type { ViewStyle } from "nsh";
import { View } from "nsh";
import { nextTransition } from "../../shared/motion";
import { colors, focusRing, row } from "../../shared/theme";
import { opacity, radius, space } from "../../shared/tokens";

const smToggleWidth = 28;
const smToggleHeight = 16;
const smKnobSize = 12;
const mdToggleWidth = 36;
const mdToggleHeight = 20;
const mdKnobSize = 16;

const toggleMetrics = {
  sm: {
    trackW: smToggleWidth,
    trackH: smToggleHeight,
    knob: smKnobSize,
    travel: space[12],
  },
  md: {
    trackW: mdToggleWidth,
    trackH: mdToggleHeight,
    knob: mdKnobSize,
    travel: space[16],
  },
} as const;

/**
 * Shared animated toggle switch for Next UI.
 * Keeps the thumb left-aligned and slides via `translateX` with a subtle spring curve.
 */
export function NextToggle(props: {
  checked: boolean;
  accessibilityLabel: string;
  size?: "sm" | "md";
  disabled?: boolean;
  testID?: string;
  style?: ViewStyle;
  onChange: (next: boolean) => void;
}) {
  const c = colors();
  const metrics = () => toggleMetrics[props.size ?? "md"];

  return (
    <View
      testID={props.testID}
      role="switch"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ checked: props.checked, disabled: props.disabled }}
      onPress={() => {
        if (!props.disabled) props.onChange(!props.checked);
      }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        justifyContent: "flex-start",
        width: metrics().trackW,
        height: metrics().trackH,
        padding: space[2],
        borderRadius: radius.pill,
        backgroundColor: props.checked ? c().button : c().strong,
        ...nextTransition("toggleTrack"),
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
        flexShrink: 0,
        ...props.style,
      }}
    >
      <View
        testID={props.testID ? `${props.testID}-knob` : undefined}
        style={{
          width: metrics().knob,
          height: metrics().knob,
          borderRadius: radius.pill,
          backgroundColor: props.checked ? c().buttonInk : c().canvas,
          transform: [{ translateX: props.checked ? metrics().travel : 0 }],
          ...nextTransition("toggle"),
        }}
      />
    </View>
  );
}
