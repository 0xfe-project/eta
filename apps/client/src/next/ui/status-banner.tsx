import type { AccessibilityRole, JSX, ViewStyle } from "nsh";
import type { light } from "../../shared/theme";
import type { KubaiIconName } from "./kubai-icon";
import { Text, View } from "nsh";
import { colors, nextElevation, row } from "../../shared/theme";
import { border, radius, space, weight } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextText } from "./text";

// design-value: calm 6px status indicator dot matching Next status strip spec
const statusDotSize = 6;

export type NextStatusBannerTone =
  | "info"
  | "success"
  | "warning"
  | "danger"
  | "neutral";

interface ToneSpec {
  accentColor: string;
  leadTone: keyof typeof light;
  iconTone: keyof typeof light;
  defaultIcon: KubaiIconName;
  defaultAccentBar: boolean;
  defaultIndicator: "dot" | "icon";
}

interface NextStatusBannerStyle {
  backgroundColor: string;
  borderColor: string;
  accentColor: string;
  leadTone: keyof typeof light;
  iconTone: keyof typeof light;
  defaultIcon: KubaiIconName;
  defaultAccentBar: boolean;
  defaultIndicator: "dot" | "icon";
}

function toneSpec(c: typeof light, tone: NextStatusBannerTone): ToneSpec {
  switch (tone) {
    case "success":
      return {
        accentColor: c.green,
        leadTone: "green",
        iconTone: "green",
        defaultIcon: "check",
        defaultAccentBar: false,
        defaultIndicator: "dot",
      };
    case "info":
      return {
        accentColor: c.blue,
        leadTone: "blue",
        iconTone: "blue",
        defaultIcon: "info",
        defaultAccentBar: false,
        defaultIndicator: "dot",
      };
    case "warning":
      return {
        accentColor: c.warning,
        leadTone: "warningInk",
        iconTone: "warning",
        defaultIcon: "warning",
        defaultAccentBar: true,
        defaultIndicator: "icon",
      };
    case "danger":
      return {
        accentColor: c.red,
        leadTone: "red",
        iconTone: "red",
        defaultIcon: "warning",
        defaultAccentBar: true,
        defaultIndicator: "icon",
      };
    case "neutral":
      return {
        accentColor: c.muted,
        leadTone: "mutedInk",
        iconTone: "muted",
        defaultIcon: "info",
        defaultAccentBar: false,
        defaultIndicator: "dot",
      };
  }
}

/**
 * Computes restrained neutral-surface banner tokens (`recessed` / `canvas` surface +
 * hairline border + localized semantic color) without any pastel background fills.
 */
function nextStatusBannerStyle(
  c: typeof light,
  opts: {
    tone: NextStatusBannerTone;
    surface?: "recessed" | "canvas";
    flush?: "top" | "bottom" | "none";
  },
): NextStatusBannerStyle {
  const el = nextElevation(c);
  const surface = opts.surface ?? "recessed";
  const flush = opts.flush ?? "none";

  const backgroundColor =
    flush !== "none"
      ? el.recessed
      : surface === "canvas"
        ? el.isDark
          ? el.card
          : c.canvas
        : el.recessed;

  const borderColor =
    flush !== "none"
      ? el.isDark
        ? el.railBorder
        : c.border
      : surface === "canvas"
        ? el.isDark
          ? el.cardBorder
          : c.border
        : el.isDark
          ? el.surfaceBorder
          : c.border;

  return {
    backgroundColor,
    borderColor,
    ...toneSpec(c, opts.tone),
  };
}

/**
 * Restrained neutral-surface status callout banner for Next UI (`src/next/`).
 * Uses `recessed` or `canvas` neutral surface with a 1px hairline border, an
 * optional 2px semantic left accent bar, and localized 6px dot / icon / short lead.
 */
