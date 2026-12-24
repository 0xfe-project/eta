import type { RoutineSummary } from "@eta/client-contracts";
import type { ViewStyle } from "nsh";
import type { KubaiIconName } from "../../ui/kubai-icon";
import { signal, View } from "nsh";
import { createParts } from "nsh-ui-sdk";
import { switchControl } from "nsh-ui-sdk/primitives";
import { fromHeldKey } from "../../../shared/key-repeat";
import { switchTransition } from "../../../shared/motion";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextChromeText, NextText } from "../../ui";

// design-value: concept v73 .toggle is 30x17px with 13px knob
const toggleWidth = 30;
// design-value: concept v73 .toggle height is 17px
const toggleHeight = 17;
// design-value: concept v73 .toggle-knob is 13px
const toggleKnobSize = 13;

// design-value: concept v73 .dot is 6x6px with 1px radius
const statusDotSize = 6;
const statusDotRadius = 1;

// design-value: concept v73 .btn-primary/.btn-secondary vertical padding is 5px, horizontal 10-11px
const btnPadY = 5;
const btnPadX = 11;
const btnSecondaryPadX = 10;
const btnQuietPadX = 7;

const SwitchParts = createParts(switchControl);

export function TogglePill(props: {
  on: boolean;
  label: string;
  disabled?: boolean;
  testID?: string;
  onToggle: () => void;
}) {
  const c = colors();
  return (
    <SwitchParts.Root
      testID={props.testID}
      accessibilityLabel={props.label}
      checked={props.on}
      disabled={props.disabled}
      onCheckedChange={(_, details) => {
        if (!fromHeldKey(details)) props.onToggle();
      }}
      activeStyle={props.disabled ? undefined : { opacity: opacity.hover }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        width: toggleWidth,
        height: toggleHeight,
        borderRadius: radius.pill,
        padding: space[2],
        backgroundColor: props.on ? c().button : c().strong,
        ...switchTransition("background-color"),
        justifyContent: "flex-start",
        flexShrink: 0,
        cursor: props.disabled ? "default" : "pointer",
        opacity: props.disabled ? opacity.disabled : 1,
      }}
    >
      <View
        style={{
          width: toggleKnobSize,
          height: toggleKnobSize,
          borderRadius: radius.pill,
          backgroundColor: c().canvas,
          transform: [
            {
              translateX: props.on
                ? toggleWidth - space[2] * 2 - toggleKnobSize
                : 0,
            },
          ],
          ...switchTransition("transform"),
        }}
      />
    </SwitchParts.Root>
  );
}

export function StatusDot(props: {
  tone: "green" | "blue" | "red" | "warning" | "strong";
}) {
  const c = colors();
  const bg = () => {
    switch (props.tone) {
      case "green":
        return c().green;
      case "blue":
        return c().blue;
      case "red":
        return c().red;
      case "warning":
        return c().warning;
      case "strong":
        return c().strong;
    }
  };
  return (
    <View
      style={{
        width: statusDotSize,
        height: statusDotSize,
        borderRadius: radius.pill,
        backgroundColor: bg(),
        flexShrink: 0,
      }}
    />
  );
}

/** Leading 16px trigger/mode glyph for calm Prototype v5 rows. */
export function triggerGlyphName(
  routine: Pick<RoutineSummary, "schedule" | "trigger" | "execution">,
): KubaiIconName {
  const exec = routine.execution;
  if (exec?.mode === "script") {
    const usesAi =
      exec.script.includes("eta:ai") || exec.script.includes("ai.agent(");
    if (!usesAi) return "terminal";
    if (
      routine.schedule?.kind === "cron" &&
      routine.schedule.cron.startsWith("*/")
    ) {
      return "captain";
    }
    return "workflow";
  }
  const provider = routine.trigger?.provider;
  if (provider === "webhook") return "globe";
  if (provider === "watch") return "terminal";
  if (provider === "file-watch") return "folder";
  if (provider === "web-monitor") return "monitor";
  if (provider && routine.schedule === null) return "workflow";
  return "routines";
}

export function UnreadSquareDot(props: { tone: "blue" | "red" }) {
  const c = colors();
  return (
    <View
      style={{
        width: statusDotSize,
        height: statusDotSize,
        borderRadius: statusDotRadius,
        backgroundColor: props.tone === "red" ? c().red : c().blue,
        flexShrink: 0,
      }}
    />
  );
}

