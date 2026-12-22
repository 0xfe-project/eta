import type {
  BackgroundTaskView,
  BoardTaskDetail,
  TaskRunView,
} from "@eta/client-contracts";
import { cleanup, effect, signal, View } from "nsh";
import { sessionsApi } from "../../../api/domains/sessions";
import { tasksApi } from "../../../api/domains/tasks";
import { useSubmit } from "../../../api/use-submit";
import { uiText, useText } from "../../../i18n";
import { follow, followSession, useHost } from "../../../services/host";
import { resolveAgentAvatarSeed } from "../../../shared/etavatar";
import {
  BG_TASK_STATUS_KEYS,
  formatBackgroundElapsed,
} from "../../../shared/process-helpers";
import {
  activeTaskRun,
  latestExecutorRun,
  liveRuns,
  nextTaskRunAt,
  runClock,
  runDoingText,
  runElapsed,
  startedTaskRun,
} from "../../../shared/task-runs";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText } from "../../ui";
import { NextProcessModal } from "../chat/process-modal";

// design-value: calm 6px live run status dot matching Next status strip spec
const liveDotSize = 6;

/**
 * Compact, non-expandable live-run status strip pinned directly above `NextTaskCommentBox`
 * (matching Legacy `PanelTask` lines 263-315 in Next UI's design language):
 * - Blue live status dot
 * - `runDoingText(...)` + `runElapsed(...)`
 * - `Execution log` button opening `NextProcessModal`
 * - `Stop` button calling `tasks.interrupt`
 */
