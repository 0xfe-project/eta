import type { RoutineSummary } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type { RoutineDeepLink } from "../../../shared/inbox-items";
import { cleanup, Overlay, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { createDismissable } from "../../../shared/dismissable";
import { shortenHomePath } from "../../../shared/path-format";
import { canHover } from "../../../shared/pointer";
import {
  routineIsRunning,
  routineModeBadgeLabel,
} from "../../../shared/routines/automations";
import {
  scheduleLabel,
  triggerTargetLabel,
} from "../../../shared/routines/schedule";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { showToast } from "../../../shared/toast-store";
import {
  avatar,
  border,
  control,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  nextHintTooltip,
  NextText,
  WinkfoldAvatar,
} from "../../ui";
import { AutoButton, TogglePill } from "../automations/automations-controls";

// design-value: concept v73 .main-head height is 44px
const headerHeight = 44;
const pathChipMaxWidth = 280;
const routinesPopoverWidth = 316;
// design-value: keep anchored popover inside narrow phone viewports
const routinesPopoverMaxWidth = "92%";
const runningDotSize = 6;

function modeBadgeOfRoutine(routine: RoutineSummary) {
  return routine.execution?.mode === "script"
    ? ("hybrid" as const)
    : ("prompt" as const);
}

function RoutinesPopoverDismiss(props: { onDismiss: () => void }) {
  createDismissable({ onDismiss: props.onDismiss });
  return null;
}

/**
 * Single clean desktop chat header: chat title + optional shortened project path chip
 * (hidden in Captain conversations; machine chip removed across all conversations),
 * plus an optional right-sidebar collapse/expand toggle button.
 */
export function NextChatHeader(props: {
  title: string;
  projectPath?: string;
  isCaptain?: boolean;
  memberIds?: readonly string[];
  groupRoutines?: readonly RoutineSummary[];
  captainOn?: boolean;
  onOpenRoutines?: (target?: RoutineDeepLink) => void;
  phone?: boolean;
  onBack?: () => void;
  rightSidebarOpen?: boolean;
  onToggleRightSidebar?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const toggleHovered = signal(false);
  const routinesOpen = signal(false);
  const runningIds = signal<Record<string, boolean>>({});
  let routinesPillRef: ViewRef | undefined;
  let unmounted = false;
  cleanup(() => {
    unmounted = true;
  });

  const visibleRoutines = () =>
    props.isCaptain ? [] : (props.groupRoutines ?? []);
  const anyRoutineRunning = () =>
    visibleRoutines().some((item) => routineIsRunning(item, runningIds()));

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

  function runRoutineNow(item: RoutineSummary) {
    if (props.captainOn === false || routineIsRunning(item, runningIds())) {
      return;
    }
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

  const displayPath = () => {
    if (props.phone || props.isCaptain || !props.projectPath) return undefined;
    const shortened = shortenHomePath(props.projectPath.trim());
    return shortened || undefined;
  };
  const headerMemberIds = () => (props.memberIds ?? []).slice(0, 3);

  const toggleLabel = () =>
    uiText(props.rightSidebarOpen ? "hidePanel" : "showPanel");

  return (
    <View
      testID="next-chat-header"
      desktop={{ windowDrag: true }}
      style={{
        ...row,
        justifyContent: "space-between",
        height: props.phone ? control.touch : headerHeight,
        paddingHorizontal: props.phone ? space[8] : space[20],
        gap: space[8],
        flexShrink: 0,
        backgroundColor: c().canvas,
      }}
    >
      <View style={{ ...row, gap: space[4], minWidth: 0, flex: 1 }}>
        <If when={props.onBack}>
          <View
            testID="next-chat-back-btn"
            role="button"
            focusable
            accessibilityLabel={uiText("back")}
            onPress={() => props.onBack?.()}
            hoverStyle={
              canHover ? { backgroundColor: el().cardHover } : undefined
            }
            activeStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.touch,
              height: control.touch,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="back" sm />
          </View>
        </If>
        <If when={props.phone}>
          <View
            testID="next-chat-header-avatars"
            style={{ ...row, flexShrink: 0, marginRight: space[4] }}
          >
            <If
              when={props.isCaptain}
              else={
                <If when={headerMemberIds().length > 0}>
                  <If
                    when={headerMemberIds().length > 1}
                    else={
                      <WinkfoldAvatar
                        id={headerMemberIds()[0]!}
                        size={avatar.md}
                      />
                    }
                  >
                    <Each of={headerMemberIds()} key={(id) => id}>
                      {(id, idx) => (
                        <View
                          style={{
                            marginLeft: idx() > 0 ? -space[8] : 0,
                            borderWidth: border.thick,
                            borderColor: c().canvas,
                            borderRadius: radius.pill,
                            backgroundColor: c().canvas,
                          }}
                        >
                          <WinkfoldAvatar id={id()} size={avatar.md} />
                        </View>
                      )}
                    </Each>
                  </If>
                </If>
              }
            >
              <CaptainBloomAvatar size={avatar.md} />
            </If>
          </View>
        </If>
        <NextText
          variant="body"
          weight={weight.bold}
          tracking="tight"
          lines={1}
          style={{ flexShrink: 1, minWidth: 0 }}
        >
          {props.title}
        </NextText>

        <If when={displayPath()}>
          {(path) => (
            <View
              testID="next-chat-header-path"
              style={{
                ...row,
                gap: space[4],
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.sm,
                ...el().surfaceStyle,
                maxWidth: pathChipMaxWidth,
                minWidth: 0,
                flexShrink: 1,
                overflow: "hidden",
              }}
            >
              <KubaiIcon name="folder" sm />
              <NextText
                variant="caption"
                tone="mutedInk"
                mono
                lines={1}
                style={{ flexShrink: 1, minWidth: 0 }}
              >
                {path()}
              </NextText>
            </View>
          )}
        </If>
      </View>

      <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
        <If when={visibleRoutines().length > 0}>
          <View
            ref={(node) => {
              routinesPillRef = node ?? undefined;
            }}
            testID="next-chat-routines-pill"
            role="button"
            focusable
            accessibilityLabel={`${uiText("autoGroupPillTitle")} (${visibleRoutines().length})`}
            accessibilityState={{ expanded: routinesOpen() }}
            tooltip={nextHintTooltip(uiText("autoGroupPillTitle"), {
              placement: "bottom",
              align: "end",
            })}
            onPress={() => routinesOpen.set(!routinesOpen())}
            hoverStyle={
              canHover ? { backgroundColor: el().cardHover } : undefined
            }
            activeStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              height: props.phone ? control.md : control.sm + space[4],
              paddingHorizontal: space[8],
              borderRadius: radius.pill,
              ...el().cardStyle,
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="workflow" sm />
            <NextText
              variant="caption"
              tone="ink"
              weight={weight.strong}
              mono
              tabular
            >
              {String(visibleRoutines().length)}
            </NextText>
            <If when={anyRoutineRunning()}>
              <View
                testID="next-chat-routines-running-dot"
                style={{
                  width: runningDotSize,
                  height: runningDotSize,
                  borderRadius: radius.pill,
                  backgroundColor: c().green,
                  flexShrink: 0,
                }}
              />
            </If>
          </View>

          <If when={routinesOpen() && routinesPillRef}>
            <Overlay
              anchor={routinesPillRef!}
              placement="bottom"
              align="end"
              offset={space[4]}
              style={{ zIndex: layer.modal }}
            >
              <RoutinesPopoverDismiss
                onDismiss={() => routinesOpen.set(false)}
              />
              <View
                testID="next-chat-routines-popover"
                style={{
                  width: routinesPopoverWidth,
                  maxWidth: routinesPopoverMaxWidth,
                  borderRadius: radius.lg,
                  ...el().popoverStyle,
                  boxShadow: [...el().shadow.float],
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
                    <KubaiIcon name="workflow" sm />
                    <NextText variant="small" tone="ink" weight={weight.strong}>
                      {uiText("autoGroupPillTitle")}
                    </NextText>
                  </View>
                  <NextText variant="caption" tone="muted" mono tabular>
                    {String(visibleRoutines().length)}
                  </NextText>
                </View>

                <Each of={visibleRoutines()} key={(item) => item.id}>
                  {(item, idx) => {
                    const running = () =>
                      routineIsRunning(item(), runningIds());
                    const whenText = () =>
                      scheduleLabel(item().schedule) ||
                      (item().trigger
                        ? triggerTargetLabel(item().trigger!)
                        : "") ||
                      routineModeBadgeLabel(modeBadgeOfRoutine(item()));
                    return (
                      <View
                        testID={`next-chat-routine-item-${item().id}`}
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
                            <View
                              style={{ ...row, gap: space[4], minWidth: 0 }}
                            >
                              <If when={running()}>
                                <View
                                  style={{
                                    width: runningDotSize,
                                    height: runningDotSize,
                                    borderRadius: radius.pill,
                                    backgroundColor: c().green,
                                    flexShrink: 0,
                                  }}
                                />
                              </If>
                              <NextText
                                variant="small"
                                tone="ink"
                                weight={weight.strong}
                                lines={1}
                                style={{ flexShrink: 1, minWidth: 0 }}
                              >
                                {item().name}
                              </NextText>
                            </View>
                            <NextText variant="caption" tone="muted" lines={1}>
                              {whenText()}
                            </NextText>
                          </View>
                          <TogglePill
                            testID={`next-chat-routine-toggle-${item().id}`}
                            on={item().enabled}
                            label={item().name}
                            onToggle={() => toggleRoutine(item())}
                          />
                        </View>

                        <View
                          style={{
                            ...row,
                            justifyContent: "flex-end",
                            gap: space[8],
                          }}
                        >
                          <AutoButton
                            testID={`next-chat-routine-run-${item().id}`}
                            label={uiText("autoGroupPillRunNow")}
                            variant="secondary"
                            compact
                            disabled={props.captainOn === false || running()}
                            onPress={() => runRoutineNow(item())}
                          />
                          <AutoButton
                            testID={`next-chat-routine-open-${item().id}`}
                            label={uiText("autoGroupPillOpen")}
                            variant="quiet"
                            compact
                            onPress={() => {
                              routinesOpen.set(false);
                              props.onOpenRoutines?.({ routineId: item().id });
                            }}
                          />
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </Overlay>
          </If>
        </If>

        <If when={props.onToggleRightSidebar}>
          <View
            testID="next-chat-rail-toggle"
            role="button"
            accessibilityLabel={toggleLabel()}
            accessibilityState={{ expanded: Boolean(props.rightSidebarOpen) }}
            tooltip={nextHintTooltip(toggleLabel(), {
              placement: "bottom",
              align: "end",
            })}
            onPress={() => props.onToggleRightSidebar?.()}
            onMouseEnter={() => toggleHovered.set(canHover)}
            onMouseLeave={() => toggleHovered.set(false)}
            hoverStyle={
              canHover ? { backgroundColor: el().cardHover } : undefined
            }
            activeStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: props.phone ? control.touch : control.md,
              height: props.phone ? control.touch : control.md,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              ...el().cardGhostStyle,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="panel" sm hovered={toggleHovered()} />
          </View>
        </If>
      </View>
    </View>
  );
}
