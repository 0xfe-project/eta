import type {
  SessionViewSections,
  TaskRunUsage,
  TaskRunView,
  TaskTokenTotals,
  TaskUsageView,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { followSession, useHost } from "../../../services/host";
import {
  foldSubtaskUsageRuns,
  formatRunDuration,
  formatRunModelLabel,
  normalizeUsageView,
  OPEN_RUN_STATUSES,
  ownOnlyUsageView,
  reportedUsageModels,
  runAverageOutputRate,
  runDurationMs,
  sumTokenTotals,
} from "../../../shared/task-usage";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  formatInt,
  formatTokens,
  reportedTaskTokens,
} from "../../../shared/usage-format";
import {
  KubaiIcon,
  NextChromeText,
  nextLinesTooltip,
  NextText,
} from "../../ui";

const metricMinWidth = 88;
const runColWidth = 96;
const tookColWidth = 56;
const tokensColWidth = 68;
const rateColWidth = 56;
// design-value: 6px live run status dot in usage metric row
const liveDotSize = 6;

function fmtRuns(count: number): string {
  return count === 1 ? uiText("usageRun") : uiText("usageRuns", { count });
}

function RunMetricRow(props: {
  run: TaskRunUsage;
  number?: number;
  parent: boolean;
  liveRate?: number;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());

  const isGoing = () => OPEN_RUN_STATUSES.has(props.run.status);
  const agentName = () =>
    props.run.agentId
      ? (host.agent(props.run.agentId)?.name ?? props.run.agentId)
      : uiText("theExecutor");
  const rateText = () => {
    if (isGoing() && props.liveRate !== undefined) {
      return `${props.liveRate.toFixed(1)}`;
    }
    return runAverageOutputRate(props.run)?.toFixed(1) ?? "—";
  };

  return (
    <View
      testID={`next-usage-run-${props.run.runId}`}
      style={{
        ...row,
        gap: space[8],
        paddingVertical: space[4],
        paddingHorizontal: space[8],
        borderRadius: radius.sm,
        backgroundColor: isGoing() ? el().recessed : "transparent",
      }}
    >
      <View
        style={{ ...row, width: runColWidth, gap: space[4], flexShrink: 0 }}
      >
        <If when={isGoing()}>
          <View
            style={{
              width: liveDotSize,
              height: liveDotSize,
              borderRadius: radius.pill,
              backgroundColor: c().green,
              flexShrink: 0,
            }}
          />
        </If>
        <If when={props.parent && props.number !== undefined}>
          <NextText variant="caption" tone="faint" mono>
            {`#${props.number}`}
          </NextText>
        </If>
        <NextText variant="caption" tone="ink" lines={1} style={{ flex: 1 }}>
          {agentName()}
        </NextText>
        <If when={props.run.mentioned}>
          <NextText variant="caption" tone="muted">
            {uiText("usageMentioned")}
          </NextText>
        </If>
      </View>

      <NextText
        variant="caption"
        tone="mutedInk"
        mono
        lines={1}
        style={{ flex: 1, minWidth: 0 }}
      >
        {props.run.tokens ? formatRunModelLabel(props.run) : "—"}
      </NextText>

      <NextText
        variant="caption"
        tone="muted"
        mono
        style={{ width: tookColWidth, textAlign: "right", flexShrink: 0 }}
      >
        {formatRunDuration(runDurationMs(props.run))}
      </NextText>

      <NextText
        variant="caption"
        tone={props.run.tokens ? "ink" : "faint"}
        mono
        style={{ width: tokensColWidth, textAlign: "right", flexShrink: 0 }}
      >
        {props.run.tokens ? formatTokens(props.run.tokens.total) : "—"}
      </NextText>

      <NextText
        variant="caption"
        tone={isGoing() ? "green" : "muted"}
        mono
        style={{
          width: rateColWidth,
          textAlign: "right",
          flexShrink: 0,
        }}
      >
        {rateText()}
      </NextText>
    </View>
  );
}

/**
 * Progressive-disclosure per-task Usage breakdown showing totals, per-model split,
 * and per-run table with >3 subtask folding and live token/s readout.
 */