export function NextTaskLiveRunStrip(props: {
  task: BoardTaskDetail;
  executorName: string;
  compact?: boolean;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();
  const inspecting = signal<TaskRunView | undefined>(undefined);
  const interrupt = useSubmit(tasksApi.mutations.interrupt, {
    errorPolicy: "banner",
    lock: "each",
    key: (vars) => vars.runId ?? "",
  });

  follow(() => `tasks.${props.task.id}`);

  const lines = () =>
    liveRuns(props.task).filter((line) => activeTaskRun(line.run));
  const now = runClock(() => lines().some((line) => startedTaskRun(line.run)));

  const runAgentId = (run: TaskRunView) =>
    run.agentId ??
    props.task.assigneeAgentId ??
    props.task.createdBy.agentId ??
    "agent";

  const runAgentName = (run: TaskRunView) =>
    run.agentId === null
      ? props.executorName
      : (host.agent(run.agentId)?.name ?? uiText("executor"));

  async function stopRun(run: TaskRunView) {
    await interrupt.run({ taskId: props.task.id, runId: run.id });
  }

  return (
    <>
      <If when={lines().length > 0}>
        <View testID="next-task-live-run-strips" style={{ flexShrink: 0 }}>
          <Each of={lines()} key={(line) => line.run.id}>
            {(line) => (
              <View
                testID={`next-task-live-run-${line().run.id}`}
                style={{
                  ...row,
                  minHeight: props.compact ? control.md : control.sm,
                  gap: props.compact ? space[4] : space[8],
                  paddingVertical: space[4],
                  paddingHorizontal: props.compact ? space[8] : space[12],
                  borderRadius: props.compact ? radius.md : 0,
                  ...(props.compact
                    ? el().cardStyle
                    : { backgroundColor: "transparent" }),
                  flexShrink: 0,
                }}
              >
                <View
                  style={{
                    width: liveDotSize,
                    height: liveDotSize,
                    borderRadius: radius.pill,
                    backgroundColor: c().blue,
                    flexShrink: 0,
                  }}
                />
                <NextText
                  variant="caption"
                  tone="ink"
                  weight={weight.strong}
                  mono
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {runDoingText(
                    line().doing,
                    runAgentName(line().run),
                    props.task,
                    line().run,
                  )}
                </NextText>
                <NextText
                  variant="caption"
                  tone="faint"
                  mono
                  tabular
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {runElapsed(line().run, now()) ?? ""}
                </NextText>
                <View
                  testID={`next-task-live-log-${line().run.id}`}
                  role="button"
                  accessibilityLabel={`${uiText("executionLog")} · ${runAgentName(line().run)}`}
                  onPress={() => inspecting.set(line().run)}
                  hoverStyle={{
                    backgroundColor: props.compact
                      ? el().cardHover
                      : c().selectedSoft,
                  }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: space[2],
                    paddingHorizontal: space[4],
                    borderRadius: radius.sm,
                    flexShrink: 0,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={props.compact ? weight.medium : weight.regular}
                    mono
                  >
                    {uiText("executionLog")}
                  </NextText>
                </View>
                <View
                  testID={`next-task-live-stop-${line().run.id}`}
                  role="button"
                  accessibilityLabel={`${uiText("stop")} · ${runAgentName(line().run)}`}
                  accessibilityState={{
                    disabled: interrupt.pending(line().run.id),
                  }}
                  onPress={() => void stopRun(line().run)}
                  hoverStyle={{ backgroundColor: c().redFill }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[2],
                    paddingHorizontal: space[4],
                    borderRadius: radius.sm,
                    flexShrink: 0,
                    opacity: interrupt.pending(line().run.id)
                      ? opacity.disabled
                      : 1,
                    cursor: interrupt.pending(line().run.id)
                      ? "default"
                      : "pointer",
                  }}
                >
                  <KubaiIcon name="stop" sm tone="red" />
                  <NextText
                    variant="caption"
                    tone="red"
                    weight={weight.medium}
                    mono
                  >
                    {text("nextStop")}
                  </NextText>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={inspecting()}>
        {(run) => {
          const liveRun = () =>
            props.task.runs.find((entry) => entry.id === run().id) ?? run();
          const nextAt = () => nextTaskRunAt(props.task.runs, liveRun());
          return (
            <NextProcessModal
              taskRun={liveRun()}
              nextRunAt={nextAt()}
              session={liveRun().sessionId}
              senderName={runAgentName(liveRun())}
              avatarSeed={resolveAgentAvatarSeed(host, runAgentId(liveRun()))}
              onClose={() => inspecting.set(undefined)}
            />
          );
        }}
      </If>
    </>
  );
}

/**
 * Unified Next UI Background Processes list shared by `NextTaskDetailPane` and `DockedTaskDetail`.
 */
export function NextTaskBackgroundList(props: {
  task: BoardTaskDetail;
  variant?: "surface" | "card";
}) {
  const host = useHost();
  const c = colors();
  const stoppingBg = signal<Record<string, boolean>>({});
  const bgNow = signal(Date.now());

  follow(() => `tasks.${props.task.id}`);

  const bgSessionId = () => {
    const pendingRunId = props.task.pending?.runId;
    if (pendingRunId) {
      const matched = props.task.runs.find((r) => r.id === pendingRunId);
      if (matched?.sessionId) return matched.sessionId;
    }
    const active = props.task.runs.find((r) => activeTaskRun(r) && r.sessionId);
    return (
      active?.sessionId ?? latestExecutorRun(props.task)?.sessionId ?? null
    );
  };

  followSession(() => bgSessionId() ?? undefined);

  const backgroundTasks = (): BackgroundTaskView[] => {
    const sid = bgSessionId();
    const fromSession = sid
      ? (host.section<BackgroundTaskView[] | undefined>(
          `sessions.${sid}`,
          "background",
        ) ?? [])
      : [];
    const fromPending = props.task.pending?.tasks ?? [];
    if (!fromSession.length) return fromPending;
    if (!fromPending.length) return fromSession;
    const seen = new Set(fromSession.map((t) => t.id));
    return [...fromSession, ...fromPending.filter((t) => !seen.has(t.id))];
  };

  effect(() => {
    if (backgroundTasks().length === 0) return;
    bgNow.set(Date.now());
    const timer = setInterval(() => bgNow.set(Date.now()), 1000);
    cleanup(() => clearInterval(timer));
  });

  const stop = useSubmit(sessionsApi.mutations.stopTask, {
    errorPolicy: "banner",
    lock: "open",
  });

  async function stopBackground(bg: BackgroundTaskView) {
    const sid = bgSessionId();
    if (!sid || stoppingBg()[bg.id]) return;
    stoppingBg.update((all) => ({ ...all, [bg.id]: true }));
    let stopped = false;
    await stop.run(
      { session: sid, taskId: bg.id },
      { onSuccess: (result) => (stopped = result.stopped) },
    );
    if (!stopped) {
      stoppingBg.update((all) => ({ ...all, [bg.id]: false }));
    }
  }

  return (
    <If when={backgroundTasks().length > 0}>
      <View
        testID="next-task-background-list"
        style={{
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          borderRadius: radius.lg,
          ...(props.variant === "card"
            ? nextElevation(c()).cardStyle
            : nextElevation(c()).surfaceStyle),
        }}
      >
        <NextText variant="caption" tone="muted" weight={weight.medium} mono>
          {uiText("backgroundWork", { count: backgroundTasks().length })}
        </NextText>
        <Each of={backgroundTasks()} key={(bg) => bg.id}>
          {(bg) => (
            <View
              testID={`next-task-bg-${bg().id}`}
              style={{ ...row, gap: space[8] }}
            >
              <View style={{ flex: 1, minWidth: 0, gap: space[1] }}>
                <NextText variant="small" mono lines={1}>
                  {bg().name}
                </NextText>
                <NextText variant="caption" tone="muted" mono lines={1}>
                  {[
                    uiText(BG_TASK_STATUS_KEYS[bg().status]),
                    formatBackgroundElapsed(bgNow() - bg().startedAt),
                    bg().detail,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </NextText>
              </View>
              <If when={bgSessionId()}>
                <View
                  testID={`next-task-bg-stop-${bg().id}`}
                  role="button"
                  accessibilityLabel={`${uiText("stopBackgroundTask")} · ${bg().name}`}
                  accessibilityState={{
                    disabled: stoppingBg()[bg().id] === true,
                  }}
                  onPress={() => void stopBackground(bg())}
                  hoverStyle={{ backgroundColor: c().redFill }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    borderWidth: border.hair,
                    borderColor: c().border,
                    justifyContent: "center",
                    opacity: stoppingBg()[bg().id] ? opacity.disabled : 1,
                    cursor: stoppingBg()[bg().id] ? "default" : "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="red"
                    weight={weight.medium}
                    mono
                  >
                    {uiText(
                      stoppingBg()[bg().id] ? "stopping" : "stopBackgroundTask",
                    )}
                  </NextText>
                </View>
              </If>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}
