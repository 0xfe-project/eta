import type { RoutineSummary } from "@eta/client-contracts";
import type { MonoKubaiIconName } from "./mono-kubai-icon";
import { View } from "nsh";
import { ChromeText, colors, focusRing, Label, row } from "../../components";
import { border, icon, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import {
  formatRunStamp,
  routineHasFailure,
  routineIsRunning,
} from "../../shared/routines/automations";
import { runDotToneOf } from "../../shared/routines/spine";
import { Badge } from "../../ui";
import { MonoKubaiIcon, RoutineStatusDot } from "./mono-kubai-icon";
import {
  clockDistance,
  runAgo,
  scheduleLabel,
  triggerModeLabel,
  triggerStatusMeta,
  triggerTargetLabel,
} from "./schedule";

function leadingGlyphFor(item: RoutineSummary): MonoKubaiIconName {
  if (item.trigger?.provider === "webhook") return "globe";
  if (item.trigger?.provider === "watch") return "terminal";
  if (
    item.execution?.mode === "script" &&
    (item.execution.budgets?.maxAiCalls ?? 1) === 0
  ) {
    return "terminal";
  }
  return "workflow";
}

/**
 * Flush Minimalist routine row matching Prototype v5 `[data-ui="minimalist"]` `.rule-row`:
 * `0px` sharp corners, `1px` bottom rule, zero shadows, monochrome Kubai glyph, semantic status dot.
 */
export function RoutineRow(props: {
  item: RoutineSummary;
  paused: boolean;
  phone?: boolean;
  running?: boolean;
  onOpen: () => void;
}) {
  const c = colors();
  const trigger = () => props.item.trigger ?? null;
  const activeRun = () =>
    Boolean(props.running) || routineIsRunning(props.item);
  const unread = () =>
    props.item.unseenReports > 0 || props.item.unseenFailures > 0;
  const failed = () => routineHasFailure(props.item);
  const latestRun = () => props.item.runs[0];

  const rightStatus = () => {
    if (activeRun()) return uiText("autoRunningPill");
    if (props.paused) return uiText("captainIsOff");
    if (!props.item.enabled) return uiText("paused");
    if (props.item.nextRunAt) {
      return uiText("nextWithCount", {
        clockDistance: clockDistance(props.item.nextRunAt),
      });
    }
    const activeTrigger = trigger();
    if (props.item.schedule === null && activeTrigger) {
      if (activeTrigger.status === "error") {
        return uiText("triggerErrorSummary");
      }
      if (activeTrigger.status === "disabled") {
        return uiText("triggerStatusDisabled");
      }
      if (activeTrigger.lastEventAt) {
        return uiText("triggerLastEvent", {
          ago: runAgo(activeTrigger.lastEventAt),
        });
      }
      return uiText("triggerListeningShort");
    }
    const latest = latestRun();
    if (latest) return formatRunStamp(latest.startedAt);
    return uiText("noUpcomingRun");
  };

  const rightTone = () => {
    if (activeRun()) return "blue" as const;
    if (
      !props.paused &&
      props.item.enabled &&
      props.item.schedule === null &&
      trigger()?.status === "error"
    ) {
      return "red" as const;
    }
    if (!props.paused && latestRun()?.status === "failed") {
      return "red" as const;
    }
    return "muted" as const;
  };

  const dotTone = () => {
    if (activeRun()) return "blue" as const;
    if (
      !props.paused &&
      props.item.enabled &&
      props.item.schedule === null &&
      trigger()?.status === "error"
    ) {
      return "red" as const;
    }
    const latest = latestRun();
    if (latest) return runDotToneOf(latest);
    if (!props.item.enabled || props.paused) return "strong" as const;
    return "strong" as const;
  };

  return (
    <View
      testID={`legacy-routine-row-${props.item.id}`}
      role="button"
      accessibilityLabel={props.item.name}
      onPress={props.onOpen}
      hoverStyle={{ backgroundColor: c().selectedSoft }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        paddingVertical: space[12],
        paddingHorizontal: props.phone ? space[16] : space[12],
        gap: space[4],
        borderBottomWidth: border.hair,
        borderColor: c().border,
        backgroundColor: c().canvas,
        cursor: "pointer",
      }}
    >
      <ChromeText>
        <View
          style={{
            ...row,
            alignItems: "center",
            justifyContent: "space-between",
            gap: props.phone ? space[8] : space[16],
          }}
        >
          <View style={{ ...row, flex: 1, minWidth: 0, gap: space[12] }}>
            <MonoKubaiIcon
              name={leadingGlyphFor(props.item)}
              size={icon.md}
              tone="mutedInk"
            />
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <View style={{ ...row, gap: space[8], minWidth: 0 }}>
                <Label
                  weight={weight.strong}
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {props.item.name}
                </Label>
                <If when={!activeRun() && props.item.enabled && unread()}>
                  <View
                    accessibilityElementsHidden
                    style={{
                      width: space[8],
                      height: space[8],
                      backgroundColor: failed() ? c().red : c().blue,
                      flexShrink: 0,
                    }}
                  />
                </If>
              </View>
              <If
                when={props.item.schedule !== null}
                else={
                  <If when={trigger()}>
                    {(entry) => (
                      <View
                        style={{
                          ...row,
                          gap: space[4],
                          flexWrap: "wrap",
                          alignItems: "center",
                        }}
                      >
                        <Label
                          variant="small"
                          tone="muted"
                          lines={1}
                          style={{ flexShrink: 1, minWidth: 0 }}
                        >
                          {triggerTargetLabel(entry())}
                        </Label>
                        <If
                          when={triggerModeLabel(
                            entry().mode,
                            entry().pollingIntervalMinutes,
                          )}
                        >
                          {(modeText) => (
                            <Badge
                              label={modeText()}
                              tone="neutral"
                              size="caption"
                            />
                          )}
                        </If>
                        <Badge
                          label={triggerStatusMeta(entry().status).label}
                          tone={triggerStatusMeta(entry().status).tone}
                          size="caption"
                        />
                      </View>
                    )}
                  </If>
                }
              >
                <Label variant="small" tone="muted" lines={1}>
                  {scheduleLabel(props.item.schedule)}
                </Label>
              </If>
            </View>
          </View>

          <View
            style={{
              ...row,
              gap: space[8],
              flexShrink: 0,
            }}
          >
            <RoutineStatusDot tone={dotTone()} />
            <Label variant="small" tone={rightTone()} mono tabular lines={1}>
              {rightStatus()}
            </Label>
          </View>
        </View>

        <If when={trigger()}>
          {(entry) => (
            <View
              style={{
                gap: space[2],
                paddingLeft: props.phone
                  ? space[24] + space[4]
                  : space[24] + space[4],
              }}
            >
              <If when={props.item.schedule !== null}>
                <View
                  style={{
                    ...row,
                    gap: space[4],
                    flexWrap: "wrap",
                    alignItems: "center",
                  }}
                >
                  <Label
                    variant="small"
                    tone="muted"
                    lines={1}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    {triggerTargetLabel(entry())}
                  </Label>
                  <If
                    when={triggerModeLabel(
                      entry().mode,
                      entry().pollingIntervalMinutes,
                    )}
                  >
                    {(modeText) => (
                      <Badge label={modeText()} tone="neutral" size="caption" />
                    )}
                  </If>
                  <Badge
                    label={triggerStatusMeta(entry().status).label}
                    tone={triggerStatusMeta(entry().status).tone}
                    size="caption"
                  />
                </View>
              </If>
              <If when={entry().fallbackReason}>
                {(reason) => (
                  <Label variant="caption" tone="warningInk" lines={2}>
                    {uiText("triggerFallbackNotice", { reason: reason() })}
                  </Label>
                )}
              </If>
              <If when={entry().status === "error" && entry().lastError}>
                {(err) => (
                  <Label variant="caption" tone="red" lines={2}>
                    {err()}
                  </Label>
                )}
              </If>
            </View>
          )}
        </If>
      </ChromeText>
    </View>
  );
}
