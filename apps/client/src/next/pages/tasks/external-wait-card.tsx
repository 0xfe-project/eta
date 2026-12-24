import type {
  TaskWatchDetailView,
  TaskWatchSummaryView,
} from "@eta/client-contracts";
import type { ViewStyle } from "nsh";
import type { light } from "../../../shared/theme";
import { signal, Text, View } from "nsh";
import { uiText, useText } from "../../../i18n";
import { openExternalLink } from "../../../shared/browsers";
import { canHover } from "../../../shared/pointer";
import { isWatchActive, watchFutureTime } from "../../../shared/task-facts";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextChromeText, nextHintTooltip, NextText } from "../../ui";

// design-value: calm 6px status indicator dot matching Next status strip spec
const statusDotSize = 6;

function compactLinkText(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (/^PR\s+#\d+\s+CI$/i.test(trimmed)) return "CI";
  return trimmed;
}

function formatStamp(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

function statusVisual(
  c: typeof light,
  watch: TaskWatchSummaryView | TaskWatchDetailView,
): { dotColor: string; leadTone: keyof typeof light } {
  if (!("status" in watch) || watch.status === "active") {
    return { dotColor: c.warning, leadTone: "warningInk" };
  }
  switch (watch.status) {
    case "woken":
      return { dotColor: c.green, leadTone: "green" };
    case "failed":
      return { dotColor: c.red, leadTone: "red" };
    case "timed_out":
      return { dotColor: c.warning, leadTone: "warningInk" };
    case "cancelled":
      return { dotColor: c.muted, leadTone: "mutedInk" };
  }
}

/**
 * Shared progressive-disclosure external wait card for Next UI (`src/next/`).
 * Collapsed by default to one concise row (status dot, 1-line title, chevron,
 * optional clickable CI link, and Cancel wait while active).
 */
export function NextExternalWaitCard(props: {
  watch: TaskWatchSummaryView | TaskWatchDetailView;
  surface?: "recessed" | "canvas";
  compact?: boolean;
  showHistory?: boolean;
  cancelling?: boolean;
  onCancel?: () => void;
  testID?: string;
  cancelTestID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();
  const expanded = signal(false);

  const surface = () => props.surface ?? "recessed";
  const backgroundColor = () =>
    surface() === "canvas"
      ? el().isDark
        ? el().card
        : c().canvas
      : el().recessed;
  const borderColor = () =>
    surface() === "canvas"
      ? el().isDark
        ? el().cardBorder
        : c().border
      : el().isDark
        ? el().surfaceBorder
        : c().border;

  const isActive = () => isWatchActive(props.watch);
  const visual = () => statusVisual(c(), props.watch);
  const headline = () =>
    props.watch.phaseLabel?.trim() ||
    props.watch.summary.replace(/\s+/g, " ").trim() ||
    props.watch.currentState;
  const lastProbe = () =>
    "lastProbeSummary" in props.watch ? props.watch.lastProbeSummary : null;
  const history = () =>
    props.showHistory !== false && "history" in props.watch
      ? props.watch.history
      : [];
  const link = () => props.watch.link ?? null;
  const linkLabel = () => link()?.label.trim() || text("nextViewCi");
  const shownLinkLabel = () =>
    props.compact ? compactLinkText(link()?.label ?? "", "CI") : linkLabel();

  return (
    <View
      testID={props.testID}
      style={{
        backgroundColor: backgroundColor(),
        borderColor: borderColor(),
        borderWidth: border.hair,
        borderRadius: radius.md,
        paddingVertical: props.compact ? space[4] : space[8],
        paddingHorizontal: props.compact ? space[8] : space[12],
        gap: props.compact ? space[4] : space[8],
        ...props.style,
      }}
    >
      <View
        style={{
          ...row,
          alignItems: "center",
          gap: props.compact ? space[4] : space[8],
          minWidth: 0,
        }}
      >
        <View
          testID={props.testID ? `${props.testID}-toggle` : undefined}
          role="button"
          accessibilityLabel={text(
            expanded() ? "nextCollapseDetails" : "nextExpandDetails",
          )}
          accessibilityState={{ expanded: expanded() }}
          onPress={() => expanded.update((open) => !open)}
          hoverStyle={
            canHover ? { backgroundColor: c().selectedSoft } : undefined
          }
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            flex: 1,
            minWidth: 0,
            gap: props.compact ? space[4] : space[8],
            paddingVertical: space[2],
            paddingHorizontal: space[4],
            marginLeft: -space[4],
            borderRadius: radius.sm,
            cursor: "pointer",
          }}
        >
          <NextChromeText>
            <View
              accessibilityElementsHidden
              style={{
                width: statusDotSize,
                height: statusDotSize,
                borderRadius: radius.pill,
                backgroundColor: visual().dotColor,
                flexShrink: 0,
              }}
            />
            <NextText
              variant="caption"
              tone="ink"
              lines={1}
              style={{ flexShrink: 1, minWidth: 0 }}
            >
              <Text
                style={{
                  color: c()[visual().leadTone],
                  fontWeight: weight.strong,
                }}
              >
                {text("nextExternalWait")}
              </Text>
              <Text style={{ color: c().faint }}>{" · "}</Text>
              {headline()}
            </NextText>
            <View style={{ flexShrink: 0 }}>
              <KubaiIcon
                name="down"
                size={icon.sm}
                tone="muted"
                rotateDeg={expanded() ? 0 : -90}
              />
            </View>
          </NextChromeText>
        </View>

        <View
          style={{
            ...row,
            gap: props.compact ? space[2] : space[4],
            flexShrink: 0,
          }}
        >
          <If when={link()}>
            {(currentLink) => (
              <View
                testID={
                  props.testID
                    ? `${props.testID}-link`
                    : "next-external-wait-link"
                }
                role="button"
                accessibilityLabel={linkLabel()}
                tooltip={
                  props.compact ? nextHintTooltip(linkLabel()) : undefined
                }
                onPress={() =>
                  void openExternalLink(currentLink().url).catch(
                    () => undefined,
                  )
                }
                hoverStyle={
                  canHover ? { backgroundColor: el().cardHover } : undefined
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  paddingVertical: space[2],
                  paddingHorizontal: props.compact ? space[4] : space[8],
                  borderRadius: props.compact ? radius.sm : radius.md,
                  ...(props.compact ? {} : el().cardStyle),
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <NextText
                    variant="caption"
                    tone="blue"
                    weight={weight.medium}
                    mono
                    tabular
                    lines={1}
                  >
                    {`${shownLinkLabel()} ↗`}
                  </NextText>
                </NextChromeText>
              </View>
            )}
          </If>

          <If when={isActive() && props.onCancel}>
            <View
              testID={
                props.cancelTestID ??
                (props.testID ? `${props.testID}-cancel` : undefined)
              }
              role="button"
              accessibilityLabel={text("nextCancelWait")}
              accessibilityState={{ disabled: Boolean(props.cancelling) }}
              onPress={() => {
                if (!props.cancelling) props.onCancel?.();
              }}
              hoverStyle={
                !canHover || props.cancelling
                  ? undefined
                  : {
                      backgroundColor: props.compact
                        ? c().redFill
                        : el().cardHover,
                    }
              }
              focusVisibleStyle={props.cancelling ? undefined : focusRing(c())}
              style={{
                paddingVertical: space[2],
                paddingHorizontal: props.compact ? space[4] : space[8],
                borderRadius: props.compact ? radius.sm : radius.md,
                ...(props.compact ? {} : el().cardStyle),
                opacity: props.cancelling ? opacity.disabled : 1,
                flexShrink: 0,
                cursor: props.cancelling ? "default" : "pointer",
              }}
            >
              <NextChromeText>
                <NextText variant="caption" tone="red" weight={weight.medium}>
                  {text(props.compact ? "nextCancel" : "nextCancelWait")}
                </NextText>
              </NextChromeText>
            </View>
          </If>
        </View>
      </View>

      <If when={expanded()}>
        <View
          testID={props.testID ? `${props.testID}-details` : undefined}
          style={{
            borderTopWidth: border.hair,
            borderColor: borderColor(),
            paddingTop: props.compact ? space[4] : space[8],
            gap: props.compact ? space[2] : space[4],
          }}
        >
          <If when={props.watch.summary}>
            <NextText variant="caption" tone="ink">
              {props.watch.summary}
            </NextText>
          </If>

          <If when={isActive()}>
            <NextText variant="caption" tone="faint" mono tabular>
              {`${text("nextNextCheck")}: ${watchFutureTime(props.watch.nextCheckAt)} · ${text("nextExpires")}: ${watchFutureTime(props.watch.expiresAt, true)}`}
            </NextText>
          </If>

          <If when={props.watch.consecutiveFailures > 0}>
            <NextText variant="caption" tone="red" mono tabular>
              {uiText("watchFailures", {
                count: props.watch.consecutiveFailures,
              })}
            </NextText>
          </If>

          <If when={lastProbe()}>
            {(probe) => (
              <NextText variant="caption" tone="mutedInk" mono>
                {probe()}
              </NextText>
            )}
          </If>

          <If
            when={
              props.watch.lastError && props.watch.lastError !== lastProbe()
            }
          >
            <NextText
              variant="caption"
              tone={props.watch.consecutiveFailures > 0 ? "red" : "muted"}
              mono
            >
              {props.watch.lastError!}
            </NextText>
          </If>

          <If when={history().length > 0}>
            <View style={{ gap: space[2], paddingTop: space[4] }}>
              <Each of={history()}>
                {(move) => (
                  <NextText variant="caption" tone="muted" mono tabular>
                    {`${formatStamp(move().at)} · ${move().from} → ${move().to}${move().label ? ` (${move().label})` : ""}`}
                  </NextText>
                )}
              </Each>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
