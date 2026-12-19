import type { JSX, ViewStyle } from "nsh";
import type { Placement, PopoverProps } from "nsh/base";
import { reduceMotion, signal } from "nsh";
import { Popover as BasePopover } from "nsh/base";
import { registerBackHandler } from "../../shared/back-handler";
import { createDismissable } from "../../shared/dismissable";
import { menuMotion } from "../../shared/motion";
import { colors, nextElevation } from "../../shared/theme";
import { border, radius, space } from "../../shared/tokens";

export type NextPopoverPositionEvent = Parameters<
  NonNullable<PopoverProps["onPosition"]>
>[0];

/**
 * Anchored popover wrapping `nsh/base` `Popover` with Next UI elevation,
 * border, radius, and `menuMotion` transitions (respecting `reduceMotion()`).
 * Portaled out of normal document flow with automatic viewport collision
 * handling, outside-click dismissal, and Escape/back dismissal.
 */
export function NextPopover(props: {
  open: boolean;
  trigger: JSX.Element;
  placement?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  offset?: number;
  margin?: number;
  closeOnEscape?: boolean;
  closeOnPressOutside?: boolean;
  popupStyle?: ViewStyle;
  onOpenChange: (open: boolean) => void;
  onPosition?: (event: NextPopoverPositionEvent) => void;
  onOpen?: () => void;
  onClose?: () => void;
  children?: JSX.Element;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const motionAlign = () => (props.align === "end" ? "end" : "start");
  const placed = signal<Placement | undefined>(undefined);
  const rise = () =>
    menuMotion(
      motionAlign(),
      reduceMotion(),
      placed() ?? props.placement ?? "bottom",
    );

  createDismissable({
    enabled: () => props.open && props.closeOnEscape !== false,
    onDismiss: () => props.onOpenChange(false),
  });
  registerBackHandler({
    priority: "overlay",
    enabled: () => props.open && props.closeOnEscape !== false,
    onBack: () => {
      props.onOpenChange(false);
      return true;
    },
  });

  return (
    <BasePopover
      open={props.open}
      placement={props.placement ?? "bottom"}
      align={props.align ?? "start"}
      offset={props.offset ?? space[4]}
      margin={props.margin ?? space[8]}
      closeOnEscape={props.closeOnEscape}
      closeOnPressOutside={props.closeOnPressOutside}
      onPosition={(event) => {
        placed.set(event.placement);
        props.onPosition?.(event);
      }}
      onOpenChange={(event) => props.onOpenChange(event.open)}
      onOpen={props.onOpen}
      onClose={props.onClose}
      popupStyle={{
        ...el().popoverStyle,
        borderRadius: radius.md,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().popoverBorder : c().border,
        ...props.popupStyle,
        ...rise().style,
      }}
      popupStartingStyle={rise().starting}
      popupEndingStyle={rise().ending}
      trigger={props.trigger}
    >
      {props.children}
    </BasePopover>
  );
}
