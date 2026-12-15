import type {
  RunPage,
  RunTrace,
  SpanView,
  TraceDetail,
} from "@eta/client-contracts";
import { Clipboard, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { createFeed, createReading } from "../../../shared/diagnostics-feed";
import {
  computeTraceFrame,
  computeTraceGap,
  duration,
  runTitle,
  spanBarPercent,
  spanName,
  stamp,
} from "../../../shared/diagnostics-format";
import { colors, nextElevation, row } from "../../../shared/theme";
import { border, radius, space, weight } from "../../../shared/tokens";
import { Modal, NextEmptyState, NextText } from "../../ui";
import { NextLogRow } from "./diagnostics-logs";
import {
  SetButton,
  SetPill,
  SetRow,
  SetSection,
  SetStatusBanner,
} from "./settings-primitives";

const timelineModalWidth = 680;
const waterfallTrackWidth = 160;
const waterfallTrackHeight = 8;
const waterfallMinBarPercent = 2;

/**
 * Paginated live host run traces feed (`diagnostics.runs`).
 */
export function useNextRuns(
  revision: () => number,
  lastSpanId: () => number | undefined,
) {
  const host = useHost();
  return createFeed<RunTrace>({
    key: () =>
      `runs:${host.can("diagnostics.runs") ? "yes" : "no"}:${revision()}`,
    moved: () => [lastSpanId(), revision()],
    read: async (before) => {
      if (!host.can("diagnostics.runs")) return { items: [], more: false };
      const page = await host.call<RunPage>("diagnostics", "runs", {
        limit: 50,
        ...(before === undefined ? {} : { before }),
      });
      return { items: page.runs, more: page.more };
    },
  });
}

function runCountsSummary(run: RunTrace): string {
  const parts: string[] = [];
  if (run.modelCalls > 0) {
    parts.push(
      run.modelCalls === 1
        ? uiText("diagnosticsModelCall")
        : uiText("diagnosticsModelCalls", { count: run.modelCalls }),
    );
  }
  if (run.toolCalls > 0) {
    parts.push(
      run.toolCalls === 1
        ? uiText("diagnosticsToolCall")
        : uiText("diagnosticsToolCalls", { count: run.toolCalls }),
    );
  }
  if (run.toolErrors > 0) {
    parts.push(
      run.toolErrors === 1
        ? uiText("diagnosticsToolError")
        : uiText("diagnosticsToolErrors", { count: run.toolErrors }),
    );
  }
  return parts.join(" · ");
}

function spanSubline(span: SpanView): string | undefined {
  const attrs = span.attributes;
  const parts: string[] = [];
  if (
    typeof attrs.inputTokens === "number" ||
    typeof attrs.outputTokens === "number"
  ) {
    parts.push(
      uiText("diagnosticsTokens", {
        input: String(attrs.inputTokens ?? 0),
        output: String(attrs.outputTokens ?? 0),
      }),
    );
  }
  if (typeof attrs.exitCode === "number" && attrs.exitCode !== 0) {
    parts.push(uiText("diagnosticsExit", { code: String(attrs.exitCode) }));
  }
  if (!span.ok) parts.push(uiText("diagnosticsSpanFailed"));
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/**
 * Diagnostics Runs list tab with status pills and timeline drill-in.
 */
export function RunsTab(props: {
  runs: ReturnType<typeof useNextRuns>;
  onOpenRun: (traceId: string) => void;
}) {
  const c = colors();
  return (
    <View testID="next-diagnostics-tab-runs" style={{ gap: space[16] }}>
      <If when={props.runs.problem()}>
        {(err) => (
          <SetStatusBanner
            tone="red"
            text={uiText("diagnosticsRunsDidNotLoad")}
            detail={problemText(err())}
          />
        )}
      </If>

      <SetSection
        searchRowId="diagnostics-runs"
        title={uiText("diagnosticsRuns")}
      >
        <If
          when={props.runs.items().length > 0}
          else={
            <View style={{ padding: space[20] }}>
              <NextEmptyState
                status={props.runs.status()}
                loading={uiText("diagnosticsLoadingRuns")}
                error={{
                  title: uiText("diagnosticsRunsDidNotLoad"),
                  retry: () => props.runs.retry(),
                  retrying: props.runs.retrying(),
                }}
                empty={{
                  title: uiText("diagnosticsNoRuns"),
                  description: uiText("diagnosticsNoRunsHint"),
                }}
              />
            </View>
          }
        >
          <Each of={props.runs.items()} key={(run) => String(run.id)}>
            {(run, idx) => {
              const title = () =>
                runTitle(
                  run().agentId ?? undefined,
                  run().sessionId,
                  run().title,
                );
              const elapsed = () =>
                duration(Math.max(0, run().endedAt - run().startedAt));
              const counts = () => runCountsSummary(run());
              const desc = () =>
                [stamp(run().startedAt), elapsed(), counts()]
                  .filter(Boolean)
                  .join(" · ");
              return (
                <SetRow
                  divider={idx() > 0}
                  testID={`next-diagnostics-run-row-${run().traceId}`}
                  title={title()}
                  titleBadge={
                    <If when={run().status !== "completed"}>
                      <SetPill
                        label={
                          run().status === "failed"
                            ? uiText("diagnosticsRunFailed")
                            : uiText("diagnosticsRunAborted")
                        }
                        tone={run().status === "failed" ? "red" : "warning"}
                      />
                    </If>
                  }
                  description={desc()}
                  trailing={
                    <NextText variant="caption" tone="muted" mono>
                      {elapsed()}
                    </NextText>
                  }
                  onPress={() => props.onOpenRun(run().traceId)}
                />
              );
            }}
          </Each>
        </If>

        <If when={props.runs.more()}>
          <View
            style={{
              ...row,
              justifyContent: "flex-end",
              padding: space[12],
              borderTopWidth: border.hair,
              borderTopColor: c().border,
            }}
          >
            <SetButton
              testID="next-diagnostics-runs-more"
              label={uiText("diagnosticsLoadMore")}
              busy={props.runs.loadingMore()}
              onPress={() => void props.runs.loadMore()}
            />
          </View>
        </If>
      </SetSection>
    </View>
  );
}

/**
 * Trace waterfall + linked logs modal for a single agent/task run.
 */
export function NextRunTimeline(props: {
  traceId: string;
  onClose: () => void;
  onOpenLogs: (traceId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const expandedSpan = signal<string | undefined>(undefined);
  const copiedTrace = signal(false);

  const trace = createReading<TraceDetail>({
    key: () => `trace:${props.traceId}`,
    moved: () => props.traceId,
    read: () =>
      host.call<TraceDetail>("diagnostics", "trace", {
        traceId: props.traceId,
      }),
  });

  const frame = () => computeTraceFrame(trace.value()?.spans ?? []);
  const rootSpan = () =>
    trace.value()?.spans.find((s) => s.kind === "run") ??
    trace.value()?.spans[0];
  const gapMs = () => computeTraceGap(rootSpan(), trace.value()?.spans ?? []);
  const failureReason = () => {
    const failed = trace.value()?.spans.find((s) => !s.ok);
    const err = failed?.attributes.error;
    return typeof err === "string" && err ? err : undefined;
  };

  const copyId = async () => {
    try {
      await Clipboard.writeText(props.traceId);
      copiedTrace.set(true);
    } catch {
      // Clipboard may be unavailable
    }
  };

  return (
    <Modal
      testID="next-diagnostics-run-timeline"
      title={uiText("diagnosticsRun")}
      subtitle={props.traceId}
      subtitleMono
      width={timelineModalWidth}
      onClose={props.onClose}
      headerActions={
        <SetButton
          label={
            copiedTrace() ? uiText("copied") : uiText("diagnosticsCopyTraceId")
          }
          icon={copiedTrace() ? "check" : "copy"}
          tone="quiet"
          onPress={() => void copyId()}
        />
      }
      footer={
        <>
          <SetButton
            label={uiText("diagnosticsRunLogs")}
            onPress={() => {
              props.onOpenLogs(props.traceId);
              props.onClose();
            }}
          />
          <SetButton
            label={uiText("close")}
            tone="primary"
            onPress={props.onClose}
          />
        </>
      }
    >
      <View style={{ gap: space[16] }}>
        <If when={trace.problem()}>
          {(err) => (
            <SetStatusBanner
              tone="red"
              text={uiText("diagnosticsRunDidNotLoad")}
              detail={problemText(err())}
            />
          )}
        </If>

        <If when={failureReason()}>
          {(reason) => (
            <SetStatusBanner
              tone="red"
              text={uiText("diagnosticsRunFailed")}
              detail={reason()}
            />
          )}
        </If>

        <If
          when={trace.value() && (trace.value()?.spans.length ?? 0) > 0}
          else={
            <NextEmptyState
              status={trace.status()}
              loading={uiText("diagnosticsLoadingRun")}
              error={{
                title: uiText("diagnosticsRunDidNotLoad"),
                retry: () => trace.retry(),
                retrying: trace.retrying(),
              }}
              empty={{
                title: uiText("diagnosticsNoTimeline"),
                description: uiText("diagnosticsNoTimelineHint"),
              }}
            />
          }
        >
          <SetSection title={uiText("diagnosticsWholeRun")}>
            <If when={rootSpan()}>
              {(root) => (
                <SetRow
                  title={uiText("diagnosticsStartedAt")}
                  trailing={
                    <NextText variant="small" tone="mutedInk" mono>
                      {`${stamp(root().startedAt)} · ${duration(root().endedAt - root().startedAt)}`}
                    </NextText>
                  }
                />
              )}
            </If>

            <Each of={trace.value()?.spans ?? []} key={(span) => span.spanId}>
              {(span, idx) => {
                const pos = () => spanBarPercent(span(), frame());
                const spanDur = () =>
                  duration(Math.max(0, span().endedAt - span().startedAt));
                const isOpen = () => expandedSpan() === span().spanId;
                const hasAttrs = () =>
                  Object.keys(span().attributes).length > 0;
                return (
                  <View>
                    <SetRow
                      divider={idx() > 0 || Boolean(rootSpan())}
                      title={spanName(span())}
                      titleBadge={
                        !span().ok ? (
                          <SetPill
                            label={uiText("diagnosticsSpanFailed")}
                            tone="red"
                          />
                        ) : undefined
                      }
                      description={spanSubline(span())}
                      onPress={
                        hasAttrs()
                          ? () =>
                              expandedSpan.update((cur) =>
                                cur === span().spanId
                                  ? undefined
                                  : span().spanId,
                              )
                          : undefined
                      }
                      trailing={
                        <View
                          style={{
                            ...row,
                            alignItems: "center",
                            gap: space[8],
                            flexShrink: 0,
                          }}
                        >
                          <View
                            style={{
                              width: waterfallTrackWidth,
                              height: waterfallTrackHeight,
                              borderRadius: radius.sm,
                              backgroundColor: el().recessed,
                              overflow: "hidden",
                              position: "relative",
                            }}
                          >
                            <View
                              style={{
                                position: "absolute",
                                top: 0,
                                bottom: 0,
                                left: `${pos().left}%`,
                                width: `${Math.max(waterfallMinBarPercent, pos().width)}%`,
                                borderRadius: radius.sm,
                                backgroundColor: span().ok ? c().blue : c().red,
                              }}
                            />
                          </View>
                          <NextText
                            variant="caption"
                            tone="muted"
                            mono
                            style={{ width: space[64], textAlign: "right" }}
                          >
                            {spanDur()}
                          </NextText>
                        </View>
                      }
                    />
                    <If when={isOpen()}>
                      <View
                        style={{
                          paddingHorizontal: space[16],
                          paddingVertical: space[8],
                          backgroundColor: el().recessed,
                          borderTopWidth: border.hair,
                          borderTopColor: c().border,
                        }}
                      >
                        <NextText variant="caption" tone="muted" mono>
                          {JSON.stringify(span().attributes, null, 2)}
                        </NextText>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>

            <If when={gapMs() > 0}>
              <SetRow
                divider
                title={uiText("diagnosticsGap")}
                trailing={
                  <NextText
                    variant="caption"
                    tone="muted"
                    mono
                    weight={weight.medium}
                  >
                    {duration(gapMs())}
                  </NextText>
                }
              />
            </If>
          </SetSection>
        </If>

        <If when={(trace.value()?.logs.length ?? 0) > 0}>
          <SetSection title={uiText("diagnosticsRunLogs")}>
            <Each
              of={trace.value()?.logs ?? []}
              key={(entry) => String(entry.id)}
            >
              {(entry, idx) => (
                <NextLogRow entry={entry()} divider={idx() > 0} />
              )}
            </Each>
          </SetSection>
        </If>
      </View>
    </Modal>
  );
}
