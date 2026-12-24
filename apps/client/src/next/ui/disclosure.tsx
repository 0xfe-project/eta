import type { JSX, ViewStyle } from "nsh";
import type { ChangeDetails } from "nsh-ui-sdk";
import type {
  DisclosureController,
  DisclosureOpenChangeReason,
} from "nsh-ui-sdk/primitives";
import { View } from "nsh";
import { createParts } from "nsh-ui-sdk";
import { disclosure } from "nsh-ui-sdk/primitives";
import { canHover } from "../../shared/pointer";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import { icon, opacity, radius, space, weight } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextChromeText, NextText } from "./text";

const DisclosureParts = createParts(disclosure);

export interface NextDisclosureProps {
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
 * Next UI (Pure Graphite) collapsible section powered by `nsh-ui-sdk/primitives` (`disclosure`).
 */
export function NextDisclosure(props: NextDisclosureProps) {
  const c = colors();
  const el = () => nextElevation(c());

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
      style={{
        gap: space[4],
        ...props.style,
      }}
    >
      <DisclosureParts.Trigger
        testID={
          props.triggerTestID ??
          (props.testID ? `${props.testID}-trigger` : undefined)
        }
        hoverStyle={
          !canHover || props.disabled
            ? undefined
            : { backgroundColor: el().cardHover }
        }
        activeStyle={props.disabled ? undefined : { opacity: opacity.hover }}
        focusVisibleStyle={props.disabled ? undefined : focusRing(c())}
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          borderRadius: radius.lg,
          ...el().surfaceStyle,
          opacity: props.disabled ? opacity.disabled : 1,
          cursor: props.disabled ? "default" : "pointer",
          ...props.triggerStyle,
        }}
      >
        {(state) => (
          <NextChromeText>
            <View
              style={{
                ...row,
                gap: space[8],
                flex: 1,
                minWidth: 0,
              }}
            >
              <NextText variant="small" weight={weight.medium} lines={1}>
                {props.label}
              </NextText>
              <If when={props.meta !== undefined}>
                <NextText variant="caption" tone="muted" tabular>
                  {props.meta}
                </NextText>
              </If>
            </View>
            <KubaiIcon
              name="down"
              size={icon.sm}
              tone="muted"
              rotateDeg={state().open ? 0 : -90}
            />
          </NextChromeText>
        )}
      </DisclosureParts.Trigger>

      <DisclosureParts.Content
        testID={
          props.contentTestID ??
          (props.testID ? `${props.testID}-content` : undefined)
        }
        style={{
          ...el().cardStyle,
          borderRadius: radius.lg,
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
