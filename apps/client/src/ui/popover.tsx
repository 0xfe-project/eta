import type { JSX, ViewStyle } from "nsh";
import type { Placement } from "nsh/base";
import type { PopoverOpenChangeReason } from "../shared/popover-layer";
import { reduceMotion, signal } from "nsh";
import { Popover as BasePopover } from "nsh/base";
import { menuMotion } from "../components/motion";
import { colors } from "../components/theme";
import { shadow, space } from "../components/tokens";
import { createPopoverLayer } from "../shared/popover-layer";

/**
 * Anchored popover wrapping `nsh/base` `Popover` with eta's square tokens and `menuMotion`
 * transitions (respecting `reduceMotion()`).
 */
export function Popover(props: {
  open: boolean;
  trigger: JSX.Element;
  placement?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  offset?: number;
  margin?: number;
  elevation?: "float" | "popover";
  popupStyle?: ViewStyle;
  onOpenChange: (open: boolean, reason?: PopoverOpenChangeReason) => void;
  children?: JSX.Element;
}) {
  const c = colors();
  const placed = signal<Placement | undefined>(undefined);
  const rise = () =>
    menuMotion(
      props.align ?? "start",
      reduceMotion(),
      placed() ?? props.placement ?? "bottom",
    );
  const layer = createPopoverLayer({
    open: () => props.open,
    closeOnEscape: () => true,
    onOpenChange: (open, reason) => props.onOpenChange(open, reason),
  });
  return (
    <BasePopover
      open={layer.open()}
      placement={props.placement ?? "bottom"}
      align={props.align ?? "start"}
      offset={props.offset ?? space[4]}
      margin={props.margin ?? space[8]}
      onPosition={(event) => placed.set(event.placement)}
      onOpenChange={layer.onOpenChange}
      popupStyle={{
        borderWidth: 1,
        borderColor: c().border,
        backgroundColor: c().canvas,
        boxShadow: [
          props.elevation === "popover" ? shadow.popover : shadow.float,
        ],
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
