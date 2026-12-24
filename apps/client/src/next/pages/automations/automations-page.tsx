import type { RoutinesStatus, RoutineSummary } from "@eta/client-contracts";
import type { RoutineDeepLink } from "../../../shared/inbox-items";
import type { StarterRecipe } from "../../../shared/routines/recipes";
import { cleanup, Clipboard, effect, signal, View, windowSize } from "nsh";
import { captainApi } from "../../../api/domains/captain";
import { routinesApi } from "../../../api/domains/routines";
import { useSubmit } from "../../../api/use-submit";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { problemText } from "../../../services/problem-text";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { createLeavingSnapshot } from "../../../shared/push-transition";
import {
  CAPTAIN_SUPERVISOR_SETTING_KEY,
  captainOffReasonText,
  formatRunStamp,
  partitionRoutines,
  routineHasFailure,
  routineIsRunning,
  routineNextStatus,
  routineScheduleSummary,
  routineTriggerHasError,
  runHeadline,
} from "../../../shared/routines/automations";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import { showToast } from "../../../shared/toast-store";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextCardSkeleton,
  NextChromeText,
  NextEmptyState,
  NextPopover,
  NextScroll,
  NextStatusBanner,
  NextText,
  SegControl,
} from "../../ui";
import { PushStack } from "../../ui/push-stack";
import {
  AutoButton,
  AutoIconButton,
  StatusDot,
  TogglePill,
  triggerGlyphName,
  UnreadSquareDot,
} from "./automations-controls";
import { RuleConfigView } from "./rule-config-view";
import { RuleReportView } from "./rule-report-view";
import { RunsFeedView } from "./runs-feed-view";
import { StarterRecipes } from "./starter-recipes";

type ListTab = "rules" | "runs";
type DocTab = "report" | "config";
type PageMode =
  | { kind: "list" }
  | { kind: "rule"; routineId: string; tab: DocTab; runId?: string }
  | { kind: "create"; recipe?: StarterRecipe };

const headerHeight = 44;
// design-value: Prototype v5 .list-wrap max-width is 760px
const listMaxWidth = 760;
// design-value: Prototype v5 hides breadcrumb title and toggle label below 768px
const phoneChromeCollapseWidth = 768;
const ruleRowMinHeight = 48;
const needsYouRowMinHeight = 44;
const pausedOpacity = 0.7;
const moreMenuMinWidth = 168;

function rowStatusReadout(
  routine: RoutineSummary,
  running: boolean,
): {
  dot: "green" | "blue" | "red" | "strong";
  text: string;
  tone: "muted" | "blue" | "red";
} {
  const latest = routine.runs[0];
  const triggerError = routineTriggerHasError(routine);
  const nextStatus = routineNextStatus(routine);

  if (running) {
    return {
      dot: "blue",
      text: uiText("autoRunningPill"),
      tone: "blue",
    };
  }
  if (triggerError) {
    return {
      dot: "red",
      text: nextStatus?.text ?? uiText("autoTriggerErrorPill"),
      tone: "red",
    };
  }
  if (latest?.status === "failed") {
    return {
      dot: "red",
      text: `${uiText("autoFailedPill")} · ${formatRunStamp(latest.startedAt)}`,
      tone: "red",
    };
  }
  const last = latest ? formatRunStamp(latest.startedAt) : "—";
  const next = nextStatus?.text;
  return {
    dot: latest ? "green" : "strong",
    text: next ? `${last} · ${next}` : last,
    tone: "muted",
  };
}

