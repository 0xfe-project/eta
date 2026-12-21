import type {
  BoardTaskDetail,
  TaskWatchDetailView,
} from "@eta/client-contracts";
import type { TaskDetailState } from "./task-detail-state";
import { reduceMotion, signal, View } from "nsh";
import { Button, colors, focusRing, Icon, Label, row } from "../../components";
import { dotSize, StatusDot } from "../../components/status-dot";
import { border, icon, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { openExternalLink } from "../../shared/browsers";
import { canHover } from "../../shared/pointer";
import { externalWaitPhase, watchFutureTime } from "./facts";

function statusBadge(watch: TaskWatchDetailView) {
  switch (watch.status) {
    case "woken":
      return { label: uiText("watchStatusWoken"), tone: "green" as const };
    case "timed_out":
      return { label: uiText("watchStatusTimedOut"), tone: "warning" as const };
    case "failed":
      return { label: uiText("watchStatusFailed"), tone: "red" as const };
    case "cancelled":
      return { label: uiText("watchStatusCancelled"), tone: "muted" as const };
    default:
      return undefined;
  }
}

function formatStamp(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

/**
 * External wait (`wait_external`) detail on a task's page.
 * Collapsed by default to one sharp row (status square/dot, phase, optional CI link,
 * expand toggle, and cancel-wait button while active); expanding reveals summary,
 * check/expiry timestamps, state trail, latest probe/effects, and handoff.
 */
export function TaskWatchPanel(props: {
  item: BoardTaskDetail;
  state: TaskDetailState;
  compact?: boolean;
}) {
  const c = colors();
  const expanded = signal(false);
  const watch = () => props.item.watchDetail;
  const isActive = () => watch()?.status === "active";
  const badge = () => (watch() ? statusBadge(watch()!) : undefined);

  return (
    <If when={watch()}>
      {(current) => {
        const labelText = () =>
          uiText("taskExternalWait", { phase: externalWaitPhase(current()) });
        const link = () => current().link ?? null;
        const linkLabel = () => link()?.label.trim() || uiText("watchViewCi");

        return (
          <View
            testID="legacy-task-watch-panel"
            style={{
              borderWidth: border.hair,
              borderColor: c().border,
              backgroundColor: c().surface,
            }}
          >
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                paddingVertical: space[8],
                paddingHorizontal: space[12],
              }}
            >
              <View
                testID="legacy-task-watch-toggle"
                role="button"
                accessibilityLabel={labelText()}
                accessibilityState={{ expanded: expanded() }}
                onPress={() => expanded.update((open) => !open)}
                hoverStyle={
                  canHover ? { backgroundColor: c().selected } : undefined
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[8],
                  flex: 1,
                  minWidth: 0,
                  cursor: "pointer",
                }}
              >
                <If
                  when={isActive()}
                  else={
                    <StatusDot
                      color={
                        current().status === "failed"
                          ? c().red
                          : current().status === "timed_out"
                            ? c().warning
                            : current().status === "woken"
                              ? c().green
                              : c().muted
                      }
                    />
                  }
                >
                  <View
                    accessibilityElementsHidden
                    style={{
                      width: dotSize,
                      height: dotSize,
                      borderWidth: border.hair,
                      borderColor: c().blue,
                      flexShrink: 0,
                    }}
                  />
                </If>
                <Label
                  variant="small"
                  weight={weight.strong}
                  tone={isActive() ? "blue" : "ink"}
                  lines={1}
                  style={{ flexShrink: 1 }}
                >
                  {labelText()}
                </Label>
                <If when={badge()}>
                  {(b) => (
                    <Label variant="caption" tone={b().tone}>
                      {b().label}
                    </Label>
                  )}
                </If>
                <View
                  style={{
                    flexShrink: 0,
                    transform: [{ rotate: expanded() ? "90deg" : "0deg" }],
                    ...(reduceMotion()
                      ? {}
                      : {
                          transitionProperty: "transform",
                          transitionDuration: 140,
                          transitionTimingFunction:
                            "cubic-bezier(0.23, 1, 0.32, 1)",
                        }),
                  }}
                >
                  <Icon name="right" size={icon.sm} tone="muted" />
                </View>
              </View>

              <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                <If when={link()}>
                  {(currentLink) => (
                    <Button
                      testID="legacy-task-watch-link"
                      label={`${linkLabel()} ↗`}
                      onPress={() =>
                        void openExternalLink(currentLink().url).catch(
                          () => undefined,
                        )
                      }
                    />
                  )}
                </If>
                <If when={isActive()}>
                  <Button
                    testID="legacy-task-watch-cancel"
                    label={uiText("cancelWait")}
                    disabled={props.state.submitting()}
                    onPress={() => props.state.cancelWatch()}
                  />
                </If>
              </View>
            </View>

            <If when={expanded()}>
              <View
                testID="legacy-task-watch-details"
                style={{
                  borderTopWidth: border.hair,
                  borderColor: c().border,
                  backgroundColor: c().canvas,
                  paddingVertical: props.compact ? space[8] : space[12],
                  paddingHorizontal: space[12],
                  gap: space[8],
                }}
              >
                <Label variant="small">{current().summary}</Label>

                <If when={isActive()}>
                  <View style={{ gap: space[4] }}>
                    <Label variant="caption" tone="muted">
                      {`${uiText("watchNextCheck", {
                        time: watchFutureTime(current().nextCheckAt),
                      })} · ${uiText("watchExpires", {
                        time: watchFutureTime(current().expiresAt, true),
                      })}`}
                    </Label>
                    <If when={current().consecutiveFailures > 0}>
                      <Label variant="caption" tone="red">
                        {uiText("watchFailures", {
                          count: current().consecutiveFailures,
                        })}
                      </Label>
                    </If>
                  </View>
                </If>

                <If when={current().lastError}>
                  {(err) => (
                    <Label
                      variant="caption"
                      tone={current().consecutiveFailures > 0 ? "red" : "muted"}
                    >
                      {err()}
                    </Label>
                  )}
                </If>

                <View style={{ gap: space[2] }}>
                  <Label variant="caption" tone="muted" weight={weight.strong}>
                    {uiText("watchStateTrail")}
                  </Label>
                  <Each of={current().history}>
                    {(move) => (
                      <Label variant="caption" tone="mutedInk">
                        {`${formatStamp(move().at)} · ${move().from} → ${move().to}${move().label ? ` (${move().label})` : ""}`}
                      </Label>
                    )}
                  </Each>
                  <Label variant="caption" tone="ink">
                    {`→ ${current().currentState}${current().phaseLabel ? ` (${current().phaseLabel})` : ""}`}
                  </Label>
                </View>

                <View style={{ gap: space[2] }}>
                  <Label variant="caption" tone="muted" weight={weight.strong}>
                    {uiText("watchLastProbe")}
                  </Label>
                  <If
                    when={
                      current().lastProbeSummary ||
                      current().lastEffects.length > 0
                    }
                    else={
                      <Label variant="caption" tone="muted">
                        {uiText("watchNoCheckYet")}
                      </Label>
                    }
                  >
                    <If when={current().lastProbeSummary}>
                      {(summary) => (
                        <Label variant="caption" tone="mutedInk">
                          {summary()}
                        </Label>
                      )}
                    </If>
                    <Each of={current().lastEffects}>
                      {(eff) => (
                        <Label
                          variant="caption"
                          tone={eff().status === "ok" ? "muted" : "red"}
                          lines={2}
                        >
                          {`${eff().name} · ${eff().status} · ${eff().ms}ms${eff().detail ? ` · ${eff().detail}` : ""}`}
                        </Label>
                      )}
                    </Each>
                  </If>
                </View>

                <If when={current().handoff.trim()}>
                  {(handoff) => (
                    <View style={{ gap: space[2] }}>
                      <Label
                        variant="caption"
                        tone="muted"
                        weight={weight.strong}
                      >
                        {uiText("watchHandoff")}
                      </Label>
                      <Label variant="caption" tone="mutedInk">
                        {handoff()}
                      </Label>
                    </View>
                  )}
                </If>
              </View>
            </If>
          </View>
        );
      }}
    </If>
  );
}
