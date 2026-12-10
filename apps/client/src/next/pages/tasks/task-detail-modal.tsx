import type {
  BoardTaskDetail,
  BoardTaskStatus,
  TaskRunView,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { taskExecutorId, taskStatusLabel } from "../../../shared/chat-helpers";
import {
  formatTaskUsage,
  taskCompactTime,
  taskRunTag,
} from "../../../shared/task-facts";
import { colors, focusRing, isDarkCanvas, row } from "../../../shared/theme";
import {
  avatar,
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";

const modalWidth = 560;
const liveDotSize = 6;

const statusOrder: readonly BoardTaskStatus[] = [
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
];

function isRunActive(run: TaskRunView): boolean {
  return (
    run.status === "running" ||
    run.status === "starting" ||
    run.status === "queued"
  );
}

/**
 * 560px progressive-disclosure Task Detail Modal matching concept v73:
 * - 2-column Swiss properties grid (Status, Executor, Run state, Usage, Subtasks, Updated)
 * - Goal (`description`)
 * - Parent / Dependencies (`ancestors`, `dependsOn`, `dependents`, `children`)
 * - Active runs / background processes (`runs` with real `tasks.interrupt` Stop action)
 * - Blocked reason
 * - Footer: `打开` + `重跑` on left, `标为已完成` (when in_review) + `关闭` on right
 */
export function NextTaskDetailModal(props: {
  taskId: string;
  onClose: () => void;
  onOpenInChat: (conversationId: string | null, taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const statusOpen = signal(false);

  const target = () => `tasks.${props.taskId}`;
  follow(target);

  const detail = () => host.section<BoardTaskDetail>(target(), "task");
  const summary = () => host.tasks().find((t) => t.id === props.taskId);
  const task = () => detail() ?? summary();

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  async function updateStatus(nextStatus: BoardTaskStatus) {
    statusOpen.set(false);
    await host.action(() =>
      host.optimistic(props.taskId, { status: nextStatus }, () =>
        host.call("tasks", "update", {
          taskId: props.taskId,
          status: nextStatus,
        }),
      ),
    );
  }

  async function rerunTask() {
    await host.action(() =>
      host.call("tasks", "rerun", { taskId: props.taskId }),
    );
    props.onClose();
  }

  async function stopRun(runId: string) {
    await host.action(() =>
      host.call("tasks", "interrupt", { taskId: props.taskId, runId }),
    );
  }

  return (
    <If when={task()}>
      {(item) => {
        const execId = () => taskExecutorId(item());
        const assigneeName = () =>
          execId()
            ? (host.agent(execId())?.name ?? execId()!)
            : text("nextUnassigned");
        const runTag = () => taskRunTag(item());
        const usageText = () => formatTaskUsage(item()) || "—";
        const subtasksText = () =>
          item().subtasks?.total
            ? `${item().subtasks!.done}/${item().subtasks!.total} ${text("nextCompletedSuffix")}`
            : text("nextNone");
        const parentCrumb = () => {
          const ancestors = detail()?.ancestors;
          if (ancestors && ancestors.length > 0) {
            return ancestors.map((a) => `#${a.number} ${a.title}`).join(" / ");
          }
          return "";
        };
        const activeRuns = () => (detail()?.runs ?? []).filter(isRunActive);
        const dependsOn = () => detail()?.dependsOn ?? item().dependsOn ?? [];
        const dependents = () => detail()?.dependents ?? [];
        const hasRelations = () =>
          Boolean(parentCrumb()) ||
          dependsOn().length > 0 ||
          dependents().length > 0;
        const blockError = () => {
          const runs = detail()?.runs;
          const failed = runs
            ? [...runs].reverse().find((r) => r.error)
            : undefined;
          if (failed?.error) return failed.error;
          const cancelled = item().waitingOn?.find(
            (w) => w.state === "cancelled",
          );
          if (cancelled) return `#${cancelled.number} ${cancelled.title}`;
          return "";
        };

        return (
          <Modal
            testID="next-task-detail-modal"
            title={item().title}
            subtitle={
              parentCrumb()
                ? `#${item().number} / ${parentCrumb()}`
                : `#${item().number}`
            }
            width={modalWidth}
            onClose={props.onClose}
            footer={
              <>
                <View style={{ ...row, gap: space[8] }}>
                  <View
                    testID="next-modal-open-chat"
                    role="button"
                    onPress={() => {
                      props.onOpenInChat(item().conversationId, item().id);
                      props.onClose();
                    }}
                    hoverStyle={{ backgroundColor: c().surface }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.md,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      backgroundColor: c().canvas,
                      boxShadow: [...shadowSet().btn],
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="external" sm />
                    <NextText variant="small" weight={weight.medium}>
                      {text("nextOpen")}
                    </NextText>
                  </View>

                  <View
                    testID="next-modal-rerun"
                    role="button"
                    onPress={() => void rerunTask()}
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="refresh" sm />
                    <NextText variant="small" tone="mutedInk">
                      {text("nextRetry")}
                    </NextText>
                  </View>
                </View>

                <View style={{ ...row, gap: space[8] }}>
                  <If when={item().status === "in_review"}>
                    <View
                      testID="next-modal-mark-done"
                      role="button"
                      onPress={() => {
                        void updateStatus("done");
                        props.onClose();
                      }}
                      hoverStyle={{ opacity: opacity.hover }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().button,
                        boxShadow: [...shadowSet().primary],
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name="check" sm tone="buttonInk" />
                      <NextText
                        variant="small"
                        tone="buttonInk"
                        weight={weight.strong}
                      >
                        {text("nextMarkDone")}
                      </NextText>
                    </View>
                  </If>

                  <View
                    testID="next-modal-close"
                    role="button"
                    onPress={props.onClose}
                    hoverStyle={{ backgroundColor: c().surface }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      height: control.md,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      backgroundColor: c().canvas,
                      boxShadow: [...shadowSet().btn],
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="small" weight={weight.medium}>
                      {text("nextClose")}
                    </NextText>
                  </View>
                </View>
              </>
            }
          >
            <View style={{ gap: space[16] }}>
              {/* 2-Column Swiss Properties Grid */}
              <View
                style={{
                  backgroundColor: c().surface,
                  borderRadius: radius.lg,
                  padding: space[12],
                  gap: space[12],
                }}
              >
                {/* Row 1: Status & Executor */}
                <View style={{ ...row, gap: space[20] }}>
                  <View style={{ flex: 1, gap: space[4] }}>
                    <NextText variant="caption" tone="muted">
                      {text("nextStatus")}
                    </NextText>
                    <View
                      role="button"
                      onPress={() => statusOpen.set(!statusOpen())}
                      style={{
                        ...row,
                        gap: space[4],
                        alignSelf: "flex-start",
                        height: control.sm,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        backgroundColor: c().canvas,
                        boxShadow: [...shadowSet().btn],
                        cursor: "pointer",
                      }}
                    >
                      <TaskGlyph status={item().status} />
                      <NextText variant="caption" weight={weight.medium}>
                        {taskStatusLabel(item().status)}
                      </NextText>
                      <NextText variant="caption" tone="faint">
                        ▾
                      </NextText>
                    </View>
                  </View>

                  <View style={{ flex: 1, gap: space[4] }}>
                    <NextText variant="caption" tone="muted">
                      {text("nextExecutor")}
                    </NextText>
                    <View style={{ ...row, gap: space[8] }}>
                      <If when={execId()}>
                        {(aid) => (
                          <WinkfoldAvatar
                            seed={aid()}
                            size={avatar.sm}
                            shape="circle"
                          />
                        )}
                      </If>
                      <NextText variant="small" weight={weight.strong}>
                        {assigneeName()}
                      </NextText>
                    </View>
                  </View>
                </View>

                <If when={statusOpen()}>
                  <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
                    <Each of={statusOrder}>
                      {(st) => (
                        <View
                          role="button"
                          onPress={() => void updateStatus(st())}
                          style={{
                            paddingVertical: space[2],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            backgroundColor:
                              item().status === st()
                                ? c().canvas
                                : "transparent",
                            boxShadow:
                              item().status === st()
                                ? [...shadowSet().btn]
                                : [],
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="caption">
                            {taskStatusLabel(st())}
                          </NextText>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>

                {/* Row 2: Run state & Usage */}
                <View style={{ ...row, gap: space[20] }}>
                  <View style={{ flex: 1, gap: space[4] }}>
                    <NextText variant="caption" tone="muted">
                      {text("nextFieldRun")}
                    </NextText>
                    <If
                      when={runTag()}
                      else={
                        <NextText variant="small" tone="muted">
                          {text("nextIdle")}
                        </NextText>
                      }
                    >
                      {(tag) => (
                        <View
                          style={{
                            alignSelf: "flex-start",
                            paddingVertical: space[2],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor:
                              tag().tone === "live"
                                ? c().greenFill
                                : tag().tone === "wait"
                                  ? c().warningFill
                                  : c().redFill,
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone={
                              tag().tone === "live"
                                ? "green"
                                : tag().tone === "wait"
                                  ? "warningInk"
                                  : "red"
                            }
                            weight={weight.medium}
                          >
                            {tag().label}
                          </NextText>
                        </View>
                      )}
                    </If>
                  </View>

                  <View style={{ flex: 1, gap: space[4] }}>
                    <NextText variant="caption" tone="muted">
                      {text("nextFieldUsage")}
                    </NextText>
                    <NextText variant="small" mono>
                      {usageText()}
                    </NextText>
                  </View>
                </View>

                {/* Row 3: Subtasks & Updated */}
                <View style={{ ...row, gap: space[20] }}>
                  <View style={{ flex: 1, gap: space[4] }}>
                    <NextText variant="caption" tone="muted">
                      {text("nextSubtasks")}
                    </NextText>
                    <NextText variant="small" mono>
                      {subtasksText()}
                    </NextText>
                  </View>

                  <View style={{ flex: 1, gap: space[4] }}>
                    <NextText variant="caption" tone="muted">
                      {text("nextFieldTime")}
                    </NextText>
                    <NextText variant="small" tone="mutedInk" mono>
                      {taskCompactTime(item())}
                    </NextText>
                  </View>
                </View>
              </View>

              {/* Task Goal / Description */}
              <View style={{ gap: space[8] }}>
                <NextText variant="caption" tone="muted" weight={weight.strong}>
                  {text("nextTaskGoal")}
                </NextText>
                <NextText variant="small" tone="mutedInk">
                  {detail()?.description?.trim() || text("nextNoDescription")}
                </NextText>
              </View>

              {/* Parent & Dependencies */}
              <If when={hasRelations()}>
                <View style={{ gap: space[8] }}>
                  <NextText
                    variant="caption"
                    tone="muted"
                    weight={weight.strong}
                  >
                    {text("nextDependencies")}
                  </NextText>
                  <View
                    style={{
                      backgroundColor: c().surface,
                      borderRadius: radius.lg,
                      padding: space[4],
                      gap: space[4],
                    }}
                  >
                    <Each of={dependsOn()} key={(d) => d.taskId}>
                      {(dep) => (
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                            paddingVertical: space[8],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            boxShadow: [...shadowSet().btn],
                          }}
                        >
                          <View
                            style={{
                              ...row,
                              gap: space[8],
                              flex: 1,
                              minWidth: 0,
                            }}
                          >
                            <TaskGlyph status={dep().status} />
                            <NextText variant="caption" tone="muted" mono>
                              {`#${dep().number}`}
                            </NextText>
                            <NextText
                              variant="caption"
                              lines={1}
                              style={{ flex: 1 }}
                            >
                              {dep().title}
                            </NextText>
                          </View>
                          <NextText variant="caption" tone="faint" mono>
                            {text("nextWaitingOnLabel")}
                          </NextText>
                        </View>
                      )}
                    </Each>
                    <Each of={dependents()} key={(d) => d.taskId}>
                      {(dep) => (
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                            paddingVertical: space[8],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            boxShadow: [...shadowSet().btn],
                          }}
                        >
                          <View
                            style={{
                              ...row,
                              gap: space[8],
                              flex: 1,
                              minWidth: 0,
                            }}
                          >
                            <TaskGlyph status={dep().status} />
                            <NextText variant="caption" tone="muted" mono>
                              {`#${dep().number}`}
                            </NextText>
                            <NextText
                              variant="caption"
                              lines={1}
                              style={{ flex: 1 }}
                            >
                              {dep().title}
                            </NextText>
                          </View>
                          <NextText variant="caption" tone="faint" mono>
                            {text("nextDependentsLabel")}
                          </NextText>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </If>

              {/* Active Runs / Background Processes */}
              <If when={activeRuns().length > 0}>
                <View style={{ gap: space[8] }}>
                  <NextText
                    variant="caption"
                    tone="muted"
                    weight={weight.strong}
                  >
                    {`${text("nextActiveRuns")} · ${activeRuns().length}`}
                  </NextText>
                  <View
                    style={{
                      backgroundColor: c().surface,
                      borderRadius: radius.lg,
                      padding: space[4],
                      gap: space[4],
                    }}
                  >
                    <Each of={activeRuns()} key={(r) => r.id}>
                      {(run) => (
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                            paddingVertical: space[8],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            boxShadow: [...shadowSet().btn],
                          }}
                        >
                          <View
                            style={{
                              ...row,
                              gap: space[8],
                              flex: 1,
                              minWidth: 0,
                            }}
                          >
                            <View
                              style={{
                                width: liveDotSize,
                                height: liveDotSize,
                                borderRadius: radius.sm,
                                backgroundColor: c().green,
                                flexShrink: 0,
                              }}
                            />
                            <NextText
                              variant="caption"
                              mono
                              lines={1}
                              style={{ flex: 1 }}
                            >
                              {run().workspace ||
                                `${run().status} (${run().id.slice(0, 8)})`}
                            </NextText>
                          </View>
                          <View
                            role="button"
                            onPress={() => void stopRun(run().id)}
                            hoverStyle={{ backgroundColor: c().redFill }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              paddingVertical: space[2],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              cursor: "pointer",
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone="red"
                              weight={weight.medium}
                            >
                              {text("nextStop")}
                            </NextText>
                          </View>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </If>

              {/* Blocked Reason */}
              <If when={item().status === "blocked" && blockError()}>
                <View style={{ gap: space[8] }}>
                  <NextText
                    variant="caption"
                    tone="muted"
                    weight={weight.strong}
                  >
                    {text("nextBlockReason")}
                  </NextText>
                  <View
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      backgroundColor: c().redFill,
                    }}
                  >
                    <NextText variant="caption" tone="red">
                      {blockError()}
                    </NextText>
                  </View>
                </View>
              </If>
            </View>
          </Modal>
        );
      }}
    </If>
  );
}
