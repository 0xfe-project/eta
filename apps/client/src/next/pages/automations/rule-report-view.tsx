import type {
  BriefView,
  RoutineInfo,
  RoutineResults,
  RoutineSummary,
  RunView,
} from "@eta/client-contracts";
import { effect, signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { useAgentMentions } from "../../../services/agent-mentions";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  canSubmitRunFeedback,
  feedbackRevisionMeta,
  formatRunCount,
  formatRunDuration,
  formatRunStamp,
  reportBody,
  routineTriggerObservation,
  runHeadline,
  runIsOk,
  runStatusBadge,
} from "../../../shared/routines/automations";
import {
  runStartedByLabel,
  triggerTargetLabel,
} from "../../../shared/routines/schedule";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  icon,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextMarkdown,
  NextSpinner,
  NextStatusBanner,
  NextText,
} from "../../ui";
import { AutoButton, StatusDot, StatusPill } from "./automations-controls";

const reportMaxWidth = 960;
const runsRailWidth = 220;
const runsRailRowHeight = 36;
const reportDocMinHeight = 280;

export function RuleReportView(props: {
  routine: RoutineSummary;
  initialRunId?: string;
  canRetry?: boolean;
  retrying?: boolean;
  phone?: boolean;
  onRetry?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const fonts = Fonts();
  const type = textFaces();
  const agentMentions = useAgentMentions();
  const target = () => `routines.${props.routine.id}`;
  follow(target);

  const selectedRunId = signal<string | undefined>(props.initialRunId);
  const feedback = signal("");
  const sendingFeedback = signal(false);
  const feedbackError = signal("");
  const briefExpanded = signal(false);

  const liveInfo = () =>
    host.section<RoutineInfo>(target(), "info") ?? props.routine;
  const isRevising = () => Boolean(liveInfo().revising);
  const canFeedbackOp = () =>
    host.can("routines.feedback") || host.state().ops.length === 0;
  const briefs = () => host.list<BriefView>(target(), "briefs");
  const currentBrief = () => briefs()[0];

  const fullRuns = () => host.list<RunView>(target(), "runs");
  const runs = (): RunView[] => {
    const detailed = fullRuns();
    if (detailed.length > 0) return detailed;
    return props.routine.runs.map((item) => ({
      ...item,
      report: null,
      error: null,
      seenAt: null,
      feedback: [],
    }));
  };

  effect(() => {
    if (props.initialRunId) {
      selectedRunId.set(props.initialRunId);
    }
  });

  const selectedIdx = () => {
    const list = runs();
    if (list.length === 0) return 0;
    const currentId = selectedRunId();
    if (currentId) {
      const idx = list.findIndex((item) => item.id === currentId);
      if (idx >= 0) return idx;
    }
    return 0;
  };

  const activeRun = () => runs()[selectedIdx()];

  const runDotTone = (run: RunView): "green" | "blue" | "red" | "strong" =>
    run.status === "failed"
      ? "red"
      : run.status === "running"
        ? "blue"
        : runIsOk(run.status)
          ? "green"
          : "strong";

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

  const canSend = () =>
    canSubmitRunFeedback({
      runStatus: activeRun()?.status,
      text: feedback(),
      revising: isRevising(),
      sending: sendingFeedback(),
      canFeedback: canFeedbackOp(),
    });

  async function sendFeedback() {
    const run = activeRun();
    if (!run || !canSend()) return;
    const targetRoutineId = props.routine.id;
    const targetRunId = run.id;
    const trimmed = feedback().trim();
    sendingFeedback.set(true);
    feedbackError.set("");
    try {
      await host.call<RoutineResults["feedback"]>("routines", "feedback", {
        routineId: targetRoutineId,
        runId: targetRunId,
        text: trimmed,
      });
      if (activeRun()?.id === targetRunId) {
        feedback.set("");
      }
    } catch (error) {
      feedbackError.set(problemText(error));
    } finally {
      sendingFeedback.set(false);
    }
  }

  function prefillFixFeedback() {
    const run = activeRun();
    if (!run) return;
    const reason = run.error?.trim() || runHeadline(run);
    if (!feedback().trim()) {
      feedback.set(`Fix failure: ${reason}`);
    }
  }

  return (
    <View
      testID="next-auto-report-view"
      style={{
        width: "100%",
        maxWidth: reportMaxWidth,
        gap: space[20],
        ...(props.phone
          ? {}
          : { ...row, alignItems: "flex-start", gap: space[20] }),
      }}
    >
      {/* Left 220px vertical Recent Runs rail */}
      <If when={runs().length > 0}>
        <View
          testID="next-auto-runs-rail"
          style={{
            width: props.phone ? "100%" : runsRailWidth,
            flexShrink: 0,
            gap: space[8],
          }}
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
              tone="faint"
              weight={weight.strong}
              tracking="caps"
              mono
            >
              {uiText("autoRecentRuns")}
            </NextText>
            <NextText variant="caption" tone="faint" mono tabular>
              {formatRunCount(runs().length)}
            </NextText>
          </View>
          <View
            testID="next-auto-run-selector"
            role="listbox"
            accessibilityLabel={uiText("autoRecentRuns")}
            style={{
              backgroundColor: el().recessed,
              borderWidth: border.hair,
              borderColor: c().border,
              borderRadius: radius.lg,
              borderCurve: "continuous",
              overflow: "hidden",
            }}
          >
            <Each
              of={runs().map((run, idx) => ({ run, idx }))}
              key={(entry) => entry.run.id}
            >
              {(entry) => {
                const isSelected = () => entry().idx === selectedIdx();
                const isFirst = () => entry().idx === 0;
                const run = () => entry().run;
                return (
                  <View
                    testID={`next-auto-run-rail-item-${run().id}`}
                    role="option"
                    accessibilityLabel={formatRunStamp(run().startedAt)}
                    accessibilityState={{ selected: isSelected() }}
                    onPress={() => {
                      selectedRunId.set(run().id);
                      feedback.set("");
                      feedbackError.set("");
                    }}
                    hoverStyle={
                      isSelected()
                        ? undefined
                        : { backgroundColor: c().selectedSoft }
                    }
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      height: runsRailRowHeight,
                      paddingHorizontal: space[12],
                      gap: space[8],
                      backgroundColor: isSelected()
                        ? c().canvas
                        : "transparent",
                      borderTopWidth: isFirst() ? 0 : border.hair,
                      borderTopColor: c().border,
                      cursor: "pointer",
                    }}
                  >
                    <StatusDot tone={runDotTone(run())} />
                    <NextText
                      variant="caption"
                      tone={isSelected() ? "ink" : "muted"}
                      weight={isSelected() ? weight.strong : weight.regular}
                      mono
                      tabular
                      lines={1}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {formatRunStamp(run().startedAt)}
                    </NextText>
                    <NextText
                      variant="caption"
                      tone="faint"
                      mono
                      tabular
                      lines={1}
                    >
                      {formatRunDuration(run())}
                    </NextText>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </If>

      {/* Right reading & feedback column */}
      <View style={{ flex: 1, minWidth: 0, width: "100%", gap: space[16] }}>
        <If when={props.routine.trigger}>
          {(trigger) => (
            <View testID={`next-auto-observation-${props.routine.id}`}>
              <NextText variant="caption" tone="muted" lines={2}>
                {routineTriggerObservation(trigger())}
              </NextText>
            </View>
          )}
        </If>

        {/* Inline collapsible Brief vN disclosure (zero nested modal) */}
        <If when={currentBrief()}>
          {(brief) => (
            <View
              testID="next-auto-brief-header"
              style={{
                backgroundColor: c().canvas,
                borderWidth: border.hair,
                borderColor: c().border,
                borderRadius: radius.lg,
                borderCurve: "continuous",
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  ...row,
                  minHeight: control.md,
                  gap: space[8],
                  paddingVertical: space[4],
                  paddingHorizontal: space[12],
                }}
              >
                <KubaiIcon
                  name={briefExpanded() ? "down" : "right"}
                  sm
                  tone="muted"
                />
                <NextText
                  variant="caption"
                  tone="mutedInk"
                  weight={weight.strong}
                  mono
                >
                  {uiText("briefV", { value1: brief().version })}
                </NextText>
                <NextText
                  variant="caption"
                  tone="muted"
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {brief().text}
                </NextText>
                <AutoButton
                  testID="next-auto-brief-read-btn"
                  label={
                    briefExpanded()
                      ? uiText("autoHideBrief")
                      : uiText("readBrief")
                  }
                  variant="quiet"
                  compact
                  onPress={() => briefExpanded.set(!briefExpanded())}
                />
              </View>
              <If when={briefExpanded()}>
                <View
                  testID="next-auto-brief-body"
                  style={{
                    borderTopWidth: border.hair,
                    borderTopColor: c().border,
                    backgroundColor: el().recessed,
                    paddingVertical: space[12],
                    paddingHorizontal: space[16],
                  }}
                >
                  <NextMarkdown
                    text={{ text: brief().text, mentions: agentMentions() }}
                    label={uiText("routineBrief")}
                  />
                </View>
              </If>
            </View>
          )}
        </If>

        {/* Report document */}
        <If
          when={activeRun()}
          else={
            <View
              style={{
                minHeight: reportDocMinHeight,
                paddingVertical: space[24],
                paddingHorizontal: space[20],
                borderRadius: radius.lg,
                borderWidth: border.hair,
                borderColor: c().border,
                backgroundColor: c().canvas,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <NextText variant="small" tone="muted">
                {uiText("autoNoReportsYet")}
              </NextText>
            </View>
          }
        >
          {(run) => {
            const badge = () => runStatusBadge(run());
            const isFailed = () => run().status === "failed";
            const isSkipped = () => run().status === "skipped";
            return (
              <View
                testID="next-auto-report-doc"
                style={{
                  minHeight: reportDocMinHeight,
                  paddingVertical: space[20],
                  paddingHorizontal: space[24],
                  borderRadius: radius.lg,
                  borderCurve: "continuous",
                  borderWidth: border.hair,
                  borderColor: c().border,
                  backgroundColor: c().canvas,
                  gap: space[16],
                }}
              >
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: space[12],
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                    <NextText
                      variant="subtitle"
                      tone="ink"
                      weight={weight.strong}
                    >
                      {runHeadline(run())}
                    </NextText>
                    <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                      <NextText variant="caption" tone="muted" mono tabular>
                        {`${uiText("autoTriggeredBy", { source: runStartedByLabel(run().startedBy) })} · ${formatRunDuration(run())}`}
                      </NextText>
                      <If
                        when={
                          run().startedBy === "trigger"
                            ? props.routine.trigger
                            : undefined
                        }
                      >
                        {(trigger) => (
                          <NextText variant="caption" tone="faint" mono>
                            {triggerTargetLabel(trigger())}
                          </NextText>
                        )}
                      </If>
                    </View>
                  </View>
                  <StatusPill label={badge().label} tone={badge().tone} />
                </View>

                <If when={markdownBody()}>
                  {(body) => (
                    <NextMarkdown
                      text={{ text: body(), mentions: agentMentions() }}
                      label={runHeadline(run())}
                      streaming={run().status === "running"}
                    />
                  )}
                </If>

                <If when={!markdownBody() && errorBody()}>
                  <View
                    style={{
                      padding: space[16],
                      borderRadius: radius.md,
                      backgroundColor: isFailed() ? c().redFill : el().recessed,
                      gap: space[12],
                    }}
                  >
                    <NextText
                      variant="small"
                      tone={isFailed() ? "red" : "mutedInk"}
                      mono
                    >
                      {errorBody()}
                    </NextText>
                    <If when={(isFailed() || isSkipped()) && props.onRetry}>
                      <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                        <AutoButton
                          testID="next-auto-report-retry-btn"
                          label={uiText("retry")}
                          variant="secondary"
                          icon="play"
                          compact
                          disabled={!props.canRetry || props.retrying}
                          onPress={() => props.onRetry?.()}
                        />
                        <If when={isFailed()}>
                          <AutoButton
                            testID="next-auto-report-fix-btn"
                            label={uiText("autoFixWithFeedback")}
                            variant="quiet"
                            compact
                            onPress={prefillFixFeedback}
                          />
                        </If>
                      </View>
                    </If>
                  </View>
                </If>

                <If when={!markdownBody() && !errorBody()}>
                  <NextText variant="small" tone="muted">
                    {run().status === "running"
                      ? runHeadline(run())
                      : uiText("noReport")}
                  </NextText>
                </If>
              </View>
            );
          }}
        </If>

        {/* Feedback history + composer */}
        <If when={activeRun() && activeRun()!.status !== "running"}>
          <View testID="next-auto-feedback-section" style={{ gap: space[12] }}>
            <If when={(activeRun()?.feedback.length ?? 0) > 0 || isRevising()}>
              <View style={{ gap: space[8] }}>
                <If when={isRevising()}>
                  <View style={{ ...row, gap: space[4] }}>
                    <NextSpinner size={icon.sm} tone="blue" />
                    <NextText variant="caption" tone="blue">
                      {uiText("updatingTheBrief")}
                    </NextText>
                  </View>
                </If>
                <Each
                  of={activeRun()?.feedback ?? []}
                  key={(entry) => entry.id}
                >
                  {(entry) => {
                    const status = () => feedbackRevisionMeta(entry());
                    return (
                      <View
                        testID={`next-auto-feedback-item-${entry().id}`}
                        style={{
                          borderWidth: border.hair,
                          borderColor: c().border,
                          backgroundColor: c().canvas,
                          borderRadius: radius.md,
                          padding: space[12],
                          gap: space[4],
                        }}
                      >
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                          }}
                        >
                          <View style={{ ...row, gap: space[8] }}>
                            <View
                              style={{
                                width: avatar.md,
                                height: avatar.md,
                                borderRadius: radius.pill,
                                backgroundColor: c().selected,
                                alignItems: "center",
                                justifyContent: "center",
                                flexShrink: 0,
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone="ink"
                                weight={weight.strong}
                              >
                                {uiText("me").slice(0, 1).toUpperCase()}
                              </NextText>
                            </View>
                            <NextText variant="small" weight={weight.strong}>
                              {uiText("me")}
                            </NextText>
                          </View>
                          <NextText variant="caption" tone="faint" mono tabular>
                            {formatRunStamp(entry().createdAt)}
                          </NextText>
                        </View>
                        <NextText variant="small" tone="ink">
                          {entry().text}
                        </NextText>
                        <NextText variant="caption" tone={status().tone}>
                          {status().label}
                        </NextText>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>

            <If when={feedbackError()}>
              <NextStatusBanner
                testID="next-auto-feedback-error"
                tone="danger"
                compact
                message={feedbackError()}
              />
            </If>

            <View
              testID="next-auto-feedback-form"
              style={{
                ...el().composerStyle,
                borderRadius: radius.lg,
                borderCurve: "continuous",
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  ...row,
                  gap: space[8],
                  paddingHorizontal: space[12],
                  paddingVertical: space[8],
                  alignItems: "center",
                }}
              >
                <Input
                  testID="next-auto-feedback-input"
                  accessibilityLabel={uiText("feedback")}
                  value={feedback()}
                  placeholder={uiText("autoFeedbackPlaceholder")}
                  onChange={({ value }) => feedback.set(value)}
                  onSubmit={() => void sendFeedback()}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: control.md,
                    color: c().ink,
                    placeholderColor: c().faint,
                    backgroundColor: "transparent",
                    fontFamily: fontFamily(fonts().interface, nextSansFont),
                    ...textStyle(type("small")),
                  }}
                />
                <AutoButton
                  testID="next-auto-feedback-send"
                  label={uiText("autoReviseBrief")}
                  icon="send"
                  variant="primary"
                  compact
                  disabled={!canSend()}
                  onPress={() => void sendFeedback()}
                />
              </View>
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}
