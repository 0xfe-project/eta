import type { JSX, ViewStyle } from "nsh";
import { reduceMotion } from "nsh";
import { Tooltip as BaseTooltip } from "nsh/base";
import { colors } from "../components/theme";
import { shadow, space } from "../components/tokens";
import { originToward } from "../shared/motion";
import { Label } from "./text";

// design-value: snappy 250ms hover delay + 100ms ease-out tooltip entrance
const hintDelayMs = 250;
const tooltipTransitionMs = 100;
const tooltipHiddenScale = 0.97;
const tooltipEase = "cubic-bezier(0.23, 1, 0.32, 1)";

const tooltipHiddenStyle: ViewStyle = {
  opacity: 0,
  transform: [{ scale: tooltipHiddenScale }],
};

function tooltipMotionStyle(
  placement: "top" | "bottom" | "left" | "right",
  align: "start" | "center" | "end",
): ViewStyle {
  return reduceMotion()
    ? {}
    : {
        transformOrigin: originToward(placement, align),
        transitionProperty: "opacity, transform",
        transitionDuration: tooltipTransitionMs,
        transitionTimingFunction: tooltipEase,
      };
}

/** A hover hint drawn as a small dark label (a bare string tooltip draws nothing on the web). */
export function hint(text: string | undefined, c: ReturnType<typeof colors>) {
  return text ? (
    <BaseTooltip
      delay={hintDelayMs}
      placement="top"
      align="center"
      offset={space[4]}
      margin={space[8]}
      startingStyle={reduceMotion() ? undefined : tooltipHiddenStyle}
      endingStyle={reduceMotion() ? undefined : tooltipHiddenStyle}
      style={{
        paddingHorizontal: space[8],
        paddingVertical: space[4],
        backgroundColor: c().ink,
        pointerEvents: "none",
        ...tooltipMotionStyle("top", "center"),
      }}
    >
      <Label variant="small" tone="canvas">
        {text}
      </Label>
    </BaseTooltip>
  ) : undefined;
}

/**
 * Rich tooltip container wrapping `nsh/base` `Tooltip` with eta's square-corner surface tokens.
 */
export function Tooltip(props: {
  delay?: number;
  placement?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  offset?: number;
  margin?: number;
  /** Set to open it yourself, as a touch screen needs (it never watches the pointer there). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  style?: ViewStyle;
  children?: JSX.Element;
}) {
  const c = colors();
  return (
    <BaseTooltip
      delay={props.delay ?? 300}
      placement={props.placement ?? "top"}
      align={props.align ?? "center"}
      offset={props.offset ?? space[4]}
      margin={props.margin ?? space[8]}
      open={props.open}
      onOpenChange={(event) => props.onOpenChange?.(event.open)}
      startingStyle={reduceMotion() ? undefined : tooltipHiddenStyle}
      endingStyle={reduceMotion() ? undefined : tooltipHiddenStyle}
      style={{
        padding: space[8],
        borderWidth: 1,
        borderColor: c().strong,
        backgroundColor: c().canvas,
        boxShadow: [shadow.popover],
        ...tooltipMotionStyle(
          props.placement ?? "top",
          props.align ?? "center",
        ),
        ...props.style,
      }}
    >
      {props.children}
    </BaseTooltip>
  );
}
