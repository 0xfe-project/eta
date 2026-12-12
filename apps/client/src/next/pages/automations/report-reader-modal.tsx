import type { RoutineSummary, RunView } from "@eta/client-contracts";
import type { SegOption } from "../../ui/seg-control";
import { effect, Scroll, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { useAgentMentions } from "../../../services/agent-mentions";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  formatRunCount,
  formatRunDuration,
  formatRunStamp,
  reportBody,
  runHeadline,
  runIsOk,
  runStatusBadge,
} from "../../../shared/routines/automations";
import {
  runStartedByLabel,
  triggerTargetLabel,
} from "../../../shared/routines/schedule";
import { colors, nextElevation, row } from "../../../shared/theme";
import { avatar, radius, space, weight } from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  Modal,
  NextMarkdown,
  NextText,
  SegControl,
} from "../../ui";
import { AutoButton, StatusPill } from "./automations-controls";

// design-value: concept v73 .modal-reading is 880px wide, 80vh tall (max 86vh)
const readingModalWidth = 880;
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
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const agentMentions = useAgentMentions();
  const target = () => `routines.${props.routine.id}`;
  follow(target);

  const selectedRunId = signal<string | undefined>(props.initialRunId);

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

  return (
    <Modal
      testID="next-auto-report-modal"
      title={props.routine.name}
      subtitle={subtitle()}
      subtitleMono
      width={readingModalWidth}
      headerLeading={<CaptainBloomAvatar size={avatar.md} />}
      panelStyle={{
        // design-value: concept v73 .modal-reading height is 80vh
        height: "80%",
        // design-value: concept v73 .modal-reading max-height is 86vh
        maxHeight: "86%",
      }}
      onClose={props.onClose}
    >
      <View style={{ gap: space[16], paddingTop: space[4] }}>
        <If when={runs().length > 0}>
          <Scroll horizontal scrollbar={false}>
            <SegControl
              testID="next-auto-run-selector"
              value={selectedIdx()}
              options={runOptions()}
              onChange={(idx) => {
                const chosen = runs()[idx];
                if (chosen) selectedRunId.set(chosen.id);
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
      </View>
    </Modal>
  );
}
