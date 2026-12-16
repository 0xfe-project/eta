import type { BoardTaskStatus, BoardTaskView } from "@eta/client-contracts";
import type { DropZoneTarget } from "../../../shared/task-drag";
import type {
  TaskBoardColumn,
  TaskDisplayProps,
} from "../../../shared/task-facts";
import { Overlay, PanResponder, Scroll, signal, View } from "nsh";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { taskExecutorId } from "../../../shared/chat-helpers";
import {
  createDropZoneRegistry,
  hitTestDropZone,
} from "../../../shared/task-drag";
import {
  activeExternalWait,
  boardProgressColor,
  canDragBoardTask,
  externalWaitPhase,
  formatTaskUsage,
  stepOf,
  taskCompactTime,
  taskRunTag,
  taskUsageBrief,
  taskUsageHintLines,
  taskWaitingLabel,
} from "../../../shared/task-facts";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import {
  avatar,
  border,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  nextLinesTooltip,
  NextScroll,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";

const dragThreshold = 6;
const ghostWidth = 248;
const laneWidth = 272;
// design-value: concept v73 .ln-board-scroll gap is 10px
const laneGap = 10;
// design-value: concept v73 lane header add icon-btn is 22px
const smallIconBtnSize = 22;

function BoardCard(props: {
  task: BoardTaskView;
  allTasks: BoardTaskView[];
  active: boolean;
  draggable: boolean;
  dragging: boolean;
  showProps: TaskDisplayProps;
  onSelect: () => void;
  onDragStart: (task: BoardTaskView, point: { x: number; y: number }) => void;
  onDragMove: (task: BoardTaskView, point: { x: number; y: number }) => void;
  onDragEnd: (
    task: BoardTaskView,
    point: { x: number; y: number },
    cancelled: boolean,
  ) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const el = () => nextElevation(c());
  const stuckEdges = () =>
    (props.task.waitingOn ?? []).filter(
      (edge) => edge.state === "cancelled" && edge.via === null,
    );
  async function startNow() {
    const edges = stuckEdges();
    if (!edges.length) return;
    await host.action(async () => {
      for (const edge of edges) {
        await host.call("tasks", "removeDependency", {
          taskId: props.task.id,
          dependsOn: edge.taskId,
        });
      }
    });
  }

  const execId = () => taskExecutorId(props.task);
  const run = () => taskRunTag(props.task);
  const wait = () => taskWaitingLabel(props.task);
  const usage = () => formatTaskUsage(props.task);
  const parent = () =>
    props.allTasks.find((entry) => entry.id === props.task.parentId);
  const step = () => stepOf(props.task, props.allTasks);
  const children = () =>
    props.allTasks
      .filter((entry) => entry.parentId === props.task.id)
      .sort((a, b) => a.number - b.number);
  const extWait = () => activeExternalWait(props.task);
  const blockedReason = () =>
    props.task.status === "blocked"
      ? (props.task.waitingOn ?? []).find(
          (edge) => edge.state === "cancelled" && edge.via === null,
        )
      : undefined;
  const subLabel = () =>
    props.task.subtasks?.total
      ? `${text("nextSubtasks")} ${props.task.subtasks.done}/${props.task.subtasks.total}`
      : "";

  let suppressPress = false;
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_e, g) =>
      props.draggable && Math.hypot(g.dx, g.dy) >= dragThreshold,
    onPanResponderGrant: (_e, g) => {
      suppressPress = true;
      props.onDragStart(props.task, { x: g.x0 + g.dx, y: g.y0 + g.dy });
    },
    onPanResponderMove: (_e, g) => {
      props.onDragMove(props.task, { x: g.x0 + g.dx, y: g.y0 + g.dy });
    },
    onPanResponderRelease: (_e, g) => {
      props.onDragEnd(props.task, { x: g.x0 + g.dx, y: g.y0 + g.dy }, false);
      setTimeout(() => {
        suppressPress = false;
      }, 0);
    },
    onPanResponderTerminate: (_e, g) => {
      props.onDragEnd(props.task, { x: g.x0 + g.dx, y: g.y0 + g.dy }, true);
      setTimeout(() => {
        suppressPress = false;
      }, 0);
    },
  });

  return (
    <View
      testID={`next-board-card-${props.task.id}`}
      role="button"
      accessibilityLabel={`#${props.task.number} ${props.task.title}`}
      accessibilityState={{ selected: props.active }}
      {...(props.draggable ? pan.panHandlers : {})}
      onPress={() => {
        if (!suppressPress) props.onSelect();
      }}
      hoverStyle={{
        backgroundColor: el().cardHover,
        borderColor: el().isDark ? el().cardBorderHover : c().strong,
      }}
      focusVisibleStyle={focusRing(c())}
      style={{
        width: "100%",
        backgroundColor: el().card,
        borderRadius: radius.lg,
        paddingVertical: space[12],
        paddingHorizontal: space[12],
        gap: space[8],
        borderWidth: border.hair,
        borderColor: props.active
          ? el().isDark
            ? el().cardBorderHover
            : c().strong
          : el().cardBorder,
        // A card that needs a decision carries a red left edge, as the simple board says it.
        borderLeftWidth:
          props.task.status === "blocked" ? border.thick : border.hair,
        borderLeftColor: props.task.status === "blocked" ? c().red : undefined,
        boxShadow: props.active ? [...el().shadow.float] : [...el().shadow.btn],
        opacity: props.dragging ? opacity.disabled : 1,
        cursor: props.draggable
          ? props.dragging
            ? "grabbing"
            : "grab"
          : "pointer",
      }}
    >
      {/* Top row: #number + assignee avatar */}
      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <NextText variant="caption" tone="muted" mono>
          {`#${props.task.number}`}
        </NextText>
        <If when={execId()}>
          {(aid) => (
            <WinkfoldAvatar id={aid()} size={avatar.sm} shape="circle" />
          )}
        </If>
      </View>

      {/* Parent breadcrumb: where it hangs, and its step in the parent's plan */}
      <If when={parent()}>
        {(entry) => (
          <View style={{ ...row, gap: space[4], minWidth: 0 }}>
            <NextText
              variant="caption"
              tone="muted"
              lines={1}
              style={{ flexShrink: 1 }}
            >
              {entry().title}
            </NextText>
            <NextText variant="caption" tone="faint" style={{ flexShrink: 0 }}>
              ›
            </NextText>
            <If when={step()}>
              {(current) => (
                <NextText
                  variant="caption"
                  tone="muted"
                  style={{ flexShrink: 0 }}
                >
                  {uiText("step", { value1: current() })}
                </NextText>
              )}
            </If>
          </View>
        )}
      </If>

      {/* Title (2 lines max) */}
      <NextText variant="small" weight={weight.medium} lines={2}>
        {props.task.title}
      </NextText>

      {/* Run state beside the status: background work, or a run parked on an external wait */}
      <If when={props.task.pending}>
        <View style={{ ...row, gap: space[4], minWidth: 0 }}>
          <View
            accessibilityElementsHidden
            style={{
              width: space[4],
              height: space[4],
              borderWidth: 1,
              borderColor: c().blue,
              flexShrink: 0,
            }}
          />
          <NextText
            variant="caption"
            tone="blue"
            lines={1}
            style={{ flexShrink: 1 }}
          >
            {uiText("taskRunBackground", {
              name: props.task.assigneeAgentId
                ? (host.agent(props.task.assigneeAgentId)?.name ??
                  props.task.assigneeAgentId)
                : uiText("agent"),
              count: props.task.pending?.background ?? 0,
            })}
          </NextText>
        </View>
      </If>
      <If when={extWait()}>
        {(watch) => (
          <View style={{ ...row, gap: space[4], minWidth: 0 }}>
            <View
              accessibilityElementsHidden
              style={{
                width: space[4],
                height: space[4],
                borderWidth: 1,
                borderColor: c().blue,
                flexShrink: 0,
              }}
            />
            <NextText
              variant="caption"
              tone="blue"
              lines={1}
              style={{ flexShrink: 1 }}
            >
              {uiText("taskExternalWait", {
                phase: externalWaitPhase(watch()),
              })}
            </NextText>
          </View>
        )}
      </If>

      {/* Blocked: a card that needs a decision, with what stopped it */}
      <If when={props.task.status === "blocked"}>
        <View
          style={{
            alignSelf: "flex-start",
            paddingVertical: space[1],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: c().redFill,
          }}
        >
          <NextText variant="caption" tone="red" weight={weight.medium}>
            {blockedReason()
              ? uiText("taskBlockedReason", { title: blockedReason()!.title })
              : uiText("taskNeedsDecision")}
          </NextText>
        </View>
      </If>

      {/* Optional Run tag (an external wait stands in for a live run) */}
      <If when={props.showProps.run && !extWait() ? run() : null}>
        {(tag) => (
          <View style={{ ...row }}>
            <View
              style={{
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
          </View>
        )}
      </If>

      {/* Footer: subtasks / waiting / usage on left, time on right */}
      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <View style={{ ...row, gap: space[4] }}>
          <If when={subLabel()}>
            {(sub) => (
              <View
                style={{
                  paddingVertical: space[1],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: el().isDark
                    ? el().cardActive
                    : el().recessed,
                }}
              >
                <NextText variant="caption" tone="muted" mono>
                  {sub()}
                </NextText>
              </View>
            )}
          </If>
          <If when={!subLabel() && wait()}>
            <View
              style={{
                paddingVertical: space[1],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: el().isDark ? el().cardActive : el().recessed,
              }}
            >
              <NextText variant="caption" tone="muted" mono>
                {wait()!}
              </NextText>
            </View>
          </If>
          <If
            when={
              !subLabel() && !wait() && props.showProps.usage && usage()
                ? usage()
                : null
            }
          >
            {(shown) => (
              <View
                tooltip={nextLinesTooltip(
                  taskUsageHintLines(taskUsageBrief(props.task)?.brief),
                )}
              >
                <NextText variant="caption" tone="faint" mono>
                  {shown()}
                </NextText>
              </View>
            )}
          </If>
        </View>

        <If when={props.showProps.time}>
          <NextText variant="caption" tone="faint" mono>
            {taskCompactTime(props.task)}
          </NextText>
        </If>
      </View>

      {/* A parent's progress: one segment per subtask, in its status colour */}
      <If when={props.task.subtasks?.total && children().length}>
        <View style={{ ...row, gap: space[2], height: space[4] }}>
          <Each of={children()} key={(child) => child.id}>
            {(child) => (
              <View
                style={{
                  flex: 1,
                  height: space[4],
                  backgroundColor: boardProgressColor(child().status, c()),
                }}
              />
            )}
          </Each>
        </View>
      </If>

      <If
        when={
          props.task.status === "blocked" &&
          stuckEdges().length > 0 &&
          !props.task.archivedAt
        }
      >
        <View style={{ gap: space[4] }}>
          <View
            testID={`next-board-start-now-${props.task.id}`}
            role="button"
            accessibilityLabel={uiText("stopWaitingStartNow")}
            onPress={() => {
              suppressPress = true;
              void startNow();
            }}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            style={{
              alignSelf: "flex-start",
              paddingVertical: space[2],
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              backgroundColor: c().redFill,
              cursor: "pointer",
            }}
          >
            <NextText variant="caption" weight={weight.medium}>
              {uiText("stopWaitingStartNow")}
            </NextText>
          </View>
          <View
            testID={`next-board-replace-wait-${props.task.id}`}
            role="button"
            accessibilityLabel={uiText("waitForAnother")}
            onPress={() => {
              suppressPress = true;
              props.onSelect();
            }}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            style={{
              alignSelf: "flex-start",
              paddingVertical: space[2],
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              cursor: "pointer",
            }}
          >
            <NextText variant="caption" tone="mutedInk">
              {uiText("waitForAnother")}
            </NextText>
          </View>
        </View>
      </If>
    </View>
  );
}

/**
 * Kanban Board view matching concept v73:
 * - `surface` lanes (272px wide) with uniform `canvas` cards
 * - Selected card has `1px var(--strong)` border + `--sh-float`
 */
export function NextTasksBoard(props: {
  columns: TaskBoardColumn[];
  allTasks: BoardTaskView[];
  selectedTaskId: string;
  onSelectTask: (id: string) => void;
  showProps: TaskDisplayProps;
  onCreateInLane: (status: BoardTaskStatus) => void;
  onMoveTask: (
    task: BoardTaskView,
    targetStatus: BoardTaskStatus,
  ) => void | Promise<void>;
}) {
  const c = colors();
  const text = useText();
  const el = () => nextElevation(c());

  const draggingTask = signal<BoardTaskView | null>(null);
  const dragPoint = signal<{ x: number; y: number } | null>(null);
  const dropLane = signal<BoardTaskStatus | null>(null);

  let zonesPromise: Promise<DropZoneTarget<BoardTaskStatus>[]> | null = null;
  const registry = createDropZoneRegistry<BoardTaskStatus>(() =>
    props.columns.map((col) => col.key),
  );

  function startDrag(task: BoardTaskView, point: { x: number; y: number }) {
    draggingTask.set(task);
    dragPoint.set(point);
    dropLane.set(null);
    zonesPromise = registry.measure();
  }

  function moveDrag(task: BoardTaskView, point: { x: number; y: number }) {
    dragPoint.set(point);
    const pending = zonesPromise;
    if (!pending) return;
    void pending.then((zones) => {
      if (draggingTask()?.id !== task.id) return;
      const hit = hitTestDropZone(point, zones);
      dropLane.set(hit && hit !== task.status ? hit : null);
    });
  }

  async function endDrag(
    task: BoardTaskView,
    point: { x: number; y: number },
    cancelled: boolean,
  ) {
    const pending = zonesPromise;
    draggingTask.set(null);
    dragPoint.set(null);
    dropLane.set(null);
    zonesPromise = null;
    if (cancelled || !pending) return;
    const zones = await pending;
    const target = hitTestDropZone(point, zones);
    if (target && target !== task.status) {
      await props.onMoveTask(task, target);
    }
  }

  return (
    <View
      style={{ ...grow, position: "relative", backgroundColor: c().canvas }}
    >
      <Scroll
        testID="next-tasks-board"
        horizontal
        scrollbar={false}
        style={{
          ...grow,
          backgroundColor: c().canvas,
        }}
        contentStyle={{
          ...row,
          alignItems: "flex-start",
          gap: laneGap,
          paddingTop: space[8],
          paddingHorizontal: space[16],
          paddingBottom: space[16],
        }}
      >
        <Each of={props.columns} key={(col) => col.key}>
          {(col) => {
            const isDropOver = () => dropLane() === col().key;
            return (
              <View
                ref={registry.bindRef(col().key)}
                testID={`next-board-col-${col().key}`}
                style={{
                  width: laneWidth,
                  flexShrink: 0,
                  maxHeight: "100%",
                  ...nextElevation(c()).surfaceStyle,
                  backgroundColor: isDropOver()
                    ? c().blueFill
                    : nextElevation(c()).surfaceStyle.backgroundColor,
                  borderWidth: border.hair,
                  borderColor: isDropOver() ? c().blue : "transparent",
                  borderRadius: radius.lg,
                  padding: space[8],
                  gap: space[8],
                }}
              >
                {/* Lane Header */}
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    paddingHorizontal: space[4],
                    paddingVertical: space[2],
                    flexShrink: 0,
                  }}
                >
                  <View style={{ ...row, gap: space[8] }}>
                    <TaskGlyph status={col().key} />
                    <NextText
                      variant="small"
                      tone="mutedInk"
                      weight={weight.strong}
                    >
                      {col().label}
                    </NextText>
                    <NextText variant="caption" tone="faint" mono>
                      {String(col().items.length)}
                    </NextText>
                    <If when={isDropOver()}>
                      <NextText
                        variant="caption"
                        tone="blue"
                        weight={weight.medium}
                      >
                        {uiText("dropHere")}
                      </NextText>
                    </If>
                  </View>
                  <View
                    role="button"
                    accessibilityLabel={text("nextNewTask")}
                    onPress={() => props.onCreateInLane(col().key)}
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      width: smallIconBtnSize,
                      height: smallIconBtnSize,
                      borderRadius: radius.md,
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="plus" sm />
                  </View>
                </View>

                {/* Lane Cards */}
                <NextScroll
                  style={{
                    flexShrink: 1,
                    minHeight: 0,
                    marginHorizontal: -space[8],
                  }}
                  scrollbar={false}
                >
                  <View
                    style={{
                      gap: space[8],
                      paddingHorizontal: space[8],
                      paddingTop: space[2],
                      paddingBottom: space[4],
                    }}
                  >
                    <Each of={col().items} key={(t) => t.id}>
                      {(t) => (
                        <BoardCard
                          task={t()}
                          allTasks={props.allTasks}
                          active={props.selectedTaskId === t().id}
                          draggable={canDragBoardTask(t(), props.allTasks)}
                          dragging={draggingTask()?.id === t().id}
                          showProps={props.showProps}
                          onSelect={() => props.onSelectTask(t().id)}
                          onDragStart={startDrag}
                          onDragMove={moveDrag}
                          onDragEnd={(task, pt, cancelled) =>
                            void endDrag(task, pt, cancelled)
                          }
                        />
                      )}
                    </Each>
                  </View>
                </NextScroll>
              </View>
            );
          }}
        </Each>
      </Scroll>

      {/* Drag Ghost */}
      <If when={draggingTask() && dragPoint()}>
        {() => {
          const task = () => draggingTask()!;
          const pt = () => dragPoint()!;
          return (
            <Overlay>
              <View
                testID="next-board-drag-ghost"
                style={{
                  position: "absolute",
                  left: pt().x + space[8],
                  top: pt().y + space[8],
                  width: ghostWidth,
                  padding: space[8],
                  borderRadius: radius.lg,
                  borderWidth: border.hair,
                  borderColor: c().ink,
                  ...el().cardStyle,
                  boxShadow: [...el().shadow.float],
                  gap: space[4],
                  zIndex: layer.toast,
                  pointerEvents: "none",
                }}
              >
                <View style={{ ...row, gap: space[4] }}>
                  <TaskGlyph status={task().status} />
                  <NextText variant="caption" tone="muted" mono>
                    {`#${task().number}`}
                  </NextText>
                </View>
                <NextText variant="small" weight={weight.medium} lines={1}>
                  {task().title}
                </NextText>
              </View>
            </Overlay>
          );
        }}
      </If>
    </View>
  );
}
