import type { JSX, ViewStyle } from "nsh";
import type { Placement, PopoverProps } from "nsh/base";
import type { PopoverOpenChangeReason } from "../../shared/popover-layer";
import { reduceMotion, signal } from "nsh";
import { Popover as BasePopover } from "nsh/base";
import { menuMotion } from "../../shared/motion";
import { createPopoverLayer } from "../../shared/popover-layer";
import { TextSelectable } from "../../shared/text-selectable";
import { colors, nextElevation } from "../../shared/theme";
import { border, radius, space } from "../../shared/tokens";
import { NextChromeText } from "./text";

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
  onOpenChange: (open: boolean, reason?: PopoverOpenChangeReason) => void;
  onPosition?: (event: NextPopoverPositionEvent) => void;
  onOpen?: () => void;
  onClose?: () => void;
  children?: JSX.Element;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const placed = signal<Placement | undefined>(undefined);
  const rise = () =>
    menuMotion(
      props.align ?? "start",
      reduceMotion(),
      placed() ?? props.placement ?? "bottom",
    );
  const layer = createPopoverLayer({
    open: () => props.open,
    closeOnEscape: () => props.closeOnEscape !== false,
    onOpenChange: (open, reason) => props.onOpenChange(open, reason),
  });

  return (
    <BasePopover
      open={layer.open()}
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
      onOpenChange={layer.onOpenChange}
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
      trigger={<NextChromeText>{props.trigger}</NextChromeText>}
    >
      <TextSelectable.Provider value={undefined}>
        {props.children}
      </TextSelectable.Provider>
    </BasePopover>
  );
}
