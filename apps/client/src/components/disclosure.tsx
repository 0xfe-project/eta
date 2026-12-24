import type { JSX, ViewStyle } from "nsh";
import type { ChangeDetails } from "nsh-ui-sdk";
import type {
  DisclosureController,
  DisclosureOpenChangeReason,
} from "nsh-ui-sdk/primitives";
import { reduceMotion, View } from "nsh";
import { createParts } from "nsh-ui-sdk";
import { disclosure } from "nsh-ui-sdk/primitives";
import { canHover } from "../shared/pointer";
import { ChromeText, Icon, Label } from "../ui/text";
import { colors, focusRing, row } from "./theme";
import { border, icon, opacity, space, weight } from "./tokens";

const DisclosureParts = createParts(disclosure);

export interface DisclosureProps {
  label: string;
  meta?: string | number;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (
    open: boolean,
    details: ChangeDetails<DisclosureOpenChangeReason>,
  ) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  controller?: DisclosureController;
  testID?: string;
  triggerTestID?: string;
  contentTestID?: string;
  style?: ViewStyle;
  triggerStyle?: ViewStyle;
  contentStyle?: ViewStyle;
  children?: JSX.Element;
}

/**
 * Legacy UI (Minimalist) collapsible section powered by `nsh-ui-sdk/primitives` (`disclosure`).
 */
export function Disclosure(props: DisclosureProps) {
  const c = colors();

  return (
    <DisclosureParts.Root
      open={props.open}
      defaultOpen={props.defaultOpen}
      onOpenChange={props.onOpenChange}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityHint={props.accessibilityHint}
      controller={props.controller}
      testID={props.testID}
      style={props.style}
    >
      <DisclosureParts.Trigger
        testID={
          props.triggerTestID ??
          (props.testID ? `${props.testID}-trigger` : undefined)
        }
        hoverStyle={
          !canHover || props.disabled
            ? undefined
            : { backgroundColor: c().selected }
        }
        focusVisibleStyle={props.disabled ? undefined : focusRing(c())}
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          borderWidth: border.hair,
          borderColor: c().border,
          backgroundColor: c().surface,
          opacity: props.disabled ? opacity.disabled : 1,
          cursor: props.disabled ? "default" : "pointer",
          ...props.triggerStyle,
        }}
      >
        {(state) => (
          <ChromeText>
            <View
              style={{
                ...row,
                gap: space[8],
                flex: 1,
                minWidth: 0,
              }}
            >
              <Label variant="small" weight={weight.strong} lines={1}>
                {props.label}
              </Label>
              <If when={props.meta !== undefined}>
                <Label variant="caption" tone="muted" mono>
                  {props.meta}
                </Label>
              </If>
            </View>
            <View
              style={{
                transform: [{ rotate: state().open ? "90deg" : "0deg" }],
                ...(reduceMotion()
                  ? {}
                  : {
                      transitionProperty: "transform",
                      transitionDuration: 140,
                      transitionTimingFunction:
                        "cubic-bezier(0.23, 1, 0.32, 1)",
                    }),
              }}
            >
              <Icon name="right" size={icon.sm} tone="muted" />
            </View>
          </ChromeText>
        )}
      </DisclosureParts.Trigger>

      <DisclosureParts.Content
        testID={
          props.contentTestID ??
          (props.testID ? `${props.testID}-content` : undefined)
        }
        style={{
          borderWidth: border.hair,
          borderColor: c().border,
          borderTopWidth: 0,
          backgroundColor: c().canvas,
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          gap: space[4],
          ...props.contentStyle,
        }}
      >
        {props.children}
      </DisclosureParts.Content>
    </DisclosureParts.Root>
  );
}