export function NextStatusBanner(props: {
  tone: NextStatusBannerTone;
  surface?: "recessed" | "canvas";
  flush?: "top" | "bottom" | "none";
  compact?: boolean;
  indicator?: "dot" | "icon" | "none";
  icon?: KubaiIconName;
  accentBar?: boolean;
  lead?: string;
  leadNeutral?: boolean;
  title?: string;
  message?: string;
  detail?: string;
  lines?: number;
  trailing?: JSX.Element;
  children?: JSX.Element;
  role?: AccessibilityRole;
  accessibilityLiveRegion?: "polite" | "assertive";
  testID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  const spec = () =>
    nextStatusBannerStyle(c(), {
      tone: props.tone,
      surface: props.surface,
      flush: props.flush,
    });
  const flush = () => props.flush ?? "none";
  const indicator = () => props.indicator ?? spec().defaultIndicator;
  const showAccent = () => props.accentBar ?? spec().defaultAccentBar;
  const textVariant = () => (props.compact ? "caption" : "small");
  const isStacked = () =>
    Boolean(
      (props.title && (props.detail || props.message || props.children)) ||
        (props.message && (props.detail || props.children)),
    );

  return (
    <View
      testID={props.testID}
      role={props.role}
      accessibilityLiveRegion={props.accessibilityLiveRegion}
      style={{
        position: "relative",
        overflow: "hidden",
        backgroundColor: spec().backgroundColor,
        borderColor: spec().borderColor,
        ...(flush() === "none"
          ? {
              borderWidth: border.hair,
              borderRadius: props.compact ? radius.md : radius.lg,
            }
          : {
              borderRadius: radius.none,
              borderTopWidth: flush() === "top" ? border.hair : 0,
              borderBottomWidth: flush() === "bottom" ? border.hair : 0,
            }),
        paddingVertical:
          props.title && props.detail && !props.compact ? space[12] : space[8],
        paddingHorizontal: space[12],
        gap: space[8],
        ...props.style,
      }}
    >
      <If when={showAccent()}>
        <View
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: border.thick,
            backgroundColor: spec().accentColor,
          }}
        />
      </If>

      <View
        style={{
          ...row,
          alignItems: isStacked() ? "flex-start" : "center",
          gap: space[8],
        }}
      >
        <If when={indicator() === "dot"}>
          <View
            style={{
              width: statusDotSize,
              height: statusDotSize,
              borderRadius: radius.pill,
              backgroundColor: spec().accentColor,
              flexShrink: 0,
              marginTop: isStacked() ? space[4] : 0,
            }}
          />
        </If>

        <If when={indicator() === "icon"}>
          <View
            style={{
              paddingTop: isStacked() ? space[2] : 0,
              flexShrink: 0,
            }}
          >
            <KubaiIcon
              name={props.icon ?? spec().defaultIcon}
              sm
              tone={spec().iconTone}
            />
          </View>
        </If>

        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <If when={props.title}>
            {(title) => (
              <NextText
                variant={textVariant()}
                tone={props.leadNeutral ? "ink" : spec().leadTone}
                weight={weight.strong}
              >
                {title()}
              </NextText>
            )}
          </If>

          <If
            when={props.lead}
            else={
              <If when={props.message}>
                {(msg) => (
                  <NextText
                    variant={textVariant()}
                    tone={props.tone === "neutral" ? "mutedInk" : "ink"}
                    lines={props.lines}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    {msg()}
                  </NextText>
                )}
              </If>
            }
          >
            {(leadText) => (
              <NextText
                variant={textVariant()}
                tone={props.leadNeutral ? "muted" : "ink"}
                lines={props.lines}
                style={{ flexShrink: 1, minWidth: 0 }}
              >
                <Text
                  style={{
                    color: c()[props.leadNeutral ? "ink" : spec().leadTone],
                    fontWeight: weight.medium,
                  }}
                >
                  {leadText()}
                </Text>
                <If when={props.message}>
                  {(msg) => (
                    <>
                      <Text style={{ color: c().faint }}>{" · "}</Text>
                      {msg()}
                    </>
                  )}
                </If>
              </NextText>
            )}
          </If>

          <If when={props.detail}>
            {(detail) => (
              <NextText variant="caption" tone="muted">
                {detail()}
              </NextText>
            )}
          </If>

          {props.children}
        </View>

        <If when={props.trailing}>
          {(trailing) => <View style={{ flexShrink: 0 }}>{trailing()}</View>}
        </If>
      </View>
    </View>
  );
}
