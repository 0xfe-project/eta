import type { ViewStyle } from "nsh";
import type { HealthBarState } from "../../../shared/routines/automations";
import type { KubaiIconName } from "../../ui/kubai-icon";
import { View } from "nsh";
import { colors, row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import { NextButton, NextIconButton, NextText, NextToggle } from "../../ui";

// design-value: concept v73 .h-bar is 4x11px with 1px radius
const healthBarWidth = 4;
// design-value: concept v73 .h-bar height is 11px
const healthBarHeight = 11;
const healthBarRadius = 1;

// design-value: concept v73 .dot is 6x6px with 1px radius
const statusDotSize = 6;
const statusDotRadius = 1;

export function TogglePill(props: {
  on: boolean;
  label: string;
  disabled?: boolean;
  testID?: string;
  onToggle: () => void;
}) {
  return (
    <NextToggle
      testID={props.testID}
      size="sm"
      checked={props.on}
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onChange={() => props.onToggle()}
    />
  );
}

export function HealthStrip(props: {
  bars: readonly HealthBarState[];
  label: string;
}) {
  const c = colors();
  const barColor = (state: HealthBarState) => {
    switch (state) {
      case "ok":
        return c().green;
      case "fail":
        return c().red;
      case "running":
        return c().blue;
      case "skip":
        return c().strong;
    }
  };
  return (
    <View
      accessibilityLabel={props.label}
      style={{ ...row, gap: space[2], flexShrink: 0 }}
    >
      <Each of={props.bars} key={(_, index) => String(index)}>
        {(state) => (
          <View
            style={{
              width: healthBarWidth,
              height: healthBarHeight,
              borderRadius: healthBarRadius,
              backgroundColor: barColor(state()),
            }}
          />
        )}
      </Each>
    </View>
  );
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
  return (
    <NextButton
      testID={props.testID}
      size={props.compact ? "xs" : "sm"}
      tone={props.variant}
      icon={props.icon}
      label={props.label}
      disabled={props.disabled}
      style={props.style}
      onPress={props.onPress}
    />
  );
}

export function AutoIconButton(props: {
  icon: KubaiIconName;
  label: string;
  testID?: string;
  onPress: () => void;
}) {
  return (
    <NextIconButton
      testID={props.testID}
      size="xs"
      tone="quiet"
      icon={props.icon}
      accessibilityLabel={props.label}
      onPress={props.onPress}
    />
  );
}
