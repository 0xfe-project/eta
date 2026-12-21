import type {
  BriefView,
  RoutineInfo,
  RoutineResults,
  RoutineTriggerView,
  RunView,
  WebhookTriggerInfo,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import type { RailRunItemVM } from "../../shared/routines/spine";
import { effect, signal, untracked, View, windowSize } from "nsh";
import {
  Button,
  colors,
  Field,
  focusRing,
  grow,
  Label,
  Modal,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../../components";
import { UserFace } from "../../components/agent-face";
import { chatText, shownMentions } from "../../components/eta-editor";
import { showToast } from "../../components/toast";
import {
  avatar,
  border,
  control,
  space,
  weight,
} from "../../components/tokens";
import { formatLocale, localizedText, uiText } from "../../i18n";
import { useAgentMentions } from "../../services/agent-mentions";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import {
  formatRunStamp,
  reportBody,
  runHeadline,
  runStatusBadge,
} from "../../shared/routines/automations";
import {
  buildSpineFromRun,
  formatStepDuration,
  groupRunsByDay,
  runDotToneOf,
} from "../../shared/routines/spine";
import {
  Badge,
  Callout,
  ConfirmDialog,
  CopyButton,
  WarningLine,
} from "../../ui";
import { MonoKubaiIcon, RoutineStatusDot } from "./mono-kubai-icon";
import { PipelineSpine } from "./pipeline-spine";
import {
  clockDistance,
  clockTime,
  dayWord,
  feedTime,
  formatTriggerConfigSummary,
  isLoopbackWebhookUrl,
  runStartedByLabel,
  scheduleFor,
  shortDate,
  triggerModeLabel,
  triggerStatusMeta,
  triggerTargetLabel,
  webhookCurlCommand,
  webhookFullUrl,
} from "./schedule";

// design-value: Prototype v5 collapses run rail to .phone-run-picker below 768px
const phoneRailCollapseWidth = 768;
// design-value: Prototype v5 .run-rail width is 204px
const desktopRailWidth = 204;
// design-value: Prototype v5 .ed-wrap max-width is 680px
const editorialMaxWidth = 680;
// design-value: Prototype v5 .ed-wrap horizontal padding (36px wide, 18px phone)
const editorialPadXDesktop = 36;
const editorialPadXPhone = 18;
// design-value: Prototype v5 .rail-item horizontal padding is 10px
const railItemPadX = 10;
// design-value: Prototype v5 .rail-day top padding is 14px
const railDayPadTop = 14;
// design-value: Prototype v5 chevron glyph size is 13px
const smallChevronSize = 13;
const feedbackHeight = 40;
const secretMask = "••••••••••••••••••••••••••••••••";

function webhookAuthLabel(info: WebhookTriggerInfo) {
  if (info.authMode === "header") {
    return uiText("webhookAuthHeader", {
      header: info.headerName || "Authorization",
    });
  }
  if (info.authMode === "hmac-sha256") {
    return uiText("webhookAuthHmac", {
      header: info.headerName || "X-Hub-Signature-256",
    });
  }
  return uiText("webhookAuthNone");
}

function runDay(at: number) {
  const date = new Date(at);
  if (date.toDateString() === new Date().toDateString()) {
    return localizedText("Today", "今天");
  }
  return date.toLocaleDateString(formatLocale(), {
    month: "short",
    day: "numeric",
  });
}

function InboundWebhookPanel(props: { routine: RoutineInfo; phone: boolean }) {
  const host = useHost();
  const c = colors();
  const type = textFaces();

  const info = signal<WebhookTriggerInfo | null>(null);
  const loading = signal(false);
  const loadError = signal("");
  const secretVisible = signal(false);
  const customSecret = signal("");
  const savingSecret = signal(false);
  const rotating = signal(false);
  const confirmRotate = signal(false);
  let requestSeq = 0;

  async function fetchInfo(routineId: string) {
    const seq = ++requestSeq;
    loading.set(true);
    loadError.set("");
    try {
      const result = await host.call<RoutineResults["webhookInfo"]>(
        "routines",
        "webhookInfo",
        { routineId },
      );
      if (seq !== requestSeq) return;
      if (result && typeof result.path === "string" && result.path !== "") {
        info.set(result);
      } else {
        info.set(null);
      }
    } catch (error) {
      if (seq !== requestSeq) return;
      loadError.set(problemText(error));
    } finally {
      if (seq === requestSeq) loading.set(false);
    }
  }

  effect(() => {
    const routineId = props.routine.id;
    const provider = props.routine.trigger?.provider;
    const configKey = JSON.stringify(props.routine.trigger?.config ?? {});
    const updatedAt = props.routine.updatedAt;
    void configKey;
    void updatedAt;
    untracked(() => {
      secretVisible.set(false);
      customSecret.set("");
      confirmRotate.set(false);
      savingSecret.set(false);
      rotating.set(false);
      if (provider !== "webhook") {
        requestSeq++;
        info.set(null);
        loading.set(false);
        loadError.set("");
        return;
      }
      if (!host.can("routines.webhookInfo") && host.state().ops.length > 0) {
        return;
      }
      void fetchInfo(routineId);
    });
  });

  const fullUrl = () => {
    const current = info();
    if (!current) return "";
    return webhookFullUrl(current, host.address()?.origin);
  };

  const canRotate = () =>
    host.can("routines.webhookRotate") || host.state().ops.length === 0;
  const canSetSecret = () =>
    host.can("routines.webhookSetSecret") || host.state().ops.length === 0;

  async function saveSecret() {
    const trimmed = customSecret().trim();
    if (!trimmed || savingSecret()) return;
    const targetId = props.routine.id;
    const seq = ++requestSeq;
    savingSecret.set(true);
    const updated = await host.action(() =>
      host.call<RoutineResults["webhookSetSecret"]>(
        "routines",
        "webhookSetSecret",
        { routineId: targetId, secret: trimmed },
      ),
    );
    savingSecret.set(false);
    if (seq !== requestSeq || props.routine.id !== targetId) return;
    if (updated && typeof updated.path === "string") {
      info.set(updated);
      customSecret.set("");
      showToast({ title: uiText("webhookSecretSaved"), tone: "green" });
    }
  }

  async function rotateCredentials() {
    if (rotating()) return;
    const targetId = props.routine.id;
    const seq = ++requestSeq;
    rotating.set(true);
    const updated = await host.action(() =>
      host.call<RoutineResults["webhookRotate"]>("routines", "webhookRotate", {
        routineId: targetId,
      }),
    );
    rotating.set(false);
    if (seq !== requestSeq || props.routine.id !== targetId) return;
    if (updated && typeof updated.path === "string") {
      info.set(updated);
      confirmRotate.set(false);
      secretVisible.set(false);
      showToast({ title: uiText("webhookRotated"), tone: "green" });
    }
  }

  return (
    <If when={info() || loading() || loadError()}>
      <View
        style={{
          padding: space[12],
          gap: space[8],
          borderWidth: border.hair,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <View
          style={{
            ...row,
            gap: space[8],
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <Label variant="small" weight={weight.strong}>
            {uiText("webhookPanelTitle")}
          </Label>
          <If when={info()}>
            {(current) => (
              <Badge
                label={webhookAuthLabel(current())}
                tone="neutral"
                size="caption"
              />
            )}
          </If>
          <View style={{ flex: 1 }} />
          <If when={info() && canRotate()}>
            <Button
              label={uiText("webhookRotate")}
              icon="refresh"
              size={props.phone ? control.md : control.sm}
              onPress={() => confirmRotate.set(true)}
            />
          </If>
        </View>

        <If when={loading() && !info()}>
          <Label variant="small" tone="muted">
            {uiText("webhookLoading")}
          </Label>
        </If>

        <If when={loadError()}>
          <Callout
            tone="danger"
            icon="warning"
            title={uiText("webhookLoadError")}
            description={loadError()}
            actions={
              <Button
                label={uiText("retry")}
                size={control.sm}
                onPress={() => void fetchInfo(props.routine.id)}
              />
            }
          />
        </If>

        <If when={info()}>
          {(current) => (
            <>
              <View
                style={{
                  gap: space[8],
                  padding: space[8],
                  borderWidth: border.hair,
                  borderColor: c().border,
                  backgroundColor: c().canvas,
                }}
              >
                <Label variant="small" mono>
                  {fullUrl()}
                </Label>
                <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                  <CopyButton
                    label={uiText("webhookCopyUrl")}
                    value={fullUrl}
                    size={props.phone ? control.md : control.sm}
                  />
                  <CopyButton
                    label={uiText("webhookCopyCurl")}
                    value={() => webhookCurlCommand(fullUrl(), current())}
                    size={props.phone ? control.md : control.sm}
                  />
                </View>
              </View>

              <If when={isLoopbackWebhookUrl(fullUrl())}>
                <WarningLine
                  text={uiText("webhookLoopbackHint")}
                  outline={!props.phone}
                />
              </If>

              <If when={current().authMode !== "none"}>
                <View style={{ gap: space[8], paddingTop: space[4] }}>
                  <View
                    style={{
                      ...row,
                      gap: space[8],
                      flexWrap: "wrap",
                      alignItems: "center",
                    }}
                  >
                    <Label variant="small" tone="muted">
                      {uiText("webhookSecretLabel")}
                    </Label>
                    <Label
                      variant="small"
                      mono
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {secretVisible() ? (current().secret ?? "") : secretMask}
                    </Label>
                    <Button
                      label={
                        secretVisible()
                          ? uiText("webhookHideSecret")
                          : uiText("webhookShowSecret")
                      }
                      size={props.phone ? control.md : control.sm}
                      disabled={!current().secret}
                      onPress={() => secretVisible.set(!secretVisible())}
                    />
                    <CopyButton
                      label={uiText("webhookCopySecret")}
                      value={() => current().secret ?? ""}
                      disabled={!current().secret}
                      size={props.phone ? control.md : control.sm}
                    />
                  </View>
                  <If when={canSetSecret()}>
                    <View
                      style={{ ...row, gap: space[8], alignItems: "center" }}
                    >
                      <Field
                        label={uiText("webhookCustomSecretLabel")}
                        placeholder={uiText("webhookCustomSecretPlaceholder")}
                        masked
                        value={customSecret()}
                        onChange={customSecret.set}
                        onSubmit={() => void saveSecret()}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: props.phone ? control.lg : control.md,
                          paddingHorizontal: space[8],
                          ...textStyle(type("small")),
                        }}
                      />
                      <Button
                        label={uiText("save")}
                        size={props.phone ? control.lg : control.md}
                        disabled={!customSecret().trim() || savingSecret()}
                        busy={savingSecret()}
                        onPress={() => void saveSecret()}
                      />
                    </View>
                  </If>
                </View>
              </If>
            </>
          )}
        </If>

        <If when={confirmRotate()}>
          <ConfirmDialog
            title={uiText("webhookRotateTitle")}
            description={uiText("webhookRotateBody")}
            confirmLabel={uiText("webhookRotateConfirm")}
            tone="danger"
            phone={props.phone}
            busy={rotating()}
            onConfirm={() => void rotateCredentials()}
            onClose={() => confirmRotate.set(false)}
          />
        </If>
      </View>
    </If>
  );
}

function TriggerSummaryDetail(props: {
  trigger: RoutineTriggerView;
  compact?: boolean;
}) {
  const modeText = () =>
    triggerModeLabel(props.trigger.mode, props.trigger.pollingIntervalMinutes);
  const statusMeta = () => triggerStatusMeta(props.trigger.status);
  const configSummary = () => formatTriggerConfigSummary(props.trigger.config);
  return (
    <View style={{ gap: space[4] }}>
      <View
        style={{
          ...row,
          gap: space[8],
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <Label
          variant="small"
          tone="mutedInk"
          style={{ flexShrink: 1, minWidth: 0 }}
        >
          {triggerTargetLabel(props.trigger)}
        </Label>
        <Badge
          label={statusMeta().label}
          tone={statusMeta().tone}
          size="caption"
        />
        <If when={modeText()}>
          {(mode) => <Badge label={mode()} tone="neutral" size="caption" />}
        </If>
        <If when={props.trigger.provider === "web-monitor"}>
          <Label variant="caption" tone="muted">
            {props.trigger.lastCheckedAt != null
              ? uiText("triggerLastCheckedAt", {
                  time: feedTime(props.trigger.lastCheckedAt),
                })
              : uiText("triggerNotCheckedYet")}
          </Label>
          <Label variant="caption" tone="muted">
            {props.trigger.lastEventAt
              ? uiText("triggerLastChangeAt", {
                  time: feedTime(props.trigger.lastEventAt),
                })
              : uiText("triggerNoChangesYet")}
          </Label>
        </If>
        <If when={props.trigger.provider === "file-watch"}>
          <Label variant="caption" tone="muted">
            {props.trigger.watchedCount != null
              ? props.trigger.watchedCount === 1
                ? uiText("triggerWatchedPathsCount", { count: 1 })
                : uiText("triggerWatchedPathsCountPlural", {
                    count: props.trigger.watchedCount,
                  })
              : uiText("triggerNotWatching")}
          </Label>
          <Label variant="caption" tone="muted">
            {props.trigger.lastEventAt
              ? uiText("triggerLastEventAt", {
                  time: feedTime(props.trigger.lastEventAt),
                })
              : uiText("triggerNoEventsYet")}
          </Label>
        </If>
        <If
          when={
            props.trigger.provider !== "web-monitor" &&
            props.trigger.provider !== "file-watch"
          }
        >
          <If when={props.trigger.lastCheckedAt != null}>
            <Label variant="caption" tone="muted">
              {uiText("triggerLastCheckedAt", {
                time: feedTime(props.trigger.lastCheckedAt!),
              })}
            </Label>
          </If>
          <Label variant="caption" tone="muted">
            {props.trigger.lastEventAt
              ? uiText("triggerLastEventAt", {
                  time: feedTime(props.trigger.lastEventAt),
                })
              : uiText("triggerNoEventsYet")}
          </Label>
        </If>
      </View>
      <If when={configSummary()}>
        {(summary) => (
          <Label variant="caption" tone="muted" mono>
            {summary()}
          </Label>
        )}
      </If>
      <If when={props.trigger.fallbackReason}>
        {(reason) => (
          <WarningLine
            text={uiText("triggerFallbackNotice", { reason: reason() })}
            outline={!props.compact}
          />
        )}
      </If>
      <If when={props.trigger.lastError}>
        {(err) => (
          <Callout
            tone="danger"
            icon="warning"
            title={uiText("triggerErrorSummary")}
            description={err()}
          />
        )}
      </If>
    </View>
  );
}

/**
 * Minimalist Editorial Routine Detail matching Prototype v5 `[data-ui="minimalist"]`:
 * - 204px Left Run Rail (`1px` right border, active row `1px solid strong`, zero shadow)
 * - Collapses below `768px` to sharp `0px`-radius `.phone-run-picker` opening a bottom sheet
 * - 680px Editorial Reader with collapsible `Brief vN`, `.run-h1`, `.run-sub`,
 *   `<PipelineSpine />`, Markdown `.prose`, and inline feedback composer
 */
export function RoutineDetail(props: {
  routine: RoutineInfo;
  brief?: BriefView;
  firstBrief?: BriefView;
  layout: Layout;
  runs: RunView[];
  selectedRunId?: string;
  onSelectRun?: (runId: string) => void;
  canRun: boolean;
  starting?: boolean;
  feedback?: string;
  sendingFeedback?: boolean;
  onFeedback?: (value: string) => void;
  onSendFeedback?: (runId: string) => void;
  onRun: () => void;
}) {
  const agentMentions = useAgentMentions();
  const c = colors();
  const type = textFaces();
  const briefExpanded = signal(false);
  const runPickerOpen = signal(false);

  const width = () => windowSize().width;
  const collapseRail = () =>
    props.layout === "phone" || width() < phoneRailCollapseWidth;
  const editorialPadX = () =>
    collapseRail() ? editorialPadXPhone : editorialPadXDesktop;

  const trigger = () => props.routine.trigger ?? null;

  const activeIndex = () => {
    if (!props.runs.length) return -1;
    if (props.selectedRunId) {
      const idx = props.runs.findIndex((run) => run.id === props.selectedRunId);
      if (idx >= 0) return idx;
    }
    return 0;
  };
  const activeRun = () => props.runs[activeIndex()];
  const dayGroups = () => groupRunsByDay(props.runs);

  const activeRunItem = (): RailRunItemVM<RunView> | undefined => {
    const current = activeRun();
    if (!current) return undefined;
    for (const group of dayGroups()) {
      const match = group.items.find((entry) => entry.id === current.id);
      if (match) return match;
    }
    return undefined;
  };

  const activeSpine = () => {
    const run = activeRun();
    return run ? buildSpineFromRun(run) : { items: [] };
  };

  const spineShowsError = () => {
    const run = activeRun();
    if (!run?.error?.trim()) return false;
    const normalized = run.error.trim();
    return activeSpine().items.some(
      (item) =>
        item.type === "step" &&
        item.step.status === "failed" &&
        item.step.error?.trim() === normalized,
    );
  };

  const markdownBody = () => {
    const run = activeRun();
    if (!run?.report?.trim()) return "";
    return reportBody(run).trim();
  };

  const errorBody = () => {
    const run = activeRun();
    if (!run) return "";
    if (run.error?.trim()) return problemText(run.error);
    if (run.status === "skipped") return uiText("theRoutineWasSkipped");
    return "";
  };

  const nextStatusText = () => {
    if (props.routine.nextRunAt) {
      return uiText("nextReportOn", {
        day: `${dayWord(props.routine.nextRunAt)} ${clockTime(props.routine.nextRunAt)}`,
        clockDistance: clockDistance(props.routine.nextRunAt),
      });
    }
    if (!props.routine.enabled) return uiText("paused");
    const activeTrigger = trigger();
    if (props.routine.schedule === null && activeTrigger) {
      if (activeTrigger.status === "error") {
        return uiText("triggerErrorDetailHint");
      }
      if (activeTrigger.status === "disabled") {
        return uiText("triggerStatusDisabled");
      }
      return uiText("triggerWaitingForEvents");
    }
    return uiText("noUpcomingRun");
  };

  const nextStatusTone = () =>
    props.routine.enabled &&
    props.routine.schedule === null &&
    trigger()?.status === "error"
      ? ("red" as const)
      : ("muted" as const);

  const selectRun = (runId: string) => {
    props.onSelectRun?.(runId);
  };

  const renderRunListItems = (onPicked?: () => void) => (
    <View style={{ gap: space[4] }}>
      <Each of={dayGroups()} key={(group) => group.key}>
        {(group) => (
          <View style={{ gap: space[2] }}>
            <View
              style={{
                paddingTop: railDayPadTop,
                paddingBottom: space[4],
                paddingHorizontal: railItemPadX,
              }}
            >
              <Label variant="caption" tone="faint" weight={weight.strong}>
                {group().label}
              </Label>
            </View>
            <Each of={group().items} key={(entry) => entry.id}>
              {(entry) => {
                const isSelected = () => entry().id === activeRun()?.id;
                return (
                  <View
                    testID={
                      onPicked
                        ? `legacy-routine-run-sheet-item-${entry().id}`
                        : `legacy-routine-run-rail-item-${entry().id}`
                    }
                    role="option"
                    accessibilityLabel={entry().pickerLabel}
                    accessibilityState={{ selected: isSelected() }}
                    onPress={() => {
                      selectRun(entry().id);
                      onPicked?.();
                    }}
                    hoverStyle={
                      isSelected()
                        ? undefined
                        : { backgroundColor: c().selectedSoft }
                    }
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      height: onPicked ? control.touch : control.lg,
                      paddingHorizontal: railItemPadX,
                      justifyContent: "space-between",
                      gap: space[8],
                      borderWidth: border.hair,
                      borderColor: isSelected() ? c().strong : "transparent",
                      backgroundColor: isSelected()
                        ? c().surface
                        : "transparent",
                      cursor: "pointer",
                    }}
                  >
                    <View
                      style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}
                    >
                      <RoutineStatusDot tone={entry().dotTone} />
                      <Label
                        variant="small"
                        tone="ink"
                        weight={isSelected() ? weight.strong : weight.regular}
                        mono
                        tabular
                        lines={1}
                      >
                        {onPicked ? entry().pickerLabel : entry().timeLabel}
                      </Label>
                    </View>
                    <Label
                      variant="caption"
                      tone="muted"
                      mono
                      tabular
                      lines={1}
                    >
                      {entry().durationLabel}
                    </Label>
                  </View>
                );
              }}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );

  const feedbackText = () => props.feedback ?? "";
  const canSendFeedback = () =>
    Boolean(
      props.onSendFeedback &&
        activeRun() &&
        activeRun()!.status !== "running" &&
        feedbackText().trim() &&
        !props.routine.revising &&
        !props.sendingFeedback,
    );

  return (
    <View
      testID="legacy-routine-detail"
      style={{
        ...grow,
        width: "100%",
        backgroundColor: c().canvas,
        ...(collapseRail() ? {} : { ...row, alignItems: "stretch" }),
      }}
    >
      {/* Phone < 768px sharp 0px collapsed run picker bar */}
      <If when={collapseRail() && props.runs.length > 0}>
        <View
          testID="legacy-routine-phone-run-picker"
          role="button"
          accessibilityLabel={uiText("autoSelectRunTitle")}
          onPress={() => runPickerOpen.set(true)}
          hoverStyle={{ backgroundColor: c().selected }}
          focusVisibleStyle={focusRing(c(), "inset")}
          style={{
            ...row,
            justifyContent: "space-between",
            paddingVertical: space[12],
            paddingHorizontal: editorialPadXPhone,
            backgroundColor: c().surface,
            borderBottomWidth: border.hair,
            borderColor: c().border,
            flexShrink: 0,
            cursor: "pointer",
          }}
        >
          <View style={{ ...row, gap: space[8], minWidth: 0 }}>
            <RoutineStatusDot tone={activeRunItem()?.dotTone ?? "strong"} />
            <Label variant="small" tone="ink" mono tabular lines={1}>
              {activeRunItem()?.pickerLabel ?? "—"}
            </Label>
          </View>
          <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
            <Label variant="caption" tone="muted" mono tabular lines={1}>
              {activeRunItem()?.durationLabel ?? "—"}
            </Label>
            <MonoKubaiIcon name="down" size={smallChevronSize} tone="muted" />
          </View>
        </View>
      </If>

      {/* Desktop / Tablet 204px Left Run Rail */}
      <If when={!collapseRail() && props.runs.length > 0}>
        <View
          testID="legacy-routine-runs-rail"
          role="listbox"
          accessibilityLabel={uiText("autoRecentRuns")}
          style={{
            width: desktopRailWidth,
            flexShrink: 0,
            backgroundColor: c().canvas,
            borderRightWidth: border.hair,
            borderColor: c().border,
            minHeight: 0,
          }}
        >
          <SmoothScroll style={grow} scrollbar={false}>
            <View
              style={{
                paddingTop: space[4],
                paddingHorizontal: railItemPadX,
                paddingBottom: space[20],
              }}
            >
              {renderRunListItems()}
            </View>
          </SmoothScroll>
        </View>
      </If>

      {/* 680px Editorial Reader column */}
      <SmoothScroll style={grow} scrollbar={false}>
        <View
          style={{
            width: "100%",
            maxWidth: editorialMaxWidth + editorialPadX() * 2,
            alignSelf: "center",
            paddingTop: space[20],
            paddingHorizontal: editorialPadX(),
            paddingBottom: collapseRail() ? space[40] : space[64],
            gap: space[16],
          }}
        >
          <View style={{ width: "100%", maxWidth: editorialMaxWidth }}>
            {/* Collapsible Brief vN disclosure */}
            <If when={props.brief}>
              {(brief) => (
                <View style={{ marginBottom: space[12], gap: space[8] }}>
                  <View
                    testID="legacy-routine-brief-toggle"
                    role="button"
                    accessibilityLabel={
                      briefExpanded()
                        ? uiText("autoHideBrief")
                        : uiText("readBrief")
                    }
                    accessibilityState={{ expanded: briefExpanded() }}
                    onPress={() => briefExpanded.set(!briefExpanded())}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      alignSelf: "flex-start",
                      gap: space[4],
                      paddingVertical: space[2],
                      cursor: "pointer",
                    }}
                  >
                    <MonoKubaiIcon
                      name={briefExpanded() ? "down" : "right"}
                      size={smallChevronSize}
                      tone="muted"
                    />
                    <Label variant="small" tone="muted" weight={weight.strong}>
                      {uiText("briefV", { value1: brief().version })}
                    </Label>
                  </View>

                  <If when={briefExpanded()}>
                    <View
                      testID="legacy-routine-brief-body"
                      style={{
                        paddingVertical: space[12],
                        paddingHorizontal: space[16],
                        borderWidth: border.hair,
                        borderColor: c().border,
                        backgroundColor: c().surface,
                      }}
                    >
                      <chatText.View
                        plugins={[shownMentions()]}
                        text={{
                          text: brief().text,
                          mentions: agentMentions(),
                        }}
                        label={uiText("routineBrief")}
                      />
                    </View>
                  </If>
                </View>
              )}
            </If>

            {/* Schedule / trigger metadata when present */}
            <If when={props.routine.schedule !== null || trigger()}>
              <View
                style={{
                  gap: space[8],
                  marginBottom: space[20],
                  paddingBottom: space[12],
                  borderBottomWidth: border.hair,
                  borderColor: c().border,
                }}
              >
                <View
                  style={{
                    ...row,
                    gap: space[12],
                    flexWrap: "wrap",
                    alignItems: "center",
                  }}
                >
                  <If when={props.routine.schedule !== null}>
                    <Label variant="small" tone="mutedInk">
                      {scheduleFor(
                        props.routine.schedule,
                        props.routine.timezone,
                      )}
                    </Label>
                  </If>
                  <Label variant="caption" tone={nextStatusTone()} mono tabular>
                    {nextStatusText()}
                  </Label>
                </View>
                <If when={trigger()}>
                  {(entry) => (
                    <TriggerSummaryDetail
                      trigger={entry()}
                      compact={collapseRail()}
                    />
                  )}
                </If>
                <If when={trigger()?.provider === "webhook"}>
                  <InboundWebhookPanel
                    routine={props.routine}
                    phone={collapseRail()}
                  />
                </If>
              </View>
            </If>

            {/* Run editorial header + Minimalist Pipeline Spine + Markdown prose */}
            <If
              when={activeRun()}
              else={
                <View
                  style={{
                    paddingVertical: space[24],
                    paddingHorizontal: space[16],
                    borderWidth: border.hair,
                    borderColor: c().border,
                    backgroundColor: c().surface,
                    gap: space[8],
                  }}
                >
                  <Label variant="small" tone="muted">
                    {props.routine.nextRunAt
                      ? uiText("routineNoRunsYetNext", {
                          time: `${dayWord(props.routine.nextRunAt)} ${clockTime(props.routine.nextRunAt)}`,
                        })
                      : props.routine.schedule === null && trigger()
                        ? uiText("routineNoRunsYetTrigger")
                        : uiText("routineNoRunsYet")}
                  </Label>
                  <Label variant="caption" tone="muted" mono>
                    {uiText("routineCreatedMarker", {
                      version: props.firstBrief?.version ?? 1,
                      date: shortDate(props.routine.createdAt),
                    })}
                  </Label>
                </View>
              }
            >
              {(run) => {
                const badge = () => runStatusBadge(run());
                const isFailed = () => run().status === "failed";
                const isSkipped = () => run().status === "skipped";
                const duration = () =>
                  run().finishedAt !== null &&
                  run().finishedAt! >= run().startedAt &&
                  run().status !== "skipped"
                    ? formatStepDuration(
                        run().finishedAt! - run().startedAt,
                        "completed",
                      )
                    : "";
                return (
                  <View
                    testID="legacy-routine-report-doc"
                    style={{ width: "100%" }}
                  >
                    <Label
                      variant="title"
                      tone="ink"
                      weight={weight.strong}
                      tracking="tight"
                      style={{ marginBottom: space[8] }}
                    >
                      {runHeadline(run())}
                    </Label>

                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        flexWrap: "wrap",
                        marginBottom: space[24],
                      }}
                    >
                      <RoutineStatusDot tone={runDotToneOf(run())} />
                      <Label variant="caption" tone="muted" mono tabular>
                        {formatRunStamp(run().startedAt)}
                      </Label>
                      <If when={duration()}>
                        {(dur) => (
                          <>
                            <Label variant="caption" tone="faint" mono>
                              ·
                            </Label>
                            <Label variant="caption" tone="muted" mono tabular>
                              {dur()}
                            </Label>
                          </>
                        )}
                      </If>
                      <Label variant="caption" tone="faint" mono>
                        ·
                      </Label>
                      <Label
                        variant="caption"
                        tone={isFailed() ? "red" : "muted"}
                        mono
                      >
                        {badge().label}
                      </Label>
                      <Label variant="caption" tone="faint" mono>
                        ·
                      </Label>
                      <Label variant="caption" tone="muted" mono>
                        {runStartedByLabel(run().startedBy)}
                      </Label>
                      <If
                        when={
                          run().startedBy === "trigger"
                            ? props.routine.trigger
                            : undefined
                        }
                      >
                        {(t) => (
                          <Label variant="caption" tone="faint" mono>
                            {triggerTargetLabel(t())}
                          </Label>
                        )}
                      </If>
                    </View>

                    <If when={activeSpine().items.length > 0}>
                      <View style={{ marginBottom: space[24] }}>
                        <PipelineSpine
                          testID="legacy-routine-report-spine"
                          idPrefix="legacy-routine-spine"
                          spine={activeSpine()}
                          phone={collapseRail()}
                        />
                      </View>
                    </If>

                    <If when={markdownBody()}>
                      {(body) => (
                        <chatText.View
                          plugins={[shownMentions()]}
                          text={{
                            text: body(),
                            mentions: agentMentions(),
                          }}
                          streaming={run().status === "running"}
                          label={runHeadline(run())}
                        />
                      )}
                    </If>

                    <If when={!markdownBody() && errorBody()}>
                      <View
                        style={{
                          padding: space[16],
                          borderWidth: border.hair,
                          borderColor: isFailed() ? c().red : c().border,
                          backgroundColor: isFailed()
                            ? c().redFill
                            : c().surface,
                          gap: space[12],
                        }}
                      >
                        <If when={!spineShowsError()}>
                          <Label
                            variant="small"
                            tone={isFailed() ? "red" : "mutedInk"}
                            mono
                          >
                            {errorBody()}
                          </Label>
                        </If>
                        <If when={isFailed() || isSkipped()}>
                          <View style={{ ...row, gap: space[8] }}>
                            <Button
                              label={uiText("retry")}
                              icon="play"
                              disabled={!props.canRun}
                              busy={props.starting}
                              onPress={props.onRun}
                            />
                          </View>
                        </If>
                      </View>
                    </If>

                    <If when={!markdownBody() && !errorBody()}>
                      <Label variant="small" tone="muted">
                        {run().status === "running"
                          ? (run().activeStepTitle ?? runHeadline(run()))
                          : uiText("noReport")}
                      </Label>
                    </If>

                    {/* Inline feedback history & input */}
                    <If
                      when={
                        props.onSendFeedback &&
                        run().status !== "running" &&
                        (isFailed() || isSkipped() || Boolean(run().report))
                      }
                    >
                      <View
                        style={{
                          marginTop: space[24],
                          paddingTop: space[16],
                          borderTopWidth: border.hair,
                          borderColor: c().border,
                          gap: space[12],
                        }}
                      >
                        <Each of={run().feedback} key={(entry) => entry.id}>
                          {(entry) => (
                            <View
                              style={{
                                ...row,
                                alignItems: "flex-start",
                                gap: space[8],
                              }}
                            >
                              <UserFace size={avatar.md} />
                              <View
                                style={{ flex: 1, minWidth: 0, gap: space[4] }}
                              >
                                <View
                                  style={{
                                    ...row,
                                    alignItems: "baseline",
                                    gap: space[8],
                                  }}
                                >
                                  <Label variant="small" weight={weight.strong}>
                                    {uiText("me")}
                                  </Label>
                                  <Label variant="small" tone="muted">
                                    {`${runDay(entry().createdAt)} ${clockTime(entry().createdAt)}`}
                                  </Label>
                                </View>
                                <Label>{entry().text}</Label>
                                <Label
                                  variant="small"
                                  tone={
                                    entry().revisionFailed ? "red" : "muted"
                                  }
                                >
                                  {entry().revisionFailed
                                    ? uiText("theBriefCouldntBeUpdated")
                                    : entry().briefVersion
                                      ? uiText("briefUpdatedToV", {
                                          briefVersion: entry().briefVersion,
                                        })
                                      : uiText("updatingTheBrief")}
                                </Label>
                              </View>
                            </View>
                          )}
                        </Each>
                        <View
                          style={{
                            ...row,
                            height: feedbackHeight,
                            gap: space[8],
                            paddingHorizontal: space[12],
                            borderWidth: border.hair,
                            borderColor: c().border,
                            backgroundColor: c().canvas,
                          }}
                        >
                          <Field
                            label={uiText("feedback")}
                            placeholder={uiText("feedbackEGSkipFundingNews")}
                            value={feedbackText()}
                            onChange={(val) => props.onFeedback?.(val)}
                            onSubmit={() => {
                              if (canSendFeedback()) {
                                props.onSendFeedback?.(run().id);
                              }
                            }}
                            style={{
                              flex: 1,
                              height: feedbackHeight - 2 * border.hair,
                              ...textStyle(type("small")),
                              paddingHorizontal: 0,
                              borderWidth: 0,
                            }}
                          />
                          <Button
                            label={uiText("sendFeedback")}
                            icon="send"
                            iconOnly
                            tone="ghost"
                            disabled={!canSendFeedback()}
                            busy={props.sendingFeedback}
                            style={{ marginRight: -space[4] }}
                            onPress={() => props.onSendFeedback?.(run().id)}
                          />
                        </View>
                      </View>
                    </If>
                  </View>
                );
              }}
            </If>
          </View>
        </View>
      </SmoothScroll>

      {/* Phone sharp 0px bottom-sheet run selector */}
      <If when={runPickerOpen()}>
        <Modal
          title={uiText("autoSelectRunTitle")}
          phone
          sheet
          plainSheetHeader
          overPhoneNavigation
          onClose={() => runPickerOpen.set(false)}
        >
          <SmoothScroll style={{ flexShrink: 1 }} scrollbar={false}>
            <View
              testID="legacy-routine-phone-run-sheet"
              style={{
                paddingHorizontal: space[12],
                paddingBottom: space[24],
                borderTopWidth: border.hair,
                borderColor: c().border,
              }}
            >
              {renderRunListItems(() => runPickerOpen.set(false))}
            </View>
          </SmoothScroll>
        </Modal>
      </If>
    </View>
  );
}
