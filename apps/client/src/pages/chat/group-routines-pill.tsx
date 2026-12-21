import type { RoutineSummary } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import { cleanup, Overlay, signal, View } from "nsh";
import { Button, colors, focusRing, Icon, Label, row } from "../../components";
import { showToast } from "../../components/toast";
import { ToggleSwitch } from "../../components/toggle-switch";
import {
  border,
  control,
  icon,
  layer,
  opacity,
  shadow,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { createDismissable } from "../../shared/dismissable";
import {
  routineIsRunning,
  routineModeBadgeLabel,
} from "../../shared/routines/automations";
import {
  scheduleLabel,
  triggerTargetLabel,
} from "../../shared/routines/schedule";
import { MonoKubaiIcon } from "../routines/mono-kubai-icon";

const popoverWidth = 312;
// design-value: keep anchored popover inside narrow phone viewports
const popoverMaxWidth = "92%";
const statusDotSize = 6;

function modeBadgeOfRoutine(routine: RoutineSummary) {
  if (routine.execution?.mode !== "script") return "prompt" as const;
  return "hybrid" as const;
}

function PopoverDismiss(props: { onDismiss: () => void }) {
  createDismissable({ onDismiss: props.onDismiss });
  return null;
}

/**
 * Sharp Minimalist group-routines header pill for Legacy Chat.
 * Strictly renders `null` (0px / zero DOM footprint) when the group has zero routines.
 */
export function GroupRoutinesPill(props: {
  routines: readonly RoutineSummary[];
  captainOn: boolean;
  onOpenRoutine: (routineId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const open = signal(false);
  const runningIds = signal<Record<string, boolean>>({});
  let pillRef: ViewRef | undefined;
  let unmounted = false;
  cleanup(() => {
    unmounted = true;
  });

  const anyRunning = () =>
    props.routines.some((item) => routineIsRunning(item, runningIds()));

  function toggleRoutine(item: RoutineSummary) {
    const nextEnabled = !item.enabled;
    void host
      .optimistic(item.id, { enabled: nextEnabled }, () =>
        host.call("routines", "update", {
          routineId: item.id,
          enabled: nextEnabled,
        }),
      )
      .catch((problem: unknown) => {
        if (unmounted) return;
        showToast({
          title: uiText("saveFailed"),
          body: problem instanceof Error ? problem.message : String(problem),
          tone: "red",
        });
      });
  }

  function runNow(item: RoutineSummary) {
    if (!props.captainOn || routineIsRunning(item, runningIds())) return;
    runningIds.set({ ...runningIds(), [item.id]: true });
    void host
      .call("routines", "run", { routineId: item.id })
      .catch((problem: unknown) => {
        if (unmounted) return;
        showToast({
          title: uiText("runFailed"),
          body: problem instanceof Error ? problem.message : String(problem),
          tone: "red",
        });
      })
      .finally(() => {
        if (unmounted) return;
        const next = { ...runningIds() };
        delete next[item.id];
        runningIds.set(next);
      });
  }

  return (
    <If when={props.routines.length > 0}>
      <View
        ref={(node) => {
          pillRef = node ?? undefined;
        }}
        testID="legacy-chat-routines-pill"
        role="button"
        focusable
        accessibilityLabel={`${uiText("autoGroupPillTitle")} (${props.routines.length})`}
        accessibilityState={{ expanded: open() }}
        onPress={() => open.set(!open())}
        hoverStyle={{ backgroundColor: c().selected }}
        activeStyle={{ opacity: opacity.hover }}
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          gap: space[4],
          height: control.sm,
          paddingHorizontal: space[8],
          borderWidth: border.hair,
          borderColor: c().border,
          borderRadius: 0,
          backgroundColor: open() ? c().selected : c().canvas,
          flexShrink: 0,
          cursor: "pointer",
        }}
      >
        <MonoKubaiIcon name="workflow" size={icon.sm} tone="ink" />
        <Label variant="caption" tone="ink" weight={weight.strong}>
          {String(props.routines.length)}
        </Label>
        <If when={anyRunning()}>
          <View
            testID="legacy-chat-routines-running-dot"
            style={{
              width: statusDotSize,
              height: statusDotSize,
              borderRadius: statusDotSize,
              backgroundColor: c().green,
              flexShrink: 0,
            }}
          />
        </If>
      </View>

      <If when={open() && pillRef}>
        <Overlay
          anchor={pillRef!}
          placement="bottom"
          align="end"
          offset={space[4]}
          style={{ zIndex: layer.modal }}
        >
          <PopoverDismiss onDismiss={() => open.set(false)} />
          <View
            testID="legacy-chat-routines-popover"
            style={{
              width: popoverWidth,
              maxWidth: popoverMaxWidth,
              backgroundColor: c().canvas,
              borderWidth: border.hair,
              borderColor: c().border,
              borderRadius: 0,
              boxShadow: [shadow.float],
              overflow: "hidden",
            }}
          >
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                borderBottomWidth: border.hair,
                borderColor: c().border,
              }}
            >
              <View style={{ ...row, gap: space[8], minWidth: 0 }}>
                <MonoKubaiIcon name="workflow" size={icon.sm} tone="muted" />
                <Label variant="small" weight={weight.strong}>
                  {uiText("autoGroupPillTitle")}
                </Label>
              </View>
              <Label variant="caption" tone="muted">
                {String(props.routines.length)}
              </Label>
            </View>

            <Each of={props.routines} key={(item) => item.id}>
              {(item, idx) => {
                const running = () => routineIsRunning(item(), runningIds());
                const whenText = () =>
                  scheduleLabel(item().schedule) ||
                  (item().trigger ? triggerTargetLabel(item().trigger!) : "") ||
                  routineModeBadgeLabel(modeBadgeOfRoutine(item()));
                return (
                  <View
                    testID={`legacy-chat-routine-item-${item().id}`}
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      gap: space[8],
                      borderTopWidth: idx() > 0 ? border.hair : 0,
                      borderColor: c().border,
                    }}
                  >
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: space[8],
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <View style={{ ...row, gap: space[4], minWidth: 0 }}>
                          <If when={running()}>
                            <View
                              style={{
                                width: statusDotSize,
                                height: statusDotSize,
                                borderRadius: statusDotSize,
                                backgroundColor: c().green,
                                flexShrink: 0,
                              }}
                            />
                          </If>
                          <Label
                            variant="small"
                            weight={weight.strong}
                            lines={1}
                            style={{ flexShrink: 1, minWidth: 0 }}
                          >
                            {item().name}
                          </Label>
                        </View>
                        <Label variant="caption" tone="muted" lines={1}>
                          {whenText()}
                        </Label>
                      </View>
                      <View testID={`legacy-chat-routine-toggle-${item().id}`}>
                        <ToggleSwitch
                          checked={item().enabled}
                          label={item().name}
                          onChange={() => toggleRoutine(item())}
                        />
                      </View>
                    </View>

                    <View
                      style={{
                        ...row,
                        justifyContent: "flex-end",
                        gap: space[8],
                      }}
                    >
                      <View testID={`legacy-chat-routine-run-${item().id}`}>
                        <Button
                          label={uiText("autoGroupPillRunNow")}
                          size={control.sm}
                          disabled={!props.captainOn || running()}
                          busy={running()}
                          onPress={() => runNow(item())}
                        />
                      </View>
                      <View
                        testID={`legacy-chat-routine-open-${item().id}`}
                        role="button"
                        focusable
                        accessibilityLabel={uiText("autoGroupPillOpen")}
                        onPress={() => {
                          open.set(false);
                          props.onOpenRoutine(item().id);
                        }}
                        hoverStyle={{ backgroundColor: c().selected }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          gap: space[4],
                          height: control.sm,
                          paddingHorizontal: space[8],
                          borderWidth: border.hair,
                          borderColor: c().border,
                          borderRadius: 0,
                          cursor: "pointer",
                        }}
                      >
                        <Label variant="caption" tone="ink">
                          {uiText("autoGroupPillOpen")}
                        </Label>
                        <Icon name="right" size={icon.sm} tone="muted" />
                      </View>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        </Overlay>
      </If>
    </If>
  );
}
