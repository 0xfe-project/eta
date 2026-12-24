import type { RoutineSummary } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import { Overlay, signal, View } from "nsh";
import {
  Button,
  ChromeText,
  colors,
  focusRing,
  Icon,
  Label,
  row,
} from "../../components";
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
import { createDismissable } from "../../shared/dismissable";
import { routineModeBadgeLabel } from "../../shared/routines/automations";
import {
  scheduleLabel,
  triggerTargetLabel,
} from "../../shared/routines/schedule";
import { useRoutinePillActions } from "../../shared/routines/use-pill-actions";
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
  const c = colors();
  const open = signal(false);
  const actions = useRoutinePillActions();
  let pillRef: ViewRef | undefined;

  const anyRunning = () => props.routines.some(actions.isRunning);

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
        <ChromeText>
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
        </ChromeText>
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
                const running = () => actions.isRunning(item());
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
                          onChange={() => actions.toggle(item())}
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
                          onPress={() =>
                            actions.runNow(item(), props.captainOn)
                          }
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
                        <ChromeText>
                          <Label variant="caption" tone="ink">
                            {uiText("autoGroupPillOpen")}
                          </Label>
                          <Icon name="right" size={icon.sm} tone="muted" />
                        </ChromeText>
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