export function StatusPill(props: {
  label: string;
  tone: "blue" | "green" | "red" | "warning" | "muted";
}) {
  const c = colors();
  const palette = () => {
    switch (props.tone) {
      case "blue":
        return { bg: c().blueFill, fg: "blue" as const };
      case "green":
        return { bg: c().greenFill, fg: "green" as const };
      case "red":
        return { bg: c().redFill, fg: "red" as const };
      case "warning":
        return { bg: c().warningFill, fg: "warning" as const };
      case "muted":
        return { bg: c().selected, fg: "mutedInk" as const };
    }
  };
  return (
    <View
      style={{
        ...row,
        paddingVertical: space[1],
        // design-value: concept v73 .pill horizontal padding is 5px
        paddingHorizontal: 5,
        borderRadius: radius.sm,
        backgroundColor: palette().bg,
        flexShrink: 0,
      }}
    >
      <NextText
        variant="caption"
        tone={palette().fg}
        mono
        weight={weight.strong}
        lines={1}
      >
        {props.label}
      </NextText>
    </View>
  );
}

export function AutoButton(props: {
  label: string;
  variant: "primary" | "secondary" | "quiet" | "danger";
  icon?: KubaiIconName;
  compact?: boolean;
  disabled?: boolean;
  testID?: string;
  style?: ViewStyle;
  onPress: () => void;
}) {
  const c = colors();
  const hovered = signal(false);
  const el = () => nextElevation(c());

  const baseStyle = (): ViewStyle => {
    switch (props.variant) {
      case "primary":
        return {
          paddingVertical: props.compact ? space[4] : btnPadY,
          paddingHorizontal: props.compact ? space[8] : btnPadX,
          backgroundColor: c().button,
          boxShadow: [...el().shadow.primary],
        };
      case "secondary":
        return {
          paddingVertical: props.compact ? space[2] : btnPadY,
          paddingHorizontal: props.compact ? space[8] : btnSecondaryPadX,
          ...el().cardStyle,
        };
      case "quiet":
        return {
          paddingVertical: props.compact ? space[2] : space[4],
          paddingHorizontal: btnQuietPadX,
          backgroundColor: "transparent",
        };
      case "danger":
        return {
          paddingVertical: btnPadY,
          paddingHorizontal: space[8],
          backgroundColor: "transparent",
        };
    }
  };

  const hoverBg = (): ViewStyle | undefined => {
    if (props.disabled) return undefined;
    switch (props.variant) {
      case "primary":
        // design-value: concept v73 .btn-primary:hover opacity is 0.88
        return { opacity: 0.88 };
      case "secondary":
        return { backgroundColor: el().cardHover };
      case "quiet":
        return { backgroundColor: el().cardHover };
      case "danger":
        return { backgroundColor: c().redFill };
    }
  };

  const textTone = () => {
    switch (props.variant) {
      case "primary":
        return "buttonInk" as const;
      case "secondary":
        return "ink" as const;
      case "quiet":
        return hovered() ? ("ink" as const) : ("muted" as const);
      case "danger":
        return "red" as const;
    }
  };

  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      activeStyle={
        props.disabled
          ? undefined
          : {
              opacity:
                props.variant === "primary" ? opacity.muted : opacity.hover,
            }
      }
      onPress={() => {
        if (!props.disabled) props.onPress();
      }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={hoverBg()}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        gap: space[4],
        borderRadius: radius.md,
        flexShrink: 0,
        cursor: props.disabled ? "default" : "pointer",
        opacity: props.disabled ? opacity.disabled : 1,
        ...baseStyle(),
        ...props.style,
      }}
    >
      <NextChromeText>
        <If when={props.icon}>
          {(name) => (
            <KubaiIcon name={name()} sm tone={textTone()} hovered={hovered()} />
          )}
        </If>
        <NextText
          variant={props.compact ? "caption" : "small"}
          tone={textTone()}
          weight={
            props.variant === "primary"
              ? weight.strong
              : props.variant === "quiet"
                ? weight.regular
                : weight.medium
          }
          lines={1}
        >
          {props.label}
        </NextText>
      </NextChromeText>
    </View>
  );
}

export function AutoIconButton(props: {
  icon: KubaiIconName;
  label: string;
  testID?: string;
  onPress: () => void;
}) {
  const c = colors();
  const hovered = signal(false);
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      activeStyle={{ opacity: opacity.hover }}
      onPress={() => {
        props.onPress();
      }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        width: control.sm,
        height: control.sm,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        cursor: "pointer",
      }}
    >
      <KubaiIcon name={props.icon} sm hovered={hovered()} />
    </View>
  );
}
