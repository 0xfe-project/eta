import type { JSX, ViewStyle } from "nsh";
import { reduceMotion } from "nsh";
import { Tooltip as BaseTooltip } from "nsh/base";
import { originToward } from "../../shared/motion";
import { colors, nextElevation } from "../../shared/theme";
import { border, radius, space, weight } from "../../shared/tokens";
import { NextText } from "./text";

// design-value: subtle 250ms hover delay before showing icon tooltips
const tooltipDelay = 250;
// design-value: crisp 100ms ease-out cold-hover tooltip fade+scale (skipped during NSH 300ms warm-up)
const tooltipTransitionMs = 100;
const tooltipHiddenScale = 0.97;
const tooltipEase = "cubic-bezier(0.23, 1, 0.32, 1)";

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

const tooltipHiddenStyle: ViewStyle = {
  opacity: 0,
  transform: [{ scale: tooltipHiddenScale }],
};

/**
 * Compact hover tooltip for Next UI icon-only controls and collapsed tab buttons.
 * Returns `undefined` when `text` is empty so callers can pass `tooltip={nextHintTooltip(...)}`.
 */
export function nextHintTooltip(
  text: string | undefined,
  options?: {
    placement?: "top" | "bottom" | "left" | "right";
    align?: "start" | "center" | "end";
    delay?: number;
  },
): JSX.Element | undefined {
  if (!text) return undefined;
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <BaseTooltip
      delay={options?.delay ?? tooltipDelay}
      placement={options?.placement ?? "bottom"}
      align={options?.align ?? "center"}
      offset={space[4]}
      margin={space[8]}
      startingStyle={reduceMotion() ? undefined : tooltipHiddenStyle}
      endingStyle={reduceMotion() ? undefined : tooltipHiddenStyle}
      style={{
        ...el().popoverStyle,
        borderRadius: radius.md,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().popoverBorder : c().border,
        paddingHorizontal: space[8],
        paddingVertical: space[4],
        pointerEvents: "none",
        ...tooltipMotionStyle(
          options?.placement ?? "bottom",
          options?.align ?? "center",
        ),
      }}
    >
      <NextText variant="caption" tone="ink" weight={weight.medium} lines={1}>
        {text}
      </NextText>
    </BaseTooltip>
  );
}

/**
 * A hover tooltip of a few short lines (a usage breakdown, a hint list).
 * Returns `undefined` when there is nothing to say.
 */
export function nextLinesTooltip(
  lines: readonly string[],
  options?: {
    placement?: "top" | "bottom" | "left" | "right";
    align?: "start" | "center" | "end";
    delay?: number;
  },
): JSX.Element | undefined {
  if (!lines.length) return undefined;
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <BaseTooltip
      delay={options?.delay ?? tooltipDelay}
      placement={options?.placement ?? "bottom"}
      align={options?.align ?? "center"}
      offset={space[4]}
      margin={space[8]}
      startingStyle={reduceMotion() ? undefined : tooltipHiddenStyle}
      endingStyle={reduceMotion() ? undefined : tooltipHiddenStyle}
      style={{
        ...el().popoverStyle,
        borderRadius: radius.md,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().popoverBorder : c().border,
        paddingHorizontal: space[8],
        paddingVertical: space[4],
        gap: space[2],
        pointerEvents: "none",
        ...tooltipMotionStyle(
          options?.placement ?? "bottom",
          options?.align ?? "center",
        ),
      }}
    >
      <Each of={lines}>
        {(line) => (
          <NextText variant="caption" tone="ink" lines={1}>
            {line()}
          </NextText>
        )}
      </Each>
    </BaseTooltip>
  );
}
