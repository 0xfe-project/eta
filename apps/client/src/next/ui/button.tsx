import type { JSX, ViewStyle } from "nsh";
import type { light } from "../../shared/theme";
import type { KubaiIconName } from "./kubai-icon";
import { signal, View } from "nsh";
import { nextTransition } from "../../shared/motion";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import {
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextSpinner } from "./spinner";
import { NextText } from "./text";

type NextButtonTone =
  | "primary"
  | "secondary"
  | "danger"
  | "dangerSolid"
  | "quiet";

type NextButtonSize = "xs" | "sm" | "md";

const buttonMetrics = {
  xs: {
    height: control.sm,
    paddingHorizontal: space[8],
    borderRadius: radius.sm,
    textVariant: "caption" as const,
  },
  sm: {
    height: control.md,
    paddingHorizontal: space[12],
    borderRadius: radius.md,
    textVariant: "small" as const,
  },
  md: {
    height: control.lg,
    paddingHorizontal: space[12],
    borderRadius: radius.md,
    textVariant: "small" as const,
  },
} as const;

const iconButtonMetrics = {
  xs: { size: control.sm, borderRadius: radius.sm },
  sm: { size: control.md, borderRadius: radius.md },
  md: { size: control.lg, borderRadius: radius.md },
} as const;

/**
 * Shared Next UI pill/rectangular action button (`primary` | `secondary` | `danger` | `dangerSolid` | `quiet`).
 * Preserves layout geometry across hover/active states with zero border-width jitter and smooth micro-motion.
 */
export function NextButton(props: {
  label?: string;
  accessibilityLabel?: string;
  tone?: NextButtonTone;
  size?: NextButtonSize;
  icon?: KubaiIconName;
  active?: boolean;
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
  style?: ViewStyle;
  onPress: () => void;
  children?: JSX.Element;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const hovered = signal(false);
  const tone = () => props.tone ?? "secondary";
  const size = () => buttonMetrics[props.size ?? "sm"];
  const inactive = () => Boolean(props.disabled || props.busy);

  const restingStyle = (): ViewStyle => {
    switch (tone()) {
      case "primary":
        return {
          backgroundColor: c().button,
          boxShadow: [...el().shadow.primary],
        };
      case "danger":
        return {
          backgroundColor: c().redFill,
        };
      case "dangerSolid":
        return {
          backgroundColor: c().red,
          boxShadow: [...el().shadow.primary],
        };
      case "quiet":
        return props.active
          ? { backgroundColor: el().cardActive }
          : el().cardGhostStyle;
      default:
        return el().cardStyle;
    }
  };

  const hoverStyle = (): ViewStyle | undefined => {
    if (inactive()) return undefined;
    switch (tone()) {
      case "primary":
      case "dangerSolid":
        return { opacity: opacity.hover };
      case "danger":
        return { backgroundColor: c().redFill, opacity: opacity.hover };
      default:
        return {
          backgroundColor: el().cardHover,
          ...(el().isDark && tone() === "secondary"
            ? { borderColor: el().cardBorderHover }
            : {}),
        };
    }
  };

  const textTone = (): keyof typeof light => {
    switch (tone()) {
      case "primary":
      case "dangerSolid":
        return "buttonInk";
      case "danger":
        return "red";
      case "quiet":
        return hovered() || props.active ? "ink" : "mutedInk";
      default:
        return "ink";
    }
  };

  const iconTone = (): keyof typeof light | undefined => {
    switch (tone()) {
      case "primary":
      case "dangerSolid":
        return "buttonInk";
      case "danger":
        return "red";
      default:
        return undefined;
    }
  };

  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{
        disabled: inactive(),
        ...(props.busy ? { busy: true } : {}),
        ...(props.active !== undefined ? { pressed: props.active } : {}),
      }}
      onPress={() => {
        if (!inactive()) props.onPress();
      }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={hoverStyle()}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        justifyContent: "center",
        gap: space[4],
        height: size().height,
        paddingHorizontal: size().paddingHorizontal,
        borderRadius: size().borderRadius,
        ...restingStyle(),
        ...nextTransition("control"),
        opacity: props.disabled && !props.busy ? opacity.disabled : 1,
        cursor: inactive() ? "default" : "pointer",
        flexShrink: 0,
        ...props.style,
      }}
    >
      <If
        when={props.busy}
        else={
          <If when={props.icon}>
            {(name) => (
              <KubaiIcon
                name={name()}
                sm
                tone={iconTone()}
                hovered={!inactive() && hovered()}
              />
            )}
          </If>
        }
      >
        <NextSpinner
          size={icon.sm}
          tone={textTone()}
          testID={props.testID ? `${props.testID}-spinner` : undefined}
        />
      </If>
      <If when={props.label}>
        {(label) => (
          <NextText
            variant={size().textVariant}
            tone={textTone()}
            weight={
              tone() === "primary" || tone() === "dangerSolid"
                ? weight.strong
                : weight.medium
            }
            lines={1}
          >
            {label()}
          </NextText>
        )}
      </If>
      {props.children}
    </View>
  );
}

/**
 * Shared square icon-only button for toolbars, headers, row menus, and modals.
 */
export function NextIconButton(props: {
  icon: KubaiIconName;
  accessibilityLabel: string;
  tone?: "quiet" | "secondary" | "danger";
  size?: NextButtonSize;
  active?: boolean;
  disabled?: boolean;
  testID?: string;
  style?: ViewStyle;
  onPress: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const hovered = signal(false);
  const tone = () => props.tone ?? "quiet";
  const metrics = () => iconButtonMetrics[props.size ?? "sm"];

  const restingStyle = (): ViewStyle => {
    if (tone() === "secondary") return el().cardStyle;
    if (tone() === "danger") {
      return props.active ? { backgroundColor: c().redFill } : {};
    }
    return props.active ? { backgroundColor: el().cardActive } : {};
  };

  const hoverStyle = (): ViewStyle | undefined => {
    if (props.disabled) return undefined;
    if (tone() === "danger") return { backgroundColor: c().redFill };
    return {
      backgroundColor: el().cardHover,
      ...(el().isDark && tone() === "secondary"
        ? { borderColor: el().cardBorderHover }
        : {}),
    };
  };

  const iconTone = (): keyof typeof light | undefined => {
    if (tone() === "danger") return "red";
    if (props.active) return "ink";
    return undefined;
  };

  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{
        disabled: props.disabled,
        ...(props.active !== undefined ? { pressed: props.active } : {}),
      }}
      onPress={() => {
        if (!props.disabled) props.onPress();
      }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={hoverStyle()}
      focusVisibleStyle={focusRing(c())}
      style={{
        width: metrics().size,
        height: metrics().size,
        borderRadius: metrics().borderRadius,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        ...restingStyle(),
        ...nextTransition("control"),
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
        ...props.style,
      }}
    >
      <KubaiIcon
        name={props.icon}
        sm
        tone={iconTone()}
        hovered={!props.disabled && hovered()}
      />
    </View>
  );
}
