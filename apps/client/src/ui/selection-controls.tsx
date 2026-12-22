import type { JSX, ViewStyle } from "nsh";
import { reduceMotion, View } from "nsh";
import { createParts } from "nsh-ui-sdk";
import { switchControl } from "nsh-ui-sdk/primitives";
import { Checkbox as BaseCheckbox } from "nsh/base";
import { pickerTarget } from "../components/element-picker";
import { colors, focusRing, row } from "../components/theme";
import { border, icon, opacity, space } from "../components/tokens";
import { fromHeldKey } from "../shared/key-repeat";
import { Icon } from "./text";

const trackWidth = { compact: 28, regular: 36 } as const;

const SwitchParts = createParts(switchControl);

export function CheckControl(props: {
  label: string;
  checked: boolean;
  /** Some of what it stands for is checked: drawn as a dash, said as mixed. */
  indeterminate?: boolean;
  role?: "radio";
  disabled?: boolean;
  size: number;
  markSize?: number;
  outlineOnly?: boolean;
  style?: ViewStyle;
  indicatorStyle?: ViewStyle;
  hoverStyle?: ViewStyle;
  onChange: (checked: boolean) => void;
  children?: JSX.Element;
}) {
  const c = colors();
  return (
    <BaseCheckbox
      accessibilityLabel={props.label}
      checked={props.checked}
      indeterminate={props.indeterminate}
      role={props.role ?? "checkbox"}
      disabled={props.disabled}
      onChange={({ checked }) => props.onChange(checked)}
      style={props.style}
      hoverStyle={props.hoverStyle}
      focusVisibleStyle={focusRing(c(), "inset")}
      indicatorStyle={{
        width: props.size,
        height: props.size,
        flexShrink: 0,
        borderWidth: 1,
        borderColor: c().strong,
        backgroundColor: props.outlineOnly
          ? "transparent"
          : props.checked || props.indeterminate
            ? c().button
            : c().canvas,
        alignItems: "center",
        justifyContent: "center",
        ...props.indicatorStyle,
      }}
      indicator={
        <If
          when={props.indeterminate}
          else={
            <If when={props.checked}>
              <Icon
                name="check"
                size={props.markSize ?? icon.sm}
                tone={props.outlineOnly ? "ink" : "buttonInk"}
              />
            </If>
          }
        >
          <View
            style={{
              width: (props.markSize ?? icon.sm) * 0.6,
              height: border.thick,
              borderRadius: border.hair,
              backgroundColor: props.outlineOnly ? c().ink : c().buttonInk,
            }}
          />
        </If>
      }
    >
      {props.children}
    </BaseCheckbox>
  );
}

export function ToggleSwitch(props: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  compact?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const c = colors();
  const picker = pickerTarget(
    "ToggleSwitch",
    "apps/client/src/ui/selection-controls.tsx",
  );
  const thumbSize = () => (props.compact ? 10 : 14);
  return (
    <SwitchParts.Root
      ref={picker.ref}
      onMouseEnter={picker.onMouseEnter}
      onMouseLeave={picker.onMouseLeave}
      accessibilityLabel={props.label}
      checked={props.checked}
      disabled={props.disabled}
      onCheckedChange={(checked, details) => {
        if (!fromHeldKey(details)) props.onChange(checked);
      }}
      disabledStyle={{ opacity: opacity.disabled }}
      activeStyle={props.disabled ? undefined : { opacity: opacity.hover }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        width: props.compact ? trackWidth.compact : trackWidth.regular,
        height: props.compact ? space[16] : space[20],
        paddingHorizontal: space[2],
        justifyContent: "flex-start",
        borderWidth: 1,
        borderColor: props.checked ? c().button : c().strong,
        backgroundColor: props.checked ? c().button : c().canvas,
        flexShrink: 0,
        cursor: props.disabled ? "default" : "pointer",
      }}
    >
      <View
        style={{
          width: thumbSize(),
          height: thumbSize(),
          backgroundColor: props.checked
            ? c().buttonInk
            : props.compact
              ? c().muted
              : c().strong,
          transform: [
            {
              translateX: props.checked
                ? (props.compact ? trackWidth.compact : trackWidth.regular) -
                  2 -
                  space[2] * 2 -
                  thumbSize()
                : 0,
            },
          ],
          ...(reduceMotion()
            ? {}
            : {
                transitionProperty: "transform",
                transitionDuration: 150,
                transitionTimingFunction: "cubic-bezier(0.32, 0.72, 0, 1)",
              }),
        }}
      />
    </SwitchParts.Root>
  );
}
