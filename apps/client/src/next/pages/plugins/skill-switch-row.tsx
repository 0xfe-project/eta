import { View } from "nsh";
import { createParts } from "nsh-ui-sdk";
import { switchControl } from "nsh-ui-sdk/primitives";
import { fromHeldKey } from "../../../shared/key-repeat";
import { colors, focusRing, row } from "../../../shared/theme";
import { radius, space } from "../../../shared/tokens";
import { NextText } from "../../ui";

const toggleWidth = 30; // design-value: concept v73 .toggle is 30x17
const toggleHeight = 17; // design-value: concept v73 .toggle is 30x17
const toggleKnobSize = 13; // design-value: concept v73 .toggle-knob is 13px

const SwitchParts = createParts(switchControl);

export function SkillSwitchRow(props: {
  label: string;
  checked: boolean;
  testID?: string;
  onChange: (next: boolean) => void;
}) {
  const c = colors();
  return (
    <SwitchParts.Root
      testID={props.testID}
      accessibilityLabel={props.label}
      checked={props.checked}
      onCheckedChange={(next, details) => {
        if (!fromHeldKey(details)) props.onChange(next);
      }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        alignItems: "center",
        justifyContent: "space-between",
        paddingVertical: space[4],
        cursor: "pointer",
      }}
    >
      <NextText variant="small" tone="mutedInk">
        {props.label}
      </NextText>
      <View
        style={{
          width: toggleWidth,
          height: toggleHeight,
          borderRadius: radius.pill,
          backgroundColor: props.checked ? c().button : c().selected,
          padding: space[2],
          alignItems: props.checked ? "flex-end" : "flex-start",
          justifyContent: "center",
        }}
      >
        <View
          style={{
            width: toggleKnobSize,
            height: toggleKnobSize,
            borderRadius: radius.pill,
            backgroundColor: props.checked ? c().buttonInk : c().canvas,
          }}
        />
      </View>
    </SwitchParts.Root>
  );
}
