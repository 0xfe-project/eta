import type {
  BriefView,
  RoutineInfo,
  RoutineResults,
  RoutineSummary,
  RunView,
} from "@eta/client-contracts";
import type { SegOption } from "../../ui/seg-control";
import { effect, Scroll, signal, View } from "nsh";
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
  CaptainBloomAvatar,
  Modal,
  NextMarkdown,
  NextSpinner,
  NextStatusBanner,
  NextText,
  SegControl,
} from "../../ui";
import {
  AutoButton,
  AutoIconButton,
  StatusPill,
  TogglePill,
} from "./automations-controls";

// design-value: concept v73 .modal-reading is 880px wide, 80vh tall (max 86vh)
const readingModalWidth = 880;
// design-value: the brief dialog reads narrower than the report itself
const briefModalWidth = 640;
// design-value: concept v73 .report-doc padding is 18px 22px
const reportDocPadY = 18;
const reportDocPadX = 22;
// design-value: spacious minimum reading height inside the 80vh modal
const reportDocMinHeight = 360;

export function ReportReaderModal(props: {
  routine: RoutineSummary;
  initialRunId?: string;
  canRetry?: boolean;
  retrying?: boolean;
  onRetry?: () => void;
  /** Whether the connection may pause / resume the routine from here. */
  canToggle?: boolean;
  onToggle?: () => void;
  onEdit?: () => void;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const agentMentions = useAgentMentions();
  const target = () => `routines.${props.routine.id}`;
  follow(target);

  const selectedRunId = signal<string | undefined>(props.initialRunId);
  const feedback = signal("");
  const sendingFeedback = signal(false);
  const feedbackError = signal("");
  const readingBrief = signal(false);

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

  const runOptions = (): SegOption<number>[] =>
    runs().map((run, idx) => ({
      value: idx,
      label: formatRunStamp(run.startedAt),
      meta: formatRunDuration(run),
      dotColor:
        run.status === "failed"
          ? c().red
          : run.status === "running"
            ? c().blue
            : runIsOk(run.status)
              ? c().green
              : c().strong,
    }));

  const subtitle = () => `Captain · ${formatRunCount(runs().length)}`;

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

  return (
    <Modal
      testID="next-auto-report-modal"
      title={props.routine.name}
      subtitle={subtitle()}
      subtitleMono
      width={readingModalWidth}
      headerLeading={<CaptainBloomAvatar size={avatar.md} />}
      headerActions={
        props.onEdit || props.onToggle ? (
          <View style={{ ...row, gap: space[8], alignItems: "center" }}>
            <If when={props.onToggle}>
              <View style={{ ...row, gap: space[4], alignItems: "center" }}>
                <NextText variant="caption" tone="muted">
                  {liveInfo().enabled ? uiText("pause") : uiText("resume")}
                </NextText>
                <TogglePill
                  testID="next-auto-report-toggle"
                  on={liveInfo().enabled}
                  disabled={!props.canToggle}
                  label={
                    liveInfo().enabled ? uiText("pause") : uiText("resume")
                  }
                  onToggle={() => props.onToggle?.()}
                />
              </View>
            </If>
            <If when={props.onEdit}>
              <View style={{ ...row, gap: space[4] }}>
                <If when={props.routine.trigger?.provider === "webhook"}>
                  <AutoButton
                    testID="next-auto-report-webhook-btn"
                    label="Webhook"
                    icon="lock"
                    variant="secondary"
                    compact
                    onPress={() => props.onEdit?.()}
                  />
                </If>
                <AutoIconButton
                  testID="next-auto-report-settings-btn"
                  icon="settings"
                  label={uiText("autoRuleSettings")}
                  onPress={() => props.onEdit?.()}
                />
              </View>
            </If>
          </View>
        ) : undefined
      }
      panelStyle={{
        // design-value: concept v73 .modal-reading height is 80vh
        height: "80%",
        // design-value: concept v73 .modal-reading max-height is 86vh
        maxHeight: "86%",
      }}
      onClose={props.onClose}
    >
      <View style={{ gap: space[16], paddingTop: space[4] }}>
        <If when={props.routine.trigger}>
          {(trigger) => (
            <View testID={`next-auto-observation-${props.routine.id}`}>
              <NextText variant="caption" tone="muted" lines={2}>
                {routineTriggerObservation(trigger())}
              </NextText>
            </View>
          )}
        </If>
        <If when={currentBrief()}>
          {(brief) => (
            <View
              testID="next-auto-brief-header"
              style={{
                ...row,
                gap: space[8],
                alignItems: "center",
                paddingVertical: space[4],
                paddingHorizontal: space[12],
                borderRadius: radius.lg,
                backgroundColor: c().canvas,
                borderWidth: border.hair,
                borderColor: c().border,
              }}
            >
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
                label={uiText("readBrief")}
                variant="quiet"
                compact
                onPress={() => readingBrief.set(true)}
              />
            </View>
          )}
        </If>

        <If when={runs().length > 0}>
          <Scroll horizontal scrollbar={false}>
            <SegControl
              testID="next-auto-run-selector"
              value={selectedIdx()}
              options={runOptions()}
              onChange={(idx) => {
                const chosen = runs()[idx];
                if (chosen) {
                  selectedRunId.set(chosen.id);
                  feedback.set("");
                  feedbackError.set("");
                }
              }}
            />
          </Scroll>
        </If>

        <If
          when={activeRun()}
          else={
            <View
              style={{
                minHeight: reportDocMinHeight,
                paddingVertical: reportDocPadY,
                paddingHorizontal: reportDocPadX,
                borderRadius: radius.lg,
                ...nextElevation(c()).surfaceStyle,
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
            return (
              <View
                testID="next-auto-report-doc"
                style={{
                  minHeight: reportDocMinHeight,
                  paddingVertical: reportDocPadY,
                  paddingHorizontal: reportDocPadX,
                  borderRadius: radius.lg,
                  ...nextElevation(c()).surfaceStyle,
                  gap: space[12],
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
                      <StatusPill
                        label={runStartedByLabel(run().startedBy)}
                        tone={run().startedBy === "trigger" ? "blue" : "muted"}
                      />
                      <If
                        when={
                          run().startedBy === "trigger"
                            ? props.routine.trigger
                            : undefined
                        }
                      >
                        {(trigger) => (
                          <NextText variant="caption" tone="muted" mono>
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
                      padding: space[12],
                      borderRadius: radius.md,
                      backgroundColor: c().canvas,
                      gap: space[12],
                    }}
                  >
                    <NextText variant="small" tone="mutedInk" mono>
                      {errorBody()}
                    </NextText>
                    <If
                      when={
                        (run().status === "failed" ||
                          run().status === "skipped") &&
                        props.onRetry
                      }
                    >
                      <View style={{ ...row }}>
                        <AutoButton
                          testID="next-auto-report-retry-btn"
                          label={uiText("retry")}
                          variant="secondary"
                          icon="play"
                          compact
                          disabled={!props.canRetry || props.retrying}
                          onPress={() => props.onRetry?.()}
                        />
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

        <If when={activeRun() && activeRun()!.status !== "running"}>
          <View
            testID="next-auto-feedback-section"
            style={{
              ...nextElevation(c()).surfaceStyle,
              borderRadius: radius.lg,
              padding: space[16],
              gap: space[12],
            }}
          >
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              <NextText
                variant="caption"
                tone="mutedInk"
                weight={weight.strong}
              >
                {uiText("feedback")}
              </NextText>
              <If when={isRevising()}>
                <View style={{ ...row, gap: space[4] }}>
                  <NextSpinner size={icon.sm} tone="blue" />
                  <NextText variant="caption" tone="blue">
                    {uiText("updatingTheBrief")}
                  </NextText>
                </View>
              </If>
            </View>

            <If when={(activeRun()?.feedback.length ?? 0) > 0}>
              <View style={{ gap: space[8] }}>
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
                          ...nextElevation(c()).cardStyle,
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
              style={{ ...row, gap: space[8], alignItems: "center" }}
            >
              <Input
                testID="next-auto-feedback-input"
                accessibilityLabel={uiText("feedback")}
                value={feedback()}
                placeholder={uiText("feedbackEGSkipFundingNews")}
                onChange={({ value }) => feedback.set(value)}
                onSubmit={() => void sendFeedback()}
                focusStyle={{ borderColor: c().strong }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: control.lg,
                  paddingHorizontal: space[12],
                  color: c().ink,
                  placeholderColor: c().faint,
                  backgroundColor: c().canvas,
                  fontFamily: fontFamily(fonts().interface, nextSansFont),
                  ...textStyle(type("small")),
                  borderWidth: border.hair,
                  borderColor: c().border,
                  borderRadius: radius.md,
                }}
              />
              <AutoButton
                testID="next-auto-feedback-send"
                label={uiText("sendFeedback")}
                icon="send"
                variant="primary"
                compact
                disabled={!canSend()}
                onPress={() => void sendFeedback()}
              />
            </View>
          </View>
        </If>

        <If when={readingBrief() ? currentBrief() : undefined}>
          {(brief) => (
            <Modal
              testID="next-auto-brief-modal"
              title={uiText("routineBrief")}
              subtitle={uiText("briefV", { value1: brief().version })}
              subtitleMono
              width={briefModalWidth}
              onClose={() => readingBrief.set(false)}
            >
              <NextMarkdown
                text={{ text: brief().text, mentions: agentMentions() }}
                label={uiText("routineBrief")}
              />
            </Modal>
          )}
        </If>
      </View>
    </Modal>
  );
}