function RuleRow(props: {
  routine: RoutineSummary;
  isFirst: boolean;
  selected?: boolean;
  captainOn: boolean;
  canUpdate: boolean;
  canRun: boolean;
  canDelete: boolean;
  running: boolean;
  phone?: boolean;
  onOpenReport: () => void;
  onOpenConfig: () => void;
  onToggle: () => void;
  onRunNow: () => void;
  onStop: () => void;
  onDelete: () => void;
  onCopyWebhook: () => void;
}) {
  const c = colors();
  const hovered = signal(false);
  const focused = signal(false);
  const menuOpen = signal(false);
  const unread = () =>
    props.routine.unseenReports > 0 || props.routine.unseenFailures > 0;
  const failed = () => routineHasFailure(props.routine);
  const readout = () => rowStatusReadout(props.routine, props.running);
  const isRunDisabled = () =>
    !props.captainOn || !props.canRun || props.running;
  const actionsVisible = () =>
    hovered() ||
    focused() ||
    menuOpen() ||
    props.running ||
    Boolean(props.phone);

  const dutyNotice = () => {
    const entry = props.routine.trigger ?? null;
    if (!entry) return null;
    const fallback = entry.fallbackReason ?? null;
    const error =
      entry.status === "error" && entry.lastError ? entry.lastError : null;
    if (!fallback && !error) return null;
    return { fallback, error };
  };

  return (
    <View
      testID={`next-auto-row-${props.routine.id}`}
      role="button"
      accessibilityLabel={props.routine.name}
      onPress={props.onOpenReport}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      hoverStyle={{ backgroundColor: c().selectedSoft }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        borderTopWidth: props.isFirst ? 0 : border.hair,
        borderTopColor: c().border,
        backgroundColor: props.selected ? c().selectedSoft : "transparent",
        cursor: "pointer",
      }}
    >
      <NextChromeText>
        <If
          when={props.phone}
          else={
            <View
              style={{
                ...row,
                minHeight: ruleRowMinHeight,
                paddingHorizontal: space[16],
                gap: space[12],
              }}
            >
              {/* Zone 1: Leading 16px trigger glyph */}
              <KubaiIcon name={triggerGlyphName(props.routine)} tone="muted" />

              {/* Zone 2: Title + concise trigger sentence */}
              <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                <View style={{ ...row, gap: space[4], minWidth: 0 }}>
                  <NextText
                    variant="small"
                    tone="ink"
                    weight={weight.strong}
                    lines={1}
                  >
                    {props.routine.name}
                  </NextText>
                  <If
                    when={!props.running && props.routine.enabled && unread()}
                  >
                    <UnreadSquareDot tone={failed() ? "red" : "blue"} />
                  </If>
                  <NextText variant="caption" tone="faint" lines={1}>
                    ·
                  </NextText>
                  <NextText
                    variant="small"
                    tone="muted"
                    lines={1}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    {routineScheduleSummary(props.routine)}
                  </NextText>
                </View>
              </View>

              {/* Zone 3: Tabular Last · Next (colored only on anomalies) */}
              <View
                style={{
                  ...row,
                  gap: space[8],
                  flexShrink: 0,
                }}
              >
                <StatusDot tone={readout().dot} />
                <NextText
                  variant="caption"
                  tone={readout().tone}
                  mono
                  tabular
                  lines={1}
                >
                  {readout().text}
                </NextText>
              </View>

              {/* Zone 4: Hover/focus-revealed actions (0px reflow) */}
              <View
                style={{
                  ...row,
                  gap: space[2],
                  flexShrink: 0,
                  opacity: actionsVisible() ? 1 : 0,
                }}
              >
                <AutoIconButton
                  testID={
                    props.running
                      ? `next-auto-stop-${props.routine.id}`
                      : `next-auto-run-${props.routine.id}`
                  }
                  icon={props.running ? "stop" : "play"}
                  label={
                    props.running ? uiText("autoStopRun") : uiText("autoRunNow")
                  }
                  onPress={() => {
                    if (props.running) props.onStop();
                    else if (!isRunDisabled()) props.onRunNow();
                  }}
                />
                <AutoIconButton
                  testID={`next-auto-settings-${props.routine.id}`}
                  icon="settings"
                  label={uiText("autoRuleSettings")}
                  onPress={props.onOpenConfig}
                />
                <NextPopover
                  open={menuOpen()}
                  onOpenChange={(next) => menuOpen.set(next)}
                  onClose={() => menuOpen.set(false)}
                  align="end"
                  trigger={
                    <AutoIconButton
                      testID={`next-auto-more-${props.routine.id}`}
                      icon="more"
                      label={uiText("autoMoreActions")}
                      onPress={() => menuOpen.set(!menuOpen())}
                    />
                  }
                >
                  <View
                    style={{
                      minWidth: moreMenuMinWidth,
                      gap: space[2],
                      padding: space[4],
                    }}
                  >
                    <View
                      testID={`next-auto-toggle-${props.routine.id}`}
                      role="menuitem"
                      accessibilityLabel={
                        props.routine.enabled
                          ? uiText("pause")
                          : uiText("resume")
                      }
                      onPress={() => {
                        menuOpen.set(false);
                        if (props.canUpdate) props.onToggle();
                      }}
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        opacity: props.canUpdate ? 1 : opacity.disabled,
                        cursor: props.canUpdate ? "pointer" : "default",
                      }}
                    >
                      <NextText variant="small" tone="ink">
                        {props.routine.enabled
                          ? uiText("pause")
                          : uiText("resume")}
                      </NextText>
                    </View>
                    <If when={props.routine.trigger?.provider === "webhook"}>
                      <View
                        role="menuitem"
                        accessibilityLabel={uiText("autoCopyWebhookUrl")}
                        onPress={() => {
                          menuOpen.set(false);
                          props.onCopyWebhook();
                        }}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        style={{
                          ...row,
                          height: control.md,
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="small" tone="ink">
                          {uiText("autoCopyWebhookUrl")}
                        </NextText>
                      </View>
                    </If>
                    <If when={props.canDelete}>
                      <View
                        role="menuitem"
                        accessibilityLabel={uiText("autoDeleteShort")}
                        onPress={() => {
                          menuOpen.set(false);
                          props.onDelete();
                        }}
                        hoverStyle={{ backgroundColor: c().redFill }}
                        style={{
                          ...row,
                          height: control.md,
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="small" tone="red">
                          {uiText("autoDeleteShort")}
                        </NextText>
                      </View>
                    </If>
                  </View>
                </NextPopover>
              </View>
            </View>
          }
        >
          {/* Mobile stacked row */}
          <View
            style={{
              paddingVertical: space[12],
              paddingHorizontal: space[12],
              gap: space[8],
            }}
          >
            <View
              style={{ ...row, justifyContent: "space-between", gap: space[8] }}
            >
              <View style={{ ...row, flex: 1, minWidth: 0, gap: space[8] }}>
                <KubaiIcon
                  name={triggerGlyphName(props.routine)}
                  sm
                  tone="muted"
                />
                <NextText
                  variant="small"
                  tone="ink"
                  weight={weight.strong}
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {props.routine.name}
                </NextText>
                <If when={!props.running && props.routine.enabled && unread()}>
                  <UnreadSquareDot tone={failed() ? "red" : "blue"} />
                </If>
              </View>
              <View style={{ ...row, gap: space[2], flexShrink: 0 }}>
                <AutoIconButton
                  testID={
                    props.running
                      ? `next-auto-stop-${props.routine.id}`
                      : `next-auto-run-${props.routine.id}`
                  }
                  icon={props.running ? "stop" : "play"}
                  label={
                    props.running ? uiText("autoStopRun") : uiText("autoRunNow")
                  }
                  onPress={() => {
                    if (props.running) props.onStop();
                    else if (!isRunDisabled()) props.onRunNow();
                  }}
                />
                <AutoIconButton
                  testID={`next-auto-settings-${props.routine.id}`}
                  icon="settings"
                  label={uiText("autoRuleSettings")}
                  onPress={props.onOpenConfig}
                />
              </View>
            </View>
            <View
              style={{ ...row, justifyContent: "space-between", gap: space[8] }}
            >
              <NextText
                variant="caption"
                tone="muted"
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {routineScheduleSummary(props.routine)}
              </NextText>
              <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                <StatusDot tone={readout().dot} />
                <NextText variant="caption" tone={readout().tone} mono tabular>
                  {readout().text}
                </NextText>
              </View>
            </View>
          </View>
        </If>

        {/* Anomaly-only second line */}
        <If when={dutyNotice()}>
          {(notice) => (
            <View
              testID={`next-auto-notice-${props.routine.id}`}
              style={{
                gap: space[2],
                paddingHorizontal: props.phone ? space[12] : space[40],
                paddingBottom: space[8],
              }}
            >
              <If when={notice().fallback}>
                {(reason) => (
                  <NextText variant="caption" tone="warningInk" lines={2}>
                    {uiText("triggerFallbackNotice", { reason: reason() })}
                  </NextText>
                )}
              </If>
              <If when={notice().error}>
                {(err) => (
                  <NextText variant="caption" tone="red" lines={2}>
                    {err()}
                  </NextText>
                )}
              </If>
            </View>
          )}
        </If>
      </NextChromeText>
    </View>
  );
}

export function AutomationsPage(props: {
  initialTarget?: RoutineDeepLink;
  onConsumeTarget?: () => void;
  onOpenPlugins?: () => void;
  onOpenPluginSettings?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const compactDocHeader = () => windowSize().width < phoneChromeCollapseWidth;

  follow(() => "routines");
  const listLoad = useLoadState({ targets: () => ["routines"] });

  const routines = () => host.list<RoutineSummary>("routines");
  const status = () => host.section<RoutinesStatus>("routines", "status");
  const partitioned = () => partitionRoutines(routines());

  const listTab = signal<ListTab>("rules");
  const mode = signal<PageMode>({ kind: "list" });
  const pausedOpen = signal(false);
  const setEnabled = useSubmit(routinesApi.mutations.setEnabled, {
    errorPolicy: "inline",
    lock: "open",
  });
  const removal = useSubmit(routinesApi.mutations.remove, {
    errorPolicy: "inline",
    lock: "open",
  });
  const webhookUrl = useSubmit(routinesApi.mutations.webhookUrl, {
    errorPolicy: "inline",
    lock: "open",
  });
  const run = useSubmit(routinesApi.mutations.run, {
    errorPolicy: "banner",
    lock: "each",
    key: (vars) => vars.routineId,
  });
  const cancelRun = useSubmit(routinesApi.mutations.cancelRun, {
    errorPolicy: "inline",
    lock: "open",
  });
  const turnCaptainOn = useSubmit(captainApi.mutations.setSetting, {
    errorPolicy: "banner",
  });
  const actionError = signal("");
  const selectedRowIndex = signal(-1);

  const activeRule = (): RoutineSummary | null => {
    const m = mode();
    if (m.kind !== "rule") return null;
    return routines().find((item) => item.id === m.routineId) ?? null;
  };

  const captainOn = () => status()?.captainOn ?? true;
  const captainPaused = () => Boolean(status() && !status()?.captainOn);
  const canTurnCaptainOn = () =>
    status()?.reason === "supervisor_off" && host.can("captain.setSetting");
  const canCreate = () =>
    host.can("routines.create") || host.state().ops.length === 0;
  const canUpdate = () =>
    host.can("routines.update") || host.state().ops.length === 0;
  const canRunOp = () =>
    host.can("routines.run") || host.state().ops.length === 0;
  const canDelete = () =>
    host.can("routines.delete") || host.state().ops.length === 0;

  function backToList() {
    mode.set({ kind: "list" });
  }

  function openRule(
    routine: RoutineSummary,
    tab: DocTab = "report",
    runId?: string,
  ) {
    mode.set({ kind: "rule", routineId: routine.id, tab, runId });
    if (
      tab === "report" &&
      (routine.unseenReports > 0 || routine.unseenFailures > 0)
    ) {
      void host.action(() =>
        host.call("routines", "seen", { routineId: routine.id }),
      );
    }
  }

  function openCreate(recipe?: StarterRecipe) {
    mode.set({ kind: "create", ...(recipe ? { recipe } : {}) });
  }

  effect(() => {
    const target = props.initialTarget;
    if (!target) return;
    const match = routines().find((item) => item.id === target.routineId);
    if (!match) return;
    openRule(match, "report", target.runId);
    props.onConsumeTarget?.();
  });

  // Keyboard shortcuts (Esc back to list, ↑/↓/Enter/R/E/N in Rules list)
  effect(() => {
    const win = globalThis as unknown as {
      addEventListener?: (
        type: string,
        listener: (event: unknown) => void,
      ) => void;
      removeEventListener?: (
        type: string,
        listener: (event: unknown) => void,
      ) => void;
    };
    if (!win.addEventListener || !win.removeEventListener) return;
    const onKeyDown = (raw: unknown) => {
      const event = raw as {
        key?: string;
        isComposing?: boolean;
        metaKey?: boolean;
        ctrlKey?: boolean;
        altKey?: boolean;
        preventDefault?: () => void;
        target?: { tagName?: string; isContentEditable?: boolean } | null;
      };
      if (event.isComposing) return;
      const tag = event.target?.tagName?.toLowerCase();
      const editingText =
        tag === "input" ||
        tag === "textarea" ||
        Boolean(event.target?.isContentEditable);

      if (event.key === "Escape") {
        if (mode().kind !== "list") {
          event.preventDefault?.();
          backToList();
        }
        return;
      }

      if (editingText || event.metaKey || event.ctrlKey || event.altKey) return;
      if (mode().kind !== "list") return;

      if (event.key === "n" || event.key === "N") {
        if (canCreate()) {
          event.preventDefault?.();
          openCreate();
        }
        return;
      }

      if (listTab() !== "rules") return;
      const rows = partitioned().active;
      if (rows.length === 0) return;

      if (event.key === "ArrowDown") {
        event.preventDefault?.();
        selectedRowIndex.set(Math.min(rows.length - 1, selectedRowIndex() + 1));
      } else if (event.key === "ArrowUp") {
        event.preventDefault?.();
        selectedRowIndex.set(Math.max(0, selectedRowIndex() - 1));
      } else if (event.key === "Enter" && selectedRowIndex() >= 0) {
        const chosen = rows[selectedRowIndex()];
        if (chosen) {
          event.preventDefault?.();
          openRule(chosen, "report");
        }
      } else if (
        (event.key === "r" || event.key === "R") &&
        selectedRowIndex() >= 0
      ) {
        const chosen = rows[selectedRowIndex()];
        if (chosen) {
          event.preventDefault?.();
          runNow(chosen);
        }
      } else if (
        (event.key === "e" || event.key === "E") &&
        selectedRowIndex() >= 0
      ) {
        const chosen = rows[selectedRowIndex()];
        if (chosen) {
          event.preventDefault?.();
          openRule(chosen, "config");
        }
      }
    };
    win.addEventListener("keydown", onKeyDown);
    cleanup(() => {
      win.removeEventListener?.("keydown", onKeyDown);
    });
  });

  function markRead(routine: RoutineSummary) {
    void host.action(() =>
      host.call("routines", "seen", { routineId: routine.id }),
    );
  }

  const showProblem = (error: unknown) => actionError.set(problemText(error));
  const isRunning = (routine: RoutineSummary) =>
    run.pending(routine.id) || routineIsRunning(routine);

  function toggleRoutine(routine: RoutineSummary) {
    if (!canUpdate()) return;
    actionError.set("");
    void setEnabled.run(
      { routineId: routine.id, enabled: !routine.enabled },
      { onError: showProblem },
    );
  }

  function deleteRoutineQuick(routine: RoutineSummary) {
    if (!canDelete()) return;
    actionError.set("");
    void removal.run(
      { routineId: routine.id },
      {
        onSuccess: () => {
          showToast({ title: uiText("autoRuleDeleted") });
          const m = mode();
          if (m.kind === "rule" && m.routineId === routine.id) {
            backToList();
          }
        },
        onError: showProblem,
      },
    );
  }

  function copyWebhookUrl(routine: RoutineSummary) {
    void webhookUrl.run(
      { routineId: routine.id },
      {
        onSuccess: async (info) => {
          if (!info?.path) return;
          try {
            const origin = host.address()?.origin ?? "";
            await Clipboard.writeText(`${origin}${info.path}`);
            showToast({ title: uiText("copied") });
          } catch (error) {
            showProblem(error);
          }
        },
        onError: showProblem,
      },
    );
  }

  function runNow(routine: RoutineSummary) {
    if (!captainOn() || !canRunOp() || isRunning(routine)) return;
    actionError.set("");
    void run.run(
      { routineId: routine.id },
      {
        onSuccess: (result) => {
          if (result?.run?.id) openRule(routine, "report", result.run.id);
        },
      },
    );
  }

  function stopRun(routine: RoutineSummary) {
    const active = routine.runs.find((item) => item.status === "running");
    actionError.set("");
    void cancelRun.run(
      {
        routineId: routine.id,
        ...(active ? { runId: active.id } : {}),
      },
      { onError: showProblem },
    );
  }

  function enableCaptain() {
    if (turnCaptainOn.pending()) return;
    actionError.set("");
    void turnCaptainOn.run({
      key: CAPTAIN_SUPERVISOR_SETTING_KEY,
      value: true,
    });
  }

  const inDocMode = () => mode().kind !== "list";
  const leavingDocMode = createLeavingSnapshot(() =>
    mode().kind !== "list" ? mode() : undefined,
  );
  const leavingRule = createLeavingSnapshot(() => activeRule() ?? undefined);

  const renderErrorBanner = () => (
    <If when={actionError()}>
      <View
        style={{
          width: "100%",
          maxWidth: listMaxWidth,
          marginBottom: space[16],
        }}
      >
        <NextStatusBanner
          testID="next-auto-error-banner"
          tone="danger"
          message={actionError()}
          trailing={
            <AutoIconButton
              icon="close"
              label={uiText("close")}
              onPress={() => actionError.set("")}
            />
          }
        />
      </View>
    </If>
  );

  const renderDocLayer = () => (
    <View style={{ ...grow, minWidth: 0, backgroundColor: c().canvas }}>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          height: headerHeight,
          paddingHorizontal: compactDocHeader() ? space[12] : space[20],
          gap: compactDocHeader() ? space[8] : space[12],
          flexShrink: 0,
        }}
      >
        <View style={{ ...row, gap: space[8], minWidth: 0, flex: 1 }}>
          <View
            testID="next-auto-breadcrumb-back"
            role="button"
            accessibilityLabel={uiText("autoTitle")}
            onPress={backToList}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              paddingHorizontal: space[4],
              paddingVertical: space[2],
              borderRadius: radius.md,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <NextChromeText>
              <KubaiIcon name="back" sm tone="muted" />
              <If
                when={!compactDocHeader() || leavingDocMode()?.kind !== "rule"}
              >
                <NextText variant="small" tone="muted" weight={weight.medium}>
                  {uiText("autoTitle")}
                </NextText>
              </If>
            </NextChromeText>
          </View>
          <If when={!compactDocHeader()}>
            <NextText variant="caption" tone="faint">
              /
            </NextText>
            <NextText
              variant="body"
              tone="ink"
              weight={weight.bold}
              tracking="tight"
              lines={1}
              style={{ minWidth: 0 }}
            >
              {leavingDocMode()?.kind === "create"
                ? uiText("autoNewRuleBreadcrumb")
                : (leavingRule()?.name ?? "")}
            </NextText>
          </If>
        </View>

        <If when={leavingDocMode()?.kind === "rule" ? leavingRule() : null}>
          {(rule) => {
            const isActiveRun = () => isRunning(rule());
            return (
              <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                <View style={{ ...row, gap: space[8] }}>
                  <TogglePill
                    testID="next-auto-doc-toggle"
                    on={rule().enabled}
                    disabled={!canUpdate()}
                    label={uiText("autoActiveSwitch")}
                    onToggle={() => toggleRoutine(rule())}
                  />
                  <If when={!compactDocHeader()}>
                    <NextText variant="caption" tone="muted">
                      {uiText("autoActiveSwitch")}
                    </NextText>
                  </If>
                </View>

                <If
                  when={isActiveRun()}
                  else={
                    <AutoButton
                      testID="next-auto-doc-run-btn"
                      label={uiText("autoRunNow")}
                      icon="play"
                      variant="secondary"
                      compact
                      disabled={!captainOn() || !canRunOp()}
                      onPress={() => runNow(rule())}
                    />
                  }
                >
                  <AutoButton
                    testID="next-auto-doc-stop-btn"
                    label={uiText("autoStopRun")}
                    icon="stop"
                    variant="secondary"
                    compact
                    onPress={() => stopRun(rule())}
                  />
                </If>

                <SegControl<DocTab>
                  testID="next-auto-doc-tabs"
                  value={
                    leavingDocMode()?.kind === "rule"
                      ? (leavingDocMode() as { kind: "rule"; tab: DocTab }).tab
                      : "report"
                  }
                  options={[
                    { value: "report", label: uiText("autoTabReport") },
                    { value: "config", label: uiText("autoTabConfig") },
                  ]}
                  onChange={(nextTab) => {
                    const m = mode();
                    if (m.kind === "rule") {
                      mode.set({ ...m, tab: nextTab });
                    }
                  }}
                />
              </View>
            );
          }}
        </If>
      </View>

      <If
        when={
          leavingDocMode()?.kind === "rule" &&
          (leavingDocMode() as { kind: "rule"; tab: DocTab }).tab === "report"
        }
        else={
          <NextScroll style={grow} scrollbar={false}>
            <View
              style={{
                paddingVertical: space[20],
                paddingHorizontal: isPhone() ? space[12] : space[24],
                paddingBottom: space[40],
                alignItems: "center",
              }}
            >
              {renderErrorBanner()}

              <If when={leavingDocMode()?.kind === "create"}>
                <RuleConfigView
                  routine={null}
                  initialRecipe={
                    leavingDocMode()?.kind === "create"
                      ? ((
                          leavingDocMode() as {
                            kind: "create";
                            recipe?: StarterRecipe;
                          }
                        ).recipe ?? null)
                      : null
                  }
                  phone={isPhone()}
                  onCancel={backToList}
                  onSaved={() => backToList()}
                  onDeleted={() => backToList()}
                  onOpenPlugins={props.onOpenPlugins}
                  onOpenPluginSettings={props.onOpenPluginSettings}
                />
              </If>

              <If
                when={leavingDocMode()?.kind === "rule" ? leavingRule() : null}
              >
                {(rule) => (
                  <RuleConfigView
                    routine={rule()}
                    phone={isPhone()}
                    onCancel={() => openRule(rule(), "report")}
                    onSaved={() => openRule(rule(), "report")}
                    onDeleted={() => backToList()}
                    onOpenPlugins={props.onOpenPlugins}
                    onOpenPluginSettings={props.onOpenPluginSettings}
                  />
                )}
              </If>
            </View>
          </NextScroll>
        }
      >
        <View style={{ ...grow, minHeight: 0 }}>
          <If when={actionError()}>
            <View
              style={{
                paddingHorizontal: compactDocHeader() ? space[12] : space[20],
                paddingTop: space[8],
              }}
            >
              {renderErrorBanner()}
            </View>
          </If>
          <If when={leavingRule()}>
            {(rule) => {
              const currentMode = () =>
                leavingDocMode() as {
                  kind: "rule";
                  routineId: string;
                  tab: DocTab;
                  runId?: string;
                };
              return (
                <RuleReportView
                  routine={rule()}
                  initialRunId={currentMode().runId}
                  canRetry={captainOn() && canRunOp() && !isRunning(rule())}
                  retrying={run.pending(rule().id)}
                  phone={isPhone()}
                  onRetry={() => runNow(rule())}
                />
              );
            }}
          </If>
        </View>
      </If>
    </View>
  );

  const renderListLayer = () => (
    <View style={{ ...grow, minWidth: 0, backgroundColor: c().canvas }}>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          height: headerHeight,
          paddingHorizontal: isPhone() ? space[12] : space[20],
          gap: space[12],
          flexShrink: 0,
        }}
      >
        <View style={{ ...row, gap: space[8], minWidth: 0, flexShrink: 1 }}>
          <NextText
            variant="body"
            tone="ink"
            weight={weight.bold}
            tracking="tight"
            lines={1}
          >
            {uiText("autoTitle")}
          </NextText>
          <NextText
            variant="caption"
            tone="faint"
            mono
            tabular
            lines={1}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {uiText("autoActiveCount", {
              count: partitioned().active.length,
            })}
          </NextText>
        </View>
        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
          <SegControl<ListTab>
            testID="next-auto-list-tabs"
            value={listTab()}
            options={[
              { value: "rules", label: uiText("autoTabRules") },
              { value: "runs", label: uiText("autoTabRuns") },
            ]}
            onChange={(next) => listTab.set(next)}
          />
          <AutoButton
            testID="next-auto-new-btn"
            label={uiText("autoNewBtn")}
            variant="primary"
            icon="plus"
            disabled={!canCreate()}
            onPress={() => openCreate()}
          />
        </View>
      </View>

      <NextScroll style={grow} scrollbar={false}>
        <View
          style={{
            paddingVertical: space[20],
            paddingHorizontal: isPhone() ? space[12] : space[24],
            paddingBottom: space[40],
            alignItems: "center",
          }}
        >
          {renderErrorBanner()}

          {/* List Mode: Rules | Runs */}
          <If
            when={listTab() === "runs"}
            else={
              <View
                testID="next-auto-rules-view"
                style={{
                  width: "100%",
                  maxWidth: listMaxWidth,
                  gap: space[20],
                }}
              >
                {/* Captain Off Notice */}
                <If when={captainPaused()}>
                  <NextStatusBanner
                    testID="next-auto-captain-off-banner"
                    tone="warning"
                    title={uiText("captainIsOffSoRoutinesAre")}
                    detail={captainOffReasonText(status())}
                    trailing={
                      canTurnCaptainOn() ? (
                        <AutoButton
                          testID="next-auto-turn-captain-on"
                          label={uiText("turnCaptainOn")}
                          variant="secondary"
                          compact
                          disabled={turnCaptainOn.pending()}
                          onPress={() => enableCaptain()}
                        />
                      ) : undefined
                    }
                  />
                </If>

                {/* Load error state */}
                <If
                  when={routines().length === 0 && listLoad.shown() === "error"}
                >
                  <View
                    style={{
                      borderWidth: border.hair,
                      borderColor: c().border,
                      backgroundColor: c().canvas,
                      borderRadius: radius.lg,
                      paddingVertical: space[24],
                      paddingHorizontal: space[20],
                      alignItems: "center",
                      gap: space[8],
                    }}
                  >
                    <NextText variant="small" tone="ink" weight={weight.strong}>
                      {uiText("routinesDidNotLoad")}
                    </NextText>
                    <If when={listLoad.why()}>
                      <NextText variant="caption" tone="muted">
                        {listLoad.why()}
                      </NextText>
                    </If>
                    <View style={{ paddingTop: space[4] }}>
                      <AutoButton
                        label={uiText("retry")}
                        variant="secondary"
                        disabled={listLoad.retrying()}
                        onPress={listLoad.retry}
                      />
                    </View>
                  </View>
                </If>

                <If
                  when={routines().length > 0 || listLoad.shown() !== "error"}
                >
                  {/* Conditional Needs you hairline card (0px when healthy) */}
                  <If when={partitioned().attention.length > 0}>
                    <View
                      testID="next-auto-attention-sec"
                      style={{ gap: space[4] }}
                    >
                      <View
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          paddingHorizontal: space[4],
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone="mutedInk"
                          weight={weight.strong}
                        >
                          {uiText("autoNeedsYou")}
                        </NextText>
                        <NextText variant="caption" tone="faint" mono tabular>
                          {partitioned().attention.length}
                        </NextText>
                      </View>

                      <View
                        style={{
                          backgroundColor: c().canvas,
                          borderWidth: border.hair,
                          borderColor: c().border,
                          borderRadius: radius.lg,
                          borderCurve: "continuous",
                          overflow: "hidden",
                        }}
                      >
                        <Each
                          of={partitioned().attention.map((item, idx) => ({
                            item,
                            idx,
                          }))}
                          key={(entry) => entry.item.id}
                        >
                          {(entry) => {
                            const item = () => entry().item;
                            const failed = () => routineHasFailure(item());
                            const latest = () => item().runs[0];
                            return (
                              <View
                                testID={`next-auto-attn-${item().id}`}
                                style={{
                                  ...row,
                                  minHeight: needsYouRowMinHeight,
                                  paddingVertical: space[8],
                                  paddingHorizontal: space[16],
                                  gap: space[12],
                                  borderTopWidth:
                                    entry().idx === 0 ? 0 : border.hair,
                                  borderTopColor: c().border,
                                  flexWrap: isPhone() ? "wrap" : "nowrap",
                                }}
                              >
                                <UnreadSquareDot
                                  tone={failed() ? "red" : "blue"}
                                />
                                <NextText
                                  variant="small"
                                  tone="ink"
                                  weight={weight.strong}
                                  lines={1}
                                >
                                  {item().name}
                                </NextText>
                                <NextText
                                  variant="small"
                                  tone="muted"
                                  lines={1}
                                  style={{ flex: 1, minWidth: 0 }}
                                >
                                  {latest()
                                    ? runHeadline(latest()!)
                                    : uiText("noReport")}
                                </NextText>
                                <If when={latest()}>
                                  {(run) => (
                                    <NextText
                                      variant="caption"
                                      tone="faint"
                                      mono
                                      tabular
                                      lines={1}
                                    >
                                      {formatRunStamp(run().startedAt)}
                                    </NextText>
                                  )}
                                </If>
                                <View
                                  style={{
                                    ...row,
                                    gap: space[4],
                                    flexShrink: 0,
                                  }}
                                >
                                  <AutoButton
                                    testID={`next-auto-attn-open-${item().id}`}
                                    label={uiText("autoOpen")}
                                    variant="secondary"
                                    compact
                                    onPress={() => openRule(item(), "report")}
                                  />
                                  <AutoButton
                                    testID={`next-auto-attn-read-${item().id}`}
                                    label={uiText("autoDismiss")}
                                    variant="quiet"
                                    compact
                                    onPress={() => markRead(item())}
                                  />
                                </View>
                              </View>
                            );
                          }}
                        </Each>
                      </View>
                    </View>
                  </If>

                  {/* Rules List / Empty State Starter Recipes */}
                  <View testID="next-auto-active-sec" style={{ gap: space[4] }}>
                    <If
                      when={partitioned().active.length > 0}
                      else={
                        <If
                          when={listLoad.shown() === "loading"}
                          else={
                            <If
                              when={partitioned().paused.length > 0}
                              else={
                                <StarterRecipes
                                  variant="empty"
                                  phone={isPhone()}
                                  onSelectRecipe={(recipe) =>
                                    openCreate(recipe)
                                  }
                                />
                              }
                            >
                              <NextEmptyState
                                testID="next-auto-empty"
                                size="page"
                                load={listLoad}
                                loading={null}
                                empty={{
                                  icon: "routines",
                                  title: uiText("autoEmptyTitle"),
                                  description: uiText("autoEmptyBody"),
                                  actions: canCreate()
                                    ? [
                                        {
                                          label: uiText("autoNewBtn"),
                                          icon: "plus",
                                          onPress: () => openCreate(),
                                        },
                                      ]
                                    : undefined,
                                }}
                              />
                            </If>
                          }
                        >
                          <NextCardSkeleton
                            label={uiText("loadingRoutines")}
                            count={3}
                          />
                        </If>
                      }
                    >
                      <View
                        style={{
                          backgroundColor: c().canvas,
                          borderWidth: el().isDark ? border.hair : 0,
                          borderColor: el().isDark
                            ? el().surfaceBorder
                            : "transparent",
                          borderRadius: radius.lg,
                          borderCurve: "continuous",
                          overflow: "hidden",
                          gap: el().isDark ? 0 : space[2],
                        }}
                      >
                        <Each
                          of={partitioned().active.map((item, idx) => ({
                            item,
                            idx,
                          }))}
                          key={(entry) => entry.item.id}
                        >
                          {(entry) => (
                            <RuleRow
                              routine={entry().item}
                              isFirst={el().isDark ? entry().idx === 0 : true}
                              selected={selectedRowIndex() === entry().idx}
                              captainOn={captainOn()}
                              canUpdate={canUpdate()}
                              canRun={canRunOp()}
                              canDelete={canDelete()}
                              running={isRunning(entry().item)}
                              phone={isPhone()}
                              onOpenReport={() =>
                                openRule(entry().item, "report")
                              }
                              onOpenConfig={() =>
                                openRule(entry().item, "config")
                              }
                              onToggle={() => toggleRoutine(entry().item)}
                              onRunNow={() => runNow(entry().item)}
                              onStop={() => stopRun(entry().item)}
                              onDelete={() => deleteRoutineQuick(entry().item)}
                              onCopyWebhook={() => copyWebhookUrl(entry().item)}
                            />
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>

                  {/* Collapsed Paused Disclosure */}
                  <If when={partitioned().paused.length > 0}>
                    <View
                      testID="next-auto-paused-sec"
                      style={{ gap: space[4] }}
                    >
                      <View
                        testID="next-auto-paused-toggle"
                        role="button"
                        accessibilityLabel={uiText("autoPaused")}
                        accessibilityState={{ expanded: pausedOpen() }}
                        onPress={() => pausedOpen.set(!pausedOpen())}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          alignSelf: "flex-start",
                          height: control.sm,
                          gap: space[4],
                          paddingHorizontal: space[4],
                          borderRadius: radius.md,
                          cursor: "pointer",
                        }}
                      >
                        <NextChromeText>
                          <KubaiIcon
                            name={pausedOpen() ? "down" : "right"}
                            sm
                            tone="muted"
                          />
                          <NextText
                            variant="caption"
                            tone="muted"
                            weight={weight.strong}
                          >
                            {uiText("autoPaused")}
                          </NextText>
                          <NextText variant="caption" tone="faint" mono tabular>
                            {partitioned().paused.length}
                          </NextText>
                        </NextChromeText>
                      </View>

                      <If when={pausedOpen()}>
                        <View
                          style={{
                            backgroundColor: c().canvas,
                            borderWidth: border.hair,
                            borderColor: c().border,
                            borderRadius: radius.lg,
                            borderCurve: "continuous",
                            overflow: "hidden",
                            opacity: pausedOpacity,
                          }}
                        >
                          <Each
                            of={partitioned().paused.map((item, idx) => ({
                              item,
                              idx,
                            }))}
                            key={(entry) => entry.item.id}
                          >
                            {(entry) => (
                              <RuleRow
                                routine={entry().item}
                                isFirst={entry().idx === 0}
                                captainOn={captainOn()}
                                canUpdate={canUpdate()}
                                canRun={canRunOp()}
                                canDelete={canDelete()}
                                running={isRunning(entry().item)}
                                phone={isPhone()}
                                onOpenReport={() =>
                                  openRule(entry().item, "report")
                                }
                                onOpenConfig={() =>
                                  openRule(entry().item, "config")
                                }
                                onToggle={() => toggleRoutine(entry().item)}
                                onRunNow={() => runNow(entry().item)}
                                onStop={() => stopRun(entry().item)}
                                onDelete={() =>
                                  deleteRoutineQuick(entry().item)
                                }
                                onCopyWebhook={() =>
                                  copyWebhookUrl(entry().item)
                                }
                              />
                            )}
                          </Each>
                        </View>
                      </If>
                    </View>
                  </If>
                </If>
              </View>
            }
          >
            <RunsFeedView
              routines={routines()}
              phone={isPhone()}
              onSelectRun={(routine, runId) =>
                openRule(routine, "report", runId)
              }
            />
          </If>
        </View>
      </NextScroll>
    </View>
  );

  return (
    <View
      testID="next-automations-page"
      style={{
        ...grow,
        minWidth: 0,
        backgroundColor: c().canvas,
        overflow: "hidden",
      }}
    >
      <PushStack
        testID="next-auto-stack"
        open={inDocMode()}
        animated
        travel={isPhone() ? undefined : 24}
        parallaxRatio={isPhone() ? undefined : 0}
        scrimOpacity={isPhone() ? undefined : 0}
        fade={!isPhone()}
        enterDuration={isPhone() ? undefined : 180}
        exitDuration={isPhone() ? undefined : 140}
        onBack={backToList}
        backPriority="detail"
        base={renderListLayer}
        pushed={renderDocLayer}
      />
    </View>
  );
}