export function NextTaskUsageSection(props: {
  taskId: string;
  childCount: number;
  taskRuns?: readonly TaskRunView[];
  defaultOpen?: boolean;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());

  const open = signal(props.defaultOpen ?? false);
  const includeSubtasks = signal(true);
  const unfoldedTaskIds = signal<string[]>([]);

  const isParent = () => props.childCount > 0;

  const rawUsage = () =>
    host.section<TaskUsageView>(`tasks.${props.taskId}`, "usage");

  const normalized = (): TaskUsageView | undefined => {
    const raw = rawUsage();
    if (!raw) return undefined;
    const norm = normalizeUsageView(raw);
    return !isParent() || includeSubtasks()
      ? norm
      : ownOnlyUsageView(norm, props.taskId);
  };

  const goingSessionId = () => {
    const view = normalized();
    const active = view?.runs.find((run) => OPEN_RUN_STATUSES.has(run.status));
    if (!active) return undefined;
    return (
      props.taskRuns?.find((entry) => entry.id === active.runId)?.sessionId ??
      host.tasks().find((t) => t.id === active.taskId)?.usage?.liveSessionId
    );
  };

  followSession(() => goingSessionId() ?? undefined);

  const liveRate = () => {
    const sid = goingSessionId();
    if (!sid) return undefined;
    const val = host.section<SessionViewSections["rate"]>(
      `sessions.${sid}`,
      "rate",
    )?.tokensPerSec;
    if (!val || !Number.isFinite(val)) return undefined;
    return Math.round(val * 10) / 10;
  };

  const taskNumberOf = (taskId: string) =>
    host.tasks().find((item) => item.id === taskId)?.number;

  return (
    <If when={rawUsage() && rawUsage()!.totals.runs > 0}>
      {() => {
        const view = () => normalized()!;
        const totals = () => view().totals;
        const models = () => reportedUsageModels(view());
        const runRows = () =>
          foldSubtaskUsageRuns(
            view().runs,
            isParent() && includeSubtasks(),
            unfoldedTaskIds(),
          );
        const reported = () =>
          reportedTaskTokens(totals().tokens, totals().runs);

        const headerBadge = () => {
          const tok = reported();
          if (!tok) return fmtRuns(totals().runs);
          return `${formatTokens(tok.total)} tok · ${fmtRuns(totals().runs)}`;
        };

        return (
          <View
            testID="next-task-usage-section"
            style={{
              gap: space[8],
              padding: space[12],
              borderRadius: radius.lg,
              borderWidth: border.hair,
              borderColor: el().surfaceBorder,
              ...el().surfaceStyle,
            }}
          >
            {/* Header Toggle */}
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              <View
                testID="next-task-usage-toggle"
                role="button"
                accessibilityLabel={uiText("usageTitle")}
                accessibilityState={{ expanded: open() }}
                onPress={() => open.set(!open())}
                hoverStyle={{ opacity: opacity.hover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[8],
                  flex: 1,
                  minWidth: 0,
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <KubaiIcon
                    name={open() ? "down" : "right"}
                    sm
                    tone="mutedInk"
                  />
                  <NextText variant="small" weight={weight.strong}>
                    {uiText("usageTitle")}
                  </NextText>
                  <NextText variant="caption" tone="muted" mono>
                    {headerBadge()}
                  </NextText>
                </NextChromeText>
              </View>

              <If when={isParent()}>
                <View
                  testID="next-task-usage-include-subtasks"
                  role="button"
                  accessibilityLabel={uiText("usageIncludeSubtasks")}
                  accessibilityState={{ checked: includeSubtasks() }}
                  onPress={() => includeSubtasks.set(!includeSubtasks())}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    ...(includeSubtasks()
                      ? el().cardStyle
                      : el().cardGhostStyle),
                    cursor: "pointer",
                  }}
                >
                  <NextChromeText>
                    <NextText
                      variant="caption"
                      tone={includeSubtasks() ? "ink" : "muted"}
                      weight={weight.medium}
                    >
                      {uiText("usageIncludeSubtasks")}
                    </NextText>
                  </NextChromeText>
                </View>
              </If>
            </View>

            <If when={open()}>
              <View style={{ gap: space[12], paddingTop: space[4] }}>
                {/* Totals grid */}
                <If
                  when={reported()}
                  else={
                    <NextText variant="caption" tone="muted">
                      {totals().runs === 0
                        ? uiText("usageNoOwnRuns")
                        : uiText("usageNoData")}
                    </NextText>
                  }
                >
                  {(tok) => (
                    <View
                      testID="next-usage-totals"
                      style={{
                        ...row,
                        flexWrap: "wrap",
                        gap: space[12],
                        padding: space[8],
                        borderRadius: radius.md,
                        ...el().cardStyle,
                      }}
                    >
                      <View
                        style={{ minWidth: metricMinWidth, gap: space[2] }}
                        tooltip={nextLinesTooltip([
                          uiText("usageExact", {
                            count: formatInt(tok().total),
                          }),
                          uiText("usageBreakdown", {
                            input: formatInt(tok().input),
                            output: formatInt(tok().output),
                            cache: formatInt(
                              tok().cacheRead + tok().cacheWrite,
                            ),
                          }),
                        ])}
                      >
                        <NextText variant="caption" tone="muted">
                          {uiText("usageTotal")}
                        </NextText>
                        <NextText variant="body" weight={weight.strong} mono>
                          {formatTokens(tok().total)}
                        </NextText>
                      </View>
                      <View style={{ minWidth: metricMinWidth, gap: space[2] }}>
                        <NextText variant="caption" tone="muted">
                          {uiText("usageInput")}
                        </NextText>
                        <NextText variant="small" mono>
                          {formatTokens(tok().input)}
                        </NextText>
                      </View>
                      <View style={{ minWidth: metricMinWidth, gap: space[2] }}>
                        <NextText variant="caption" tone="muted">
                          {uiText("usageOutput")}
                        </NextText>
                        <NextText variant="small" mono>
                          {formatTokens(tok().output)}
                        </NextText>
                      </View>
                      <View style={{ minWidth: metricMinWidth, gap: space[2] }}>
                        <NextText variant="caption" tone="muted">
                          {uiText("usageCache")}
                        </NextText>
                        <NextText variant="small" mono>
                          {formatTokens(tok().cacheRead + tok().cacheWrite)}
                        </NextText>
                      </View>
                      <If when={liveRate() !== undefined}>
                        <View
                          style={{ minWidth: metricMinWidth, gap: space[2] }}
                        >
                          <NextText variant="caption" tone="green">
                            {uiText("usageNow")}
                          </NextText>
                          <NextText
                            variant="small"
                            tone="green"
                            weight={weight.strong}
                            mono
                          >
                            {uiText("usageRate", {
                              rate: liveRate()!.toFixed(1),
                            })}
                          </NextText>
                        </View>
                      </If>
                    </View>
                  )}
                </If>

                {/* By model */}
                <If when={models().length > 0}>
                  <View testID="next-usage-models" style={{ gap: space[4] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.medium}
                    >
                      {uiText("usageByModel")}
                    </NextText>
                    <Each of={models()} key={(m) => `${m.provider}:${m.model}`}>
                      {(m) => (
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            ...el().cardStyle,
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone="ink"
                            mono
                            lines={1}
                            style={{ flex: 1 }}
                          >
                            {m().model}
                          </NextText>
                          <NextText variant="caption" tone="muted" mono>
                            {fmtRuns(m().runs)}
                          </NextText>
                          <NextText
                            variant="caption"
                            tone="ink"
                            weight={weight.medium}
                            mono
                          >
                            {m().tokens ? formatTokens(m().tokens!.total) : "—"}
                          </NextText>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>

                {/* By run */}
                <If when={runRows().length > 0}>
                  <View testID="next-usage-runs" style={{ gap: space[4] }}>
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        paddingHorizontal: space[8],
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="faint"
                        style={{ width: runColWidth, flexShrink: 0 }}
                      >
                        {uiText("usageRunColumn")}
                      </NextText>
                      <NextText
                        variant="caption"
                        tone="faint"
                        style={{ flex: 1, minWidth: 0 }}
                      >
                        {uiText("usageModel")}
                      </NextText>
                      <NextText
                        variant="caption"
                        tone="faint"
                        style={{
                          width: tookColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {uiText("usageTook")}
                      </NextText>
                      <NextText
                        variant="caption"
                        tone="faint"
                        style={{
                          width: tokensColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {uiText("usageTokens")}
                      </NextText>
                      <NextText
                        variant="caption"
                        tone="faint"
                        style={{
                          width: rateColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {uiText("usageRateColumn")}
                      </NextText>
                    </View>

                    <Each of={runRows()} key={(entry) => entry.run.runId}>
                      {(entry) => (
                        <If
                          when={entry().folded}
                          else={
                            <RunMetricRow
                              run={entry().run}
                              number={taskNumberOf(entry().run.taskId)}
                              parent={isParent() && includeSubtasks()}
                              liveRate={liveRate()}
                            />
                          }
                        >
                          {(foldedRuns) => {
                            const foldedTokens = () =>
                              foldedRuns().reduce<TaskTokenTotals | null>(
                                (acc, r) => sumTokenTotals(acc, r.tokens),
                                null,
                              );
                            const num = () => taskNumberOf(entry().run.taskId);
                            return (
                              <View
                                testID={`next-usage-folded-${entry().run.taskId}`}
                                role="button"
                                onPress={() =>
                                  unfoldedTaskIds.set([
                                    ...unfoldedTaskIds(),
                                    entry().run.taskId,
                                  ])
                                }
                                hoverStyle={{ backgroundColor: el().cardHover }}
                                focusVisibleStyle={focusRing(c())}
                                style={{
                                  ...row,
                                  justifyContent: "space-between",
                                  gap: space[8],
                                  paddingVertical: space[4],
                                  paddingHorizontal: space[8],
                                  borderRadius: radius.sm,
                                  ...el().cardStyle,
                                  cursor: "pointer",
                                }}
                              >
                                <NextChromeText>
                                  <NextText
                                    variant="caption"
                                    tone="mutedInk"
                                    mono
                                  >
                                    {uiText("usageFoldedRuns", {
                                      number: num() ?? "?",
                                      runs: fmtRuns(foldedRuns().length),
                                      tokens: foldedTokens()
                                        ? formatTokens(foldedTokens()!.total)
                                        : uiText("usageNoDataShort"),
                                    })}
                                  </NextText>
                                  <KubaiIcon name="right" sm tone="faint" />
                                </NextChromeText>
                              </View>
                            );
                          }}
                        </If>
                      )}
                    </Each>
                  </View>
                </If>

                <NextText variant="caption" tone="faint">
                  {uiText("usageFootnote")}
                </NextText>
              </View>
            </If>
          </View>
        );
      }}
    </If>
  );
}
