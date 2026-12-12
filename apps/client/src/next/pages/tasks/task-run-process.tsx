import type {
  BackgroundTaskView,
  BoardTaskDetail,
  LogBlock,
  MessageView,
  TaskRunView,
  TaskStepView,
  TranscriptSection,
  ViewCore,
} from "@eta/client-contracts";
import { logBlocks } from "@eta/client-contracts";
import { cleanup, computed, effect, signal, View } from "nsh";
import { uiText, useText } from "../../../i18n";
import { follow, followSession, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  activeTaskRun,
  latestExecutorRun,
  liveRuns,
  runClock,
  runDoingText,
  runElapsed,
  runState,
  runTitle,
  startedTaskRun,
} from "../../../shared/task-runs";
import { stepRows } from "../../../shared/task-steps";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText, TaskGlyph } from "../../ui";
import { NextProcessModal } from "../chat/process-modal";
import { NextProcessStep, NextSpinner } from "../chat/process-step";

const bgStatusKeys = {
  running: "running",
  pending: "backgroundPending",
  paused: "backgroundPaused",
} as const;

function formatBgElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return uiText("backgroundSeconds", { count: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return uiText("taskMinutes", { count: minutes });
  return `${uiText("taskHours", { count: Math.floor(minutes / 60) })} ${uiText("taskMinutes", { count: minutes % 60 })}`;
}

function syntheticReplyForRun(run: TaskRunView, agentId: string): MessageView {
  return {
    id: `task-run-${run.id}`,
    conversationId: "",
    sender: { kind: "agent", agentId },
    text: "",
    status: activeTaskRun(run)
      ? "streaming"
      : run.status === "failed"
        ? "failed"
        : "sent",
    createdAt: run.startedAt ?? Date.now(),
    data: {},
  } as unknown as MessageView;
}

function RunProcessCard(props: {
  task: BoardTaskDetail;
  run: TaskRunView;
  headline: string;
  agentName: string;
  agentId: string;
  defaultOpen: boolean;
  now: () => number;
  onInspect?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const open = signal(props.defaultOpen);
  const stopping = signal(false);

  const sessionId = () => props.run.sessionId;
  followSession(() => sessionId() ?? undefined);

  const target = () => (sessionId() ? `sessions.${sessionId()}` : "");
  const transcript = () =>
    target()
      ? host.section<TranscriptSection>(target(), "transcript")
      : undefined;
  const core = () =>
    target() ? host.section<ViewCore>(target(), "core") : undefined;

  const isLive = () => activeTaskRun(props.run);
  const stream = () =>
    isLive() && core()?.running ? core()?.streaming : undefined;

  const blocks = computed<LogBlock[]>(() => {
    const messages = transcript()?.messages ?? [];
    if (!messages.length && !stream()) return [];
    return logBlocks(messages, stream());
  });

  const plan = () =>
    props.run.agentId === null
      ? stepRows(
          host.section<TaskStepView[]>(`tasks.${props.task.id}`, "steps"),
        )
      : undefined;

  const stepSummary = () => {
    const p = plan();
    if (p) {
      return uiText("stepCount", { completed: p.completed, total: p.total });
    }
    const count = blocks().length;
    if (count > 0) return uiText("processStepCount", { count });
    return "";
  };

  const elapsed = () => runElapsed(props.run, props.now());
  const metaParts = () =>
    [stepSummary(), elapsed()].filter(Boolean).join(" · ");

  async function stopRun() {
    if (stopping()) return;
    stopping.set(true);
    await host.action(() =>
      host.call("tasks", "interrupt", {
        taskId: props.task.id,
        runId: props.run.id,
      }),
    );
    stopping.set(false);
  }

  return (
    <View
      testID={`next-task-run-card-${props.run.id}`}
      style={{
        borderRadius: radius.lg,
        ...nextElevation(c()).surfaceStyle,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          ...row,
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: space[12],
        }}
      >
        <View
          testID={`next-task-run-toggle-${props.run.id}`}
          role="button"
          accessibilityLabel={props.headline}
          accessibilityState={{ expanded: open() }}
          onPress={() => open.set(!open())}
          hoverStyle={{ backgroundColor: c().selectedSoft }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            flex: 1,
            minWidth: 0,
            gap: space[8],
            borderRadius: radius.sm,
            cursor: "pointer",
          }}
        >
          <If
            when={isLive()}
            else={
              <KubaiIcon
                name={
                  props.run.status === "completed"
                    ? "check"
                    : props.run.status === "failed"
                      ? "warning"
                      : "tasks"
                }
                sm
                tone={props.run.status === "failed" ? "red" : "muted"}
              />
            }
          >
            <NextSpinner />
          </If>
          <View style={{ flex: 1, minWidth: 0, gap: space[1] }}>
            <NextText variant="small" weight={weight.medium} lines={1}>
              {props.headline}
            </NextText>
            <If when={metaParts()}>
              {(meta) => (
                <NextText variant="caption" tone="muted" mono lines={1}>
                  {meta()}
                </NextText>
              )}
            </If>
          </View>
          <KubaiIcon name={open() ? "down" : "right"} sm tone="muted" />
        </View>

        <If when={sessionId() && props.onInspect}>
          <View
            testID={`next-task-run-inspect-${props.run.id}`}
            role="button"
            accessibilityLabel={text("nextDetails")}
            onPress={props.onInspect}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.sm,
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <NextText variant="caption" tone="mutedInk">
              {text("nextDetails")}
            </NextText>
          </View>
        </If>

        <If when={isLive()}>
          <View
            testID={`next-task-run-stop-${props.run.id}`}
            role="button"
            accessibilityLabel={uiText("stop")}
            accessibilityState={{ disabled: stopping() }}
            onPress={() => void stopRun()}
            hoverStyle={{ backgroundColor: c().redFill }}
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.sm,
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              borderWidth: border.hair,
              borderColor: c().border,
              justifyContent: "center",
              opacity: stopping() ? opacity.disabled : 1,
              cursor: stopping() ? "default" : "pointer",
            }}
          >
            <NextText variant="caption" tone="red" weight={weight.medium}>
              {uiText("stop")}
            </NextText>
          </View>
        </If>
      </View>

      <If when={open()}>
        <View
          testID={`next-task-run-steps-${props.run.id}`}
          style={{
            gap: space[4],
            paddingBottom: space[8],
            borderTopWidth: border.hair,
            borderColor: c().border,
          }}
        >
          <If when={props.run.error}>
            {(err) => (
              <View
                style={{
                  margin: space[8],
                  paddingVertical: space[4],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: c().redFill,
                }}
              >
                <NextText variant="caption" tone="red">
                  {problemText(err())}
                </NextText>
              </View>
            )}
          </If>

          <If when={plan()}>
            {(p) => (
              <View
                testID={`next-task-plan-steps-${props.run.id}`}
                style={{
                  gap: space[4],
                  paddingHorizontal: space[12],
                  paddingTop: space[8],
                }}
              >
                <Each of={p().rows} key={(step) => step.id}>
                  {(step) => (
                    <View style={{ ...row, gap: space[8] }}>
                      <TaskGlyph status={step().glyph} />
                      <NextText
                        variant="caption"
                        tone={step().status === "cancelled" ? "muted" : "ink"}
                        lines={2}
                        style={{ flex: 1 }}
                      >
                        {step().content}
                      </NextText>
                    </View>
                  )}
                </Each>
              </View>
            )}
          </If>

          <If
            when={blocks().length > 0}
            else={
              <If when={!plan() && !props.run.error}>
                <View
                  style={{ paddingHorizontal: space[12], paddingTop: space[8] }}
                >
                  <NextText variant="caption" tone="muted">
                    {props.run.status === "queued"
                      ? uiText("awaitingTaskSession")
                      : uiText("noLogEntriesYet")}
                  </NextText>
                </View>
              </If>
            }
          >
            <View style={{ paddingTop: space[4] }}>
              <Each of={blocks()} key={(b) => b.id}>
                {(block) => {
                  const b = block();
                  if (b.type === "error") {
                    return (
                      <View
                        style={{
                          marginHorizontal: space[8],
                          paddingVertical: space[4],
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          backgroundColor: c().redFill,
                        }}
                      >
                        <NextText variant="caption" tone="red">
                          {b.text}
                        </NextText>
                      </View>
                    );
                  }
                  if (
                    b.type === "tool" ||
                    b.type === "thinking" ||
                    b.type === "text"
                  ) {
                    return <NextProcessStep value={b} />;
                  }
                  return null;
                }}
              </Each>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

/**
 * Unified Next UI Live Run Process, Plan Steps, Completed Run Summary, and Background Processes
 * shared by both `NextTaskDetailPane` and `DockedTaskDetail`.
 */
export function NextTaskRunProcess(props: {
  task: BoardTaskDetail;
  executorName: string;
}) {
  const host = useHost();
  const c = colors();
  const inspecting = signal<TaskRunView | undefined>(undefined);
  const stoppingBg = signal<Record<string, boolean>>({});
  const bgNow = signal(Date.now());

  follow(() => `tasks.${props.task.id}`);

  const lines = () => liveRuns(props.task);
  const now = runClock(() => lines().some((line) => startedTaskRun(line.run)));

  const completedSummary = () => {
    const own = latestExecutorRun(props.task);
    if (!own || activeTaskRun(own)) return undefined;
    if (lines().some((line) => line.run.id === own.id)) return undefined;
    return own;
  };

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

  async function stopBackground(bg: BackgroundTaskView) {
    const sid = bgSessionId();
    if (!sid || stoppingBg()[bg.id]) return;
    stoppingBg.update((all) => ({ ...all, [bg.id]: true }));
    const res = await host.action(() =>
      host.call("sessions", "stopTask", {
        session: sid,
        taskId: bg.id,
      }),
    );
    const stopped =
      (res as { stopped?: boolean } | undefined)?.stopped === true;
    if (!stopped) {
      stoppingBg.update((all) => ({ ...all, [bg.id]: false }));
    }
  }

  const runAgentId = (run: TaskRunView) =>
    run.agentId ??
    props.task.assigneeAgentId ??
    props.task.createdBy.agentId ??
    "agent";

  const runAgentName = (run: TaskRunView) =>
    run.agentId === null
      ? props.executorName
      : (host.agent(run.agentId)?.name ?? uiText("executor"));

  return (
    <View style={{ gap: space[8] }}>
      <Each of={lines()} key={(line) => line.run.id}>
        {(line) => (
          <RunProcessCard
            task={props.task}
            run={line().run}
            headline={runDoingText(
              line().doing,
              runAgentName(line().run),
              props.task,
              line().run,
            )}
            agentName={runAgentName(line().run)}
            agentId={runAgentId(line().run)}
            defaultOpen={
              line().doing === "working" || line().doing === "starting"
            }
            now={now}
            onInspect={() => inspecting.set(line().run)}
          />
        )}
      </Each>

      <If when={completedSummary()}>
        {(run) => (
          <RunProcessCard
            task={props.task}
            run={run()}
            headline={`${runTitle(props.task.runs, run(), runAgentName(run()))} · ${runState(run())}`}
            agentName={runAgentName(run())}
            agentId={runAgentId(run())}
            defaultOpen={false}
            now={now}
            onInspect={() => inspecting.set(run())}
          />
        )}
      </If>

      <If when={backgroundTasks().length > 0}>
        <View
          testID="next-task-background-list"
          style={{
            gap: space[8],
            paddingVertical: space[8],
            paddingHorizontal: space[12],
            borderRadius: radius.lg,
            ...nextElevation(c()).surfaceStyle,
          }}
        >
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {uiText("backgroundWork", { count: backgroundTasks().length })}
          </NextText>
          <Each of={backgroundTasks()} key={(bg) => bg.id}>
            {(bg) => (
              <View
                testID={`next-task-bg-${bg().id}`}
                style={{ ...row, gap: space[8] }}
              >
                <View style={{ flex: 1, minWidth: 0, gap: space[1] }}>
                  <NextText variant="small" lines={1}>
                    {bg().name}
                  </NextText>
                  <NextText variant="caption" tone="muted" lines={1}>
                    {[
                      uiText(bgStatusKeys[bg().status]),
                      formatBgElapsed(bgNow() - bg().startedAt),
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
                    >
                      {uiText(
                        stoppingBg()[bg().id]
                          ? "stopping"
                          : "stopBackgroundTask",
                      )}
                    </NextText>
                  </View>
                </If>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={inspecting()}>
        {(run) => (
          <NextProcessModal
            reply={syntheticReplyForRun(run(), runAgentId(run()))}
            session={run().sessionId}
            senderName={runAgentName(run())}
            avatarSeed={runAgentId(run())}
            onClose={() => inspecting.set(undefined)}
          />
        )}
      </If>
    </View>
  );
}
