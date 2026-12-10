import type { RoutineSummary, RunView } from "@eta/client-contracts";
import type { SegOption } from "../../ui/seg-control";
import { effect, Scroll, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  formatRunCount,
  formatRunDuration,
  formatRunStamp,
  parseReportBlocks,
  runHeadline,
  runIsOk,
  runStatusBadge,
} from "../../../shared/routines/automations";
import { colors, row } from "../../../shared/theme";
import { avatar, radius, space, weight } from "../../../shared/tokens";
import { CaptainBloomAvatar, Modal, NextText, SegControl } from "../../ui";
import { StatusPill } from "./automations-controls";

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
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const target = () => `routines.${props.routine.id}`;
  follow(target);

  const selectedIdx = signal(0);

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
    const list = runs();
    if (props.initialRunId) {
      const idx = list.findIndex((item) => item.id === props.initialRunId);
      if (idx >= 0) {
        selectedIdx.set(idx);
        return;
      }
    }
    if (selectedIdx() >= list.length) {
      selectedIdx.set(0);
    }
  });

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

  const blocks = () => {
    const run = activeRun();
    if (!run?.report?.trim()) return [];
    return parseReportBlocks(run.report);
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
              onChange={selectedIdx.set}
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
                backgroundColor: c().surface,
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
                  backgroundColor: c().surface,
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
                  <NextText
                    variant="subtitle"
                    tone="ink"
                    weight={weight.strong}
                    style={{ flex: 1 }}
                  >
                    {runHeadline(run())}
                  </NextText>
                  <StatusPill label={badge().label} tone={badge().tone} />
                </View>

                <If when={blocks().length > 0}>
                  <View style={{ gap: space[12] }}>
                    <Each of={blocks()} key={(_, idx) => String(idx)}>
                      {(block) => (
                        <>
                          <If when={block().kind === "heading"}>
                            <NextText
                              variant="small"
                              tone="mutedInk"
                              weight={weight.strong}
                              style={{ paddingTop: space[4] }}
                            >
                              {block().kind === "heading"
                                ? (
                                    block() as {
                                      kind: "heading";
                                      text: string;
                                    }
                                  ).text
                                : ""}
                            </NextText>
                          </If>
                          <If when={block().kind === "paragraph"}>
                            <NextText variant="body" tone="mutedInk">
                              {block().kind === "paragraph"
                                ? (
                                    block() as {
                                      kind: "paragraph";
                                      text: string;
                                    }
                                  ).text
                                : ""}
                            </NextText>
                          </If>
                          <If when={block().kind === "list"}>
                            <View
                              style={{
                                gap: space[4],
                                paddingLeft: space[12],
                              }}
                            >
                              <Each
                                of={
                                  block().kind === "list"
                                    ? (
                                        block() as {
                                          kind: "list";
                                          items: string[];
                                        }
                                      ).items
                                    : []
                                }
                                key={(_, itemIdx) => String(itemIdx)}
                              >
                                {(item) => (
                                  <View
                                    style={{
                                      ...row,
                                      alignItems: "flex-start",
                                      gap: space[8],
                                    }}
                                  >
                                    <NextText variant="body" tone="faint">
                                      •
                                    </NextText>
                                    <NextText
                                      variant="body"
                                      tone="mutedInk"
                                      style={{ flex: 1 }}
                                    >
                                      {item()}
                                    </NextText>
                                  </View>
                                )}
                              </Each>
                            </View>
                          </If>
                          <If when={block().kind === "code"}>
                            <View
                              style={{
                                padding: space[12],
                                borderRadius: radius.md,
                                backgroundColor: c().canvas,
                              }}
                            >
                              <NextText variant="caption" tone="ink" mono>
                                {block().kind === "code"
                                  ? (
                                      block() as {
                                        kind: "code";
                                        text: string;
                                      }
                                    ).text
                                  : ""}
                              </NextText>
                            </View>
                          </If>
                        </>
                      )}
                    </Each>
                  </View>
                </If>

                <If when={blocks().length === 0 && errorBody()}>
                  <View
                    style={{
                      padding: space[12],
                      borderRadius: radius.md,
                      backgroundColor: c().canvas,
                    }}
                  >
                    <NextText variant="small" tone="mutedInk" mono>
                      {errorBody()}
                    </NextText>
                  </View>
                </If>

                <If when={blocks().length === 0 && !errorBody()}>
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
