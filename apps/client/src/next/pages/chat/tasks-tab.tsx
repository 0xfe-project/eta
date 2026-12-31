import type {
  BoardTaskStatus,
  BoardTaskView,
  TaskDependencyView,
  TaskRunView,
} from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type { ArtifactPreviewTarget } from "../../../shared/artifact-preview";
import type { TaskPanelSort } from "../../../shared/panel-sort";
import type { TreeRow } from "../../../shared/panel-tree";
import type { PlanLayoutSpec } from "../../../shared/task-plan";
import type {
  WhiteboardSvgArrow,
  WhiteboardSvgBox,
} from "../../../shared/task-whiteboard";
import { effect, Image, openUrl, signal, View } from "nsh";
import { useMutation } from "tanstack-query-nsh";
import { tasksApi } from "../../../api/domains/tasks";
import { useTransport } from "../../../api/transport";
import { useSubscription } from "../../../api/use-subscription";
import { uiText, useText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { taskFaceState } from "../../../shared/avatar-state";
import {
  taskExecutorId,
  taskRunBadge,
  taskStatusLabel,
} from "../../../shared/chat-helpers";
import { resolveAgentAvatarSeed } from "../../../shared/etavatar";
import {
  extractTaskPulls,
  extractTaskSummaryComment,
  formatPrShortRef,
} from "../../../shared/inbox-items";
import { setTaskPanelSort, taskPanelSort } from "../../../shared/panel-sort";
import {
  isTaskClosed,
  latestChange,
  needingYou,
  setParentOpen,
  sortTaskRoots,
  taskPanelFolded,
  taskPanelSections,
  taskRoots,
  treeRows,
} from "../../../shared/panel-tree";
import { buildTaskSharePayload } from "../../../shared/share-format";
import { showShare, useShareAvailable } from "../../../shared/system-share";
import {
  activeExternalWait,
  failedRunAgentId,
  followsSubtasks,
  isWatchActive,
  taskBlockReason,
} from "../../../shared/task-facts";
import { buildPlanGraph, computePlanGeometry } from "../../../shared/task-plan";
import {
  confirmNextTaskMove,
  confirmNextTaskRerun,
} from "../../../shared/task-run-confirm";
import {
  activeTaskRun,
  nextTaskRunAt,
  tasksRunningUnder,
} from "../../../shared/task-runs";
import {
  buildWhiteboardSvgUri,
  parseTaskWhiteboard,
} from "../../../shared/task-whiteboard";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  ArtifactPreviewModal,
  KubaiIcon,
  NextDetailSkeleton,
  NextEmptyState,
  nextHintTooltip,
  NextListSkeleton,
  NextMarkdown,
  NextPopover,
  NextScroll,
  NextStatusBanner,
  NextText,
  SegControl,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";
import { NextExternalWaitCard } from "../tasks/external-wait-card";
import {
  NextTaskArchiveModal,
  NextTaskDeleteModal,
  NextTaskEditModal,
} from "../tasks/task-action-modals";
import { NextTaskCommentBox } from "../tasks/task-comment-box";
import { NextTaskDetailModal } from "../tasks/task-detail-modal";
import { NextTaskQuestions } from "../tasks/task-questions";
import { NextTaskReturnModal } from "../tasks/task-return-modal";
import { NextTaskRunConfirm } from "../tasks/task-run-confirm";
import {
  NextTaskBackgroundList,
  NextTaskLiveRunStrip,
} from "../tasks/task-run-process";
import { NextTaskSourceButton } from "../tasks/task-source-button";
import { NextTaskStatusPicker } from "../tasks/task-status-picker";
import { NextTaskTimeline } from "../tasks/task-thread";
import { TaskWhiteboardView } from "../tasks/task-whiteboard-view";
import { NextProcessModal } from "./process-modal";

const rowAvatarSize = 16;
const subtaskTrackWidth = 32;
// design-value: concept v73 .rs-row-2 line 2 indents 20px to align under title after 14px TaskGlyph + 6px gap
const rowIndent = 20;
const sortMenuMinWidth = 160;
const chevronButtonSize = 18;
// design-value: Legacy PanelTask TaskTopBar height 40px and 600-char goal preview
const dockedTopBarHeight = 40;
const goalPreview = 600;
// design-value: right-sidebar responsive breakpoint for multi-task whiteboard overview
const wideWhiteboardWidth = 480;
const defaultPanelWidth = 292;
const whiteboardDagLayout: PlanLayoutSpec = {
  left: space[12],
  cardsTop: space[12],
  cardWidth: 196,
  cardHeight: 60,
  columnGap: space[32],
  rowGap: space[12],
  tileHeight: 0,
};

type NarrowStatusFilter = "all" | "needs" | "active" | "waiting";

function unfinishedDeps(task: BoardTaskView): TaskDependencyView[] {
  return (task.dependsOn ?? []).filter(
    (dep) =>
      dep.status !== "done" &&
      dep.status !== "in_review" &&
      dep.status !== "cancelled",
  );
}

function MultiTaskWhiteboardOverview(props: {
  tasks: BoardTaskView[];
  onSelectTask: (taskId: string) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  const needsYouTasks = () =>
    props.tasks.filter(
      (t) => t.status === "in_review" || t.status === "blocked",
    );

  const dagTasks = () => {
    const open = props.tasks.filter(
      (t) => t.status !== "done" && t.status !== "cancelled",
    );
    return open.length > 0 ? open : props.tasks;
  };

  const graph = () => buildPlanGraph(dagTasks());
  const geom = () => computePlanGeometry(graph(), whiteboardDagLayout);

  const boardBg = () => (el().isDark ? el().popover : el().recessed);
  const gridColor = () => (el().isDark ? el().cardBorder : c().border);

  const statusSketchTone = (status: BoardTaskStatus) => {
    switch (status) {
      case "in_review":
        return { stroke: c().warning, fill: c().warningFill };
      case "blocked":
        return { stroke: c().red, fill: c().redFill };
      case "in_progress":
        return { stroke: c().blue, fill: c().blueFill };
      case "done":
        return { stroke: c().green, fill: c().greenFill };
      default:
        return { stroke: c().strong, fill: el().card };
    }
  };

  const svgUri = () => {
    const g = geom();
    const boxes: WhiteboardSvgBox[] = g.nodes.map((node, idx) => {
      const tone = statusSketchTone(node.task.status);
      return {
        x: node.x,
        y: node.y,
        w: node.width,
        h: node.height,
        fill: tone.fill,
        fillOpacity: el().isDark ? 0.85 : 0.92,
        stroke: tone.stroke,
        strokeWidth: node.critical ? 2 : 1.4,
        seed: node.task.number * 7 + idx + 3,
      };
    });
    const arrows: WhiteboardSvgArrow[] = g.edges.map((edge, idx) => ({
      x1: edge.sx + 2,
      y1: edge.sy,
      x2: edge.tx - 3,
      y2: edge.ty,
      stroke: edge.critical
        ? c().ink
        : edge.fromStatus === "done" || edge.fromStatus === "in_review"
          ? c().green
          : c().muted,
      strokeWidth: edge.critical ? 1.8 : 1.4,
      opacity: edge.critical ? opacity.hover : opacity.muted,
      seed: idx * 17 + 11,
    }));

    return buildWhiteboardSvgUri({
      width: g.width,
      height: g.height + space[12],
      background: boardBg(),
      grid: {
        color: gridColor(),
        spacing: space[20],
        opacity: opacity.disabled,
      },
      boxes,
      arrows,
    });
  };

  return (
    <View
      testID="next-tasks-whiteboard-overview"
      style={{
        gap: space[12],
        padding: space[12],
        borderRadius: radius.lg,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().popoverBorder : c().border,
        backgroundColor: boardBg(),
      }}
    >
      {/* Top dashed "Needs You" zone */}
      <If when={needsYouTasks().length > 0}>
        <View
          testID="next-tasks-whiteboard-needs-you"
          style={{
            gap: space[8],
            padding: space[8],
            borderRadius: radius.lg,
            borderWidth: border.hair,
            borderStyle: "dashed",
            borderColor: c().warningLine,
            backgroundColor: c().warningFill,
          }}
        >
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[4],
            }}
          >
            <NextText
              variant="caption"
              tone="warningInk"
              weight={weight.strong}
            >
              {uiText("taskWhiteboardNeedsYou")}
            </NextText>
            <NextText variant="caption" tone="warningInk" mono>
              {String(needsYouTasks().length)}
            </NextText>
          </View>
          <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
            <Each of={needsYouTasks()} key={(t) => t.id}>
              {(task) => (
                <View
                  testID={`next-tasks-whiteboard-needs-${task().id}`}
                  role="button"
                  accessibilityLabel={`#${task().number} ${task().title}`}
                  onPress={() => props.onSelectTask(task().id)}
                  hoverStyle={{ backgroundColor: el().cardHover }}
                  activeStyle={{ opacity: opacity.hover }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    ...el().cardStyle,
                    cursor: "pointer",
                    maxWidth: "100%",
                  }}
                >
                  <TaskGlyph status={task().status} />
                  <NextText variant="caption" tone="faint" mono>
                    {`#${task().number}`}
                  </NextText>
                  <NextText
                    variant="caption"
                    tone="ink"
                    weight={weight.medium}
                    lines={1}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    {task().title}
                  </NextText>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>

      {/* Hand-drawn task cards connected by curved dependency arrows */}
      <NextScroll horizontal scrollbar={false}>
        <View
          style={{
            position: "relative",
            width: geom().width,
            height: geom().height + space[12],
          }}
        >
          <Image
            src={svgUri()}
            fadeDuration={0}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: geom().width,
              height: geom().height + space[12],
              pointerEvents: "none",
            }}
          />

          <Each of={geom().nodes} key={(node) => node.task.id}>
            {(node) => {
              const deps = () => unfinishedDeps(node().task);
              const badge = () => taskRunBadge(node().task);
              return (
                <View
                  testID={`next-tasks-whiteboard-node-${node().task.id}`}
                  role="button"
                  accessibilityLabel={`#${node().task.number} ${node().task.title}`}
                  onPress={() => props.onSelectTask(node().task.id)}
                  hoverStyle={{ backgroundColor: c().overlay }}
                  activeStyle={{ opacity: opacity.hover }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    position: "absolute",
                    left: node().x,
                    top: node().y,
                    width: node().width,
                    height: node().height,
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    justifyContent: "center",
                    gap: space[2],
                    borderRadius: radius.md,
                    cursor: "pointer",
                  }}
                >
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[4],
                    }}
                  >
                    <View
                      style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}
                    >
                      <TaskGlyph status={node().task.status} />
                      <NextText variant="caption" tone="faint" mono>
                        {`#${node().task.number}`}
                      </NextText>
                    </View>
                    <If when={badge()}>
                      {(b) => (
                        <NextText
                          variant="caption"
                          tone={b().live ? "green" : "warningInk"}
                          mono
                        >
                          {b().label}
                        </NextText>
                      )}
                    </If>
                  </View>
                  <NextText
                    variant="caption"
                    tone="ink"
                    weight={weight.medium}
                    lines={1}
                  >
                    {node().task.title}
                  </NextText>
                  <If when={deps().length > 0}>
                    <NextText
                      variant="caption"
                      tone="warningInk"
                      mono
                      lines={1}
                    >
                      {deps().length === 1
                        ? uiText("taskWhiteboardWaitsShort", {
                            number: deps()[0]!.number,
                          })
                        : uiText("taskWhiteboardWaitsMore", {
                            number: deps()[0]!.number,
                            more: deps().length - 1,
                          })}
                    </NextText>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </NextScroll>
    </View>
  );
}

function DockedEdgeSection(props: {
  label: string;
  edges: readonly TaskDependencyView[];
  onSelectTask: (taskId: string) => void;
}) {
  const c = colors();
  return (
    <If when={props.edges.length > 0}>
      <View style={{ gap: space[4] }}>
        <NextText variant="caption" tone="muted" weight={weight.medium}>
          {props.label}
        </NextText>
        <View style={{ gap: space[2] }}>
          <Each of={props.edges} key={(edge) => edge.taskId}>
            {(edge) => (
              <View
                testID={`next-docked-edge-${edge().taskId}`}
                role="button"
                accessibilityLabel={`#${edge().number} ${edge().title}`}
                onPress={() => props.onSelectTask(edge().taskId)}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                activeStyle={{
                  backgroundColor: c().selected,
                  opacity: opacity.hover,
                }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  gap: space[4],
                  paddingVertical: space[4],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <TaskGlyph status={edge().status} />
                <NextText variant="caption" tone="faint" mono>
                  {`#${edge().number}`}
                </NextText>
                <NextText variant="caption" lines={1} style={{ flex: 1 }}>
                  {edge().title}
                </NextText>
                <KubaiIcon name="right" sm tone="faint" />
              </View>
            )}
          </Each>
        </View>
      </View>
    </If>
  );
}

function DockedTaskDetail(props: {
  taskId: string;
  panelWidth: number;
  onBack: () => void;
  onSelectTask: (taskId: string) => void;
  onOpenArtifact?: (artifact: ArtifactPreviewTarget, version?: number) => void;
  onCloseDrawer?: () => void;
}) {
  const host = useHost();
  const transport = useTransport();
  const c = colors();
  const text = useText();
  const canShare = useShareAvailable();
  let shareBtnRef: ViewRef | undefined;
  const fullGoal = signal(false);
  const goalViewOverride = signal<"whiteboard" | "raw" | null>(null);
  effect(() => {
    void props.taskId;
    goalViewOverride.set(null);
    fullGoal.set(false);
  });
  const actionsOpen = signal(false);
  const editingOpen = signal(false);
  const returning = signal(false);
  const confirmDelete = signal(false);
  const confirmArchive = signal(false);
  const detailModalOpen = signal(false);
  const previewArtifact = signal<
    { id: string; title: string; version?: number } | undefined
  >(undefined);
  const inspectingRun = signal<TaskRunView | undefined>(undefined);
  const openArtifact = (artifact: {
    id: string;
    title: string;
    version?: number;
  }) => {
    if (props.onOpenArtifact) {
      props.onOpenArtifact(artifact, artifact.version);
    } else {
      previewArtifact.set(artifact);
    }
  };

  const taskLoad = useSubscription(() =>
    tasksApi.subscriptions.detail(props.taskId),
  );
  const detail = () => taskLoad.data()?.detail;
  const summary = () => host.tasks().find((t) => t.id === props.taskId);
  const activity = () => taskLoad.data()?.activity ?? [];

  const updateMutation = useMutation(() =>
    tasksApi.mutations.update(transport),
  );
  const rerunMutation = useMutation(() => tasksApi.mutations.rerun(transport));
  const interruptMutation = useMutation(() =>
    tasksApi.mutations.interrupt(transport),
  );
  const archiveMutation = useMutation(() =>
    tasksApi.mutations.archive(transport),
  );
  const unarchiveMutation = useMutation(() =>
    tasksApi.mutations.unarchive(transport),
  );
  const cancelWatchMutation = useMutation(() =>
    tasksApi.mutations.cancelWatch(transport),
  );

  async function updateStatus(nextStatus: BoardTaskStatus) {
    const currentTask = detail() ?? summary();
    if (!currentTask || currentTask.status === nextStatus) return;
    const execId = taskExecutorId(currentTask);
    const executorName = execId
      ? (host.agent(execId)?.name ?? execId)
      : uiText("theExecutor");
    const res = await confirmNextTaskMove({
      host,
      task: currentTask,
      targetStatus: nextStatus,
      targetStatusLabel: taskStatusLabel(nextStatus),
      executorName,
    });
    if (!res.confirmed) return;
    updateMutation.mutate({
      taskId: props.taskId,
      status: nextStatus,
      ...res.choices,
    });
  }

  async function rerunTask() {
    actionsOpen.set(false);
    const currentTask = detail() ?? summary();
    if (!currentTask) return;
    const execId = taskExecutorId(currentTask);
    const executorName = execId
      ? (host.agent(execId)?.name ?? execId)
      : uiText("theExecutor");
    const ok = await confirmNextTaskRerun({
      task: currentTask,
      executorName,
    });
    if (!ok) return;
    rerunMutation.mutate({ taskId: props.taskId });
  }

  function interruptTask(runId?: string) {
    actionsOpen.set(false);
    if (!runId) return;
    interruptMutation.mutate({ taskId: props.taskId, runId });
  }

  const archiveTargets = () => tasksRunningUnder(host.tasks(), props.taskId);

  function toggleArchive(archived: boolean) {
    actionsOpen.set(false);
    if (archived) unarchiveMutation.mutate({ taskId: props.taskId });
    else if (archiveTargets().length > 0) confirmArchive.set(true);
    else void archiveTask(false);
  }

  async function archiveTask(stopRuns: boolean) {
    confirmArchive.set(false);
    try {
      await archiveMutation.mutateAsync({ taskId: props.taskId, stopRuns });
      props.onBack();
    } catch {
      // Global errorPolicy routes wire/server failures through MutationCache.
    }
  }

  function cancelWatch() {
    cancelWatchMutation.mutate({ taskId: props.taskId });
  }

  return (
    <If
      when={taskLoad.status() === "ready" ? detail() : undefined}
      else={
        <View
          testID="next-docked-task-loading-shell"
          style={{ ...grow, minHeight: 0 }}
        >
          <View
            testID="next-docked-top-bar"
            style={{
              ...row,
              justifyContent: "space-between",
              height: dockedTopBarHeight,
              paddingHorizontal: space[12],
              flexShrink: 0,
            }}
          >
            <View
              testID="next-docked-task-back"
              role="button"
              accessibilityLabel={text("tasks")}
              onPress={props.onBack}
              hoverStyle={{ backgroundColor: c().selected }}
              activeStyle={{
                backgroundColor: c().selected,
                opacity: opacity.hover,
              }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[2],
                height: control.sm,
                paddingHorizontal: space[4],
                borderRadius: radius.md,
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="back" sm />
              <NextText variant="caption" tone="ink" weight={weight.medium}>
                {text("tasks")}
              </NextText>
            </View>
            <If when={summary()}>
              {(sum) => (
                <NextText variant="caption" tone="muted" mono>
                  {`#${sum().number}`}
                </NextText>
              )}
            </If>
          </View>
          <View style={{ ...grow, padding: space[12] }}>
            <NextEmptyState
              testID="next-docked-task-empty"
              size="page"
              width="narrow"
              load={taskLoad}
              loading={<NextDetailSkeleton label={uiText("loadingTask")} />}
              empty={{
                title: uiText("loadFailedMissing"),
              }}
            />
          </View>
        </View>
      }
    >
      {(item) => {
        const execId = () => taskExecutorId(item());
        const assignee = () => (execId() ? host.agent(execId()) : undefined);
        const assigneeName = () => assignee()?.name ?? text("nextUnassigned");
        const blockError = () => taskBlockReason(item(), item());
        /** The agent whose run failed, when one did: a failure reads as its runner's. */
        const failedByName = () => {
          const id = failedRunAgentId(item(), item());
          return id === null ? undefined : (host.agent(id)?.name ?? id);
        };
        const activeWatch = () => {
          const w = item().watchDetail ?? activeExternalWait(item());
          return w && isWatchActive(w) ? w : undefined;
        };
        const activeRuns = () => item().runs.filter(activeTaskRun);
        const description = () => item().description ?? "";
        const whiteboardModel = () =>
          parseTaskWhiteboard({
            title: item().title,
            description: description(),
            status: item().status,
          });
        const goalViewMode = (): "whiteboard" | "raw" => {
          if (!whiteboardModel().hasStructuredContent) return "raw";
          return goalViewOverride() ?? "whiteboard";
        };
        const longGoal = () => description().length > goalPreview;
        const goalText = () =>
          fullGoal() || !longGoal()
            ? description()
            : `${description().slice(0, goalPreview)}…`;
        const creatorName = () =>
          item().createdBy.kind === "user"
            ? text("nextYou")
            : item().createdBy.kind === "agent" && item().createdBy.agentId
              ? (host.agent(item().createdBy.agentId)?.name ??
                item().createdBy.agentId!)
              : "Eta";
        const parentTask = () =>
          item().ancestors?.length
            ? item().ancestors![item().ancestors!.length - 1]
            : undefined;
        const taskSummary = () => extractTaskSummaryComment(activity(), item());
        const pullGroups = () => {
          const summaryId = taskSummary()?.id;
          const otherComments = activity()
            .filter((ev) => ev.kind === "comment" && ev.id !== summaryId)
            .map((ev) => ev.body);
          return extractTaskPulls({
            detail: item(),
            summary: taskSummary()?.body,
            description: item().description,
            comments: otherComments,
          });
        };
        const deliverables = () => pullGroups().deliverables;
        const primaryRepo = () => deliverables()[0]?.repo;

        const el = () => nextElevation(c());
        return (
          <View
            testID="next-docked-task-detail"
            style={{ ...grow, minHeight: 0 }}
          >
            {/* Region A: Pinned Top Bar (12px rail, 1 focal tactile status pill) */}
            <View
              testID="next-docked-top-bar"
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[4],
                height: dockedTopBarHeight,
                paddingHorizontal: space[12],
                flexShrink: 0,
              }}
            >
              <View style={{ ...row, gap: space[4], minWidth: 0, flex: 1 }}>
                <View
                  testID="next-docked-task-back"
                  role="button"
                  accessibilityLabel={text("tasks")}
                  onPress={props.onBack}
                  hoverStyle={{ backgroundColor: c().selected }}
                  activeStyle={{
                    backgroundColor: c().selected,
                    opacity: opacity.hover,
                  }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[2],
                    height: control.sm,
                    paddingHorizontal: space[4],
                    borderRadius: radius.md,
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="back" sm />
                  <NextText variant="caption" tone="ink" weight={weight.medium}>
                    {text("tasks")}
                  </NextText>
                </View>
                <NextText variant="caption" tone="faint" mono>
                  {`#${item().number}`}
                </NextText>
              </View>

              <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                <NextTaskStatusPicker
                  status={item().status}
                  subtasks={item().subtasks}
                  onSelectStatus={updateStatus}
                  buttonTestID="next-docked-status-btn"
                  popoverTestID="next-docked-status-picker"
                  optionTestIdPrefix="next-docked-status-"
                  variant="card"
                />

                <If when={canShare()}>
                  <View
                    ref={(node) => {
                      shareBtnRef = node;
                    }}
                    testID="next-docked-share-btn"
                    role="button"
                    accessibilityLabel={uiText("shareTask")}
                    tooltip={nextHintTooltip(uiText("shareTask"))}
                    onPress={() =>
                      void showShare({
                        ...buildTaskSharePayload({
                          number: item().number,
                          title: item().title,
                          statusLabel: taskStatusLabel(item().status),
                          summary: taskSummary()?.body,
                          description: item().description,
                          primaryPrUrl: deliverables()[0]?.url,
                        }),
                        anchor: shareBtnRef,
                      }).catch(() => undefined)
                    }
                    hoverStyle={{ backgroundColor: c().selected }}
                    activeStyle={{
                      backgroundColor: c().selected,
                      opacity: opacity.hover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      width: control.sm,
                      height: control.sm,
                      borderRadius: radius.md,
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="share" sm />
                  </View>
                </If>

                <NextPopover
                  open={actionsOpen()}
                  onOpenChange={actionsOpen.set}
                  popupStyle={{ padding: space[4], minWidth: sortMenuMinWidth }}
                  trigger={
                    <View
                      testID="next-docked-actions-btn"
                      role="button"
                      accessibilityLabel={uiText("taskActions")}
                      accessibilityState={{ expanded: actionsOpen() }}
                      hoverStyle={{ backgroundColor: c().selected }}
                      activeStyle={{
                        backgroundColor: c().selected,
                        opacity: opacity.hover,
                      }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        width: control.sm,
                        height: control.sm,
                        borderRadius: radius.md,
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name="more" sm />
                    </View>
                  }
                >
                  <View
                    testID="next-docked-actions-menu"
                    style={{ gap: space[2] }}
                  >
                    <View
                      testID="next-docked-action-edit"
                      role="button"
                      onPress={() => {
                        actionsOpen.set(false);
                        editingOpen.set(true);
                      }}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      activeStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                        opacity: opacity.hover,
                      }}
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption">{text("nextEdit")}</NextText>
                    </View>

                    <If
                      when={
                        item().status === "in_review" &&
                        !followsSubtasks(item())
                      }
                    >
                      <View
                        testID="next-docked-action-return"
                        role="button"
                        onPress={() => {
                          actionsOpen.set(false);
                          returning.set(true);
                        }}
                        hoverStyle={{
                          backgroundColor: nextElevation(c()).cardHover,
                        }}
                        activeStyle={{
                          backgroundColor: nextElevation(c()).cardHover,
                          opacity: opacity.hover,
                        }}
                        style={{
                          paddingVertical: space[4],
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="caption">
                          {uiText("sendBack")}
                        </NextText>
                      </View>
                    </If>

                    <If
                      when={activeRuns().length > 0}
                      else={
                        !followsSubtasks(item()) && (
                          <View
                            testID="next-docked-action-rerun"
                            role="button"
                            onPress={() => void rerunTask()}
                            hoverStyle={{
                              backgroundColor: nextElevation(c()).cardHover,
                            }}
                            activeStyle={{
                              backgroundColor: nextElevation(c()).cardHover,
                              opacity: opacity.hover,
                            }}
                            style={{
                              paddingVertical: space[4],
                              paddingHorizontal: space[8],
                              borderRadius: radius.sm,
                              cursor: "pointer",
                            }}
                          >
                            <NextText variant="caption">
                              {uiText("rerun")}
                            </NextText>
                          </View>
                        )
                      }
                    >
                      <View
                        testID="next-docked-action-interrupt"
                        role="button"
                        onPress={() => void interruptTask(activeRuns()[0]?.id)}
                        hoverStyle={{ backgroundColor: c().redFill }}
                        activeStyle={{
                          backgroundColor: c().redFill,
                          opacity: opacity.hover,
                        }}
                        style={{
                          paddingVertical: space[4],
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="caption" tone="red">
                          {text("nextStop")}
                        </NextText>
                      </View>
                    </If>

                    <View
                      testID="next-docked-action-archive"
                      role="button"
                      onPress={() => toggleArchive(Boolean(item().archivedAt))}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      activeStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                        opacity: opacity.hover,
                      }}
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption">
                        {item().archivedAt
                          ? text("nextRestore")
                          : text("nextArchive")}
                      </NextText>
                    </View>

                    <View
                      testID="next-docked-action-details"
                      role="button"
                      onPress={() => {
                        actionsOpen.set(false);
                        detailModalOpen.set(true);
                      }}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      activeStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                        opacity: opacity.hover,
                      }}
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption">
                        {text("nextDetails")}
                      </NextText>
                    </View>

                    <View
                      testID="next-docked-action-delete"
                      role="button"
                      onPress={() => {
                        actionsOpen.set(false);
                        confirmDelete.set(true);
                      }}
                      hoverStyle={{ backgroundColor: c().redFill }}
                      activeStyle={{
                        backgroundColor: c().redFill,
                        opacity: opacity.hover,
                      }}
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption" tone="red">
                        {text("nextDeleteTask")}
                      </NextText>
                    </View>
                  </View>
                </NextPopover>
              </View>
            </View>

            {/* Region B: Scrollable Middle Area (12px rail, 1 focal Goal card) */}
            <NextScroll
              testID="next-docked-scroll"
              style={grow}
              contentStyle={{
                maxWidth: "100%",
                minWidth: 0,
                paddingHorizontal: space[12],
                paddingTop: space[4],
                paddingBottom: space[12],
                gap: space[12],
              }}
              scrollbar={false}
            >
              {/* Title + compact inline meta directly on recessed */}
              <View style={{ gap: space[4] }}>
                <View
                  testID="next-docked-title-block"
                  style={{ gap: space[4] }}
                >
                  <NextText variant="body" weight={weight.strong}>
                    {item().title}
                  </NextText>
                  <If when={item().archivedAt}>
                    <View testID="next-docked-archived-tag">
                      <NextText variant="caption" tone="muted">
                        {text("nextArchivedTag")}
                      </NextText>
                    </View>
                  </If>
                </View>
                <View
                  testID="next-docked-meta"
                  style={{ ...row, gap: space[4], flexWrap: "wrap" }}
                >
                  <WinkfoldAvatar
                    id={execId() ?? item().createdBy.agentId}
                    seed={
                      execId() || item().createdBy.agentId ? undefined : "user"
                    }
                    size={rowAvatarSize}
                    shape="circle"
                    state={taskFaceState(item())}
                  />
                  <NextText variant="caption" tone="ink" weight={weight.medium}>
                    {assigneeName()}
                  </NextText>
                  <NextText variant="caption" tone="faint">
                    ·
                  </NextText>
                  <NextText variant="caption" tone="muted" tabular>
                    {`${creatorName()} · ${relativeTime(item().createdAt)}`}
                  </NextText>
                </View>
                <NextTaskSourceButton
                  taskId={item().id}
                  beforeOpen={props.onCloseDrawer}
                />
              </View>

              {/* The ONE focal elevated surface in Region B: Goal card with [Whiteboard | Raw] toggle */}
              <If when={description()}>
                <View
                  testID="next-docked-goal"
                  style={{
                    ...el().cardStyle,
                    borderRadius: radius.lg,
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    gap: space[8],
                  }}
                >
                  <If when={whiteboardModel().hasStructuredContent}>
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[8],
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="muted"
                        weight={weight.medium}
                      >
                        {uiText("taskWhiteboardStepsCount", {
                          count: whiteboardModel().steps.length,
                        })}
                      </NextText>
                      <SegControl
                        testID="next-docked-goal-mode-toggle"
                        accessibilityLabel={uiText("taskWhiteboardViewMode")}
                        value={goalViewMode()}
                        options={[
                          {
                            value: "whiteboard" as const,
                            label: uiText("taskViewWhiteboard"),
                          },
                          {
                            value: "raw" as const,
                            label: uiText("taskViewRaw"),
                          },
                        ]}
                        onChange={(v) => goalViewOverride.set(v)}
                      />
                    </View>
                  </If>

                  <If
                    when={goalViewMode() === "whiteboard"}
                    else={
                      <View style={{ gap: space[4] }}>
                        <NextMarkdown
                          text={{ text: goalText() }}
                          variant="small"
                          selectable
                        />
                        <If when={longGoal()}>
                          <View
                            testID="next-docked-goal-toggle"
                            role="button"
                            onPress={() => fullGoal.set(!fullGoal())}
                            hoverStyle={{ opacity: opacity.hover }}
                            activeStyle={{ opacity: opacity.muted }}
                            style={{
                              cursor: "pointer",
                              alignSelf: "flex-start",
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone="blue"
                              weight={weight.medium}
                            >
                              {fullGoal()
                                ? uiText("collapseFullText")
                                : uiText("expandFullText")}
                            </NextText>
                          </View>
                        </If>
                      </View>
                    }
                  >
                    <TaskWhiteboardView
                      model={whiteboardModel()}
                      panelWidth={props.panelWidth}
                      dependsOn={item().dependsOn}
                      dependents={item().dependents}
                      onSelectTask={props.onSelectTask}
                    />
                  </If>
                </View>
              </If>

              {/* Deliverable PRs (clickable short-ref chip + icon-only Share; no "Open" text) */}
              <If when={deliverables().length > 0}>
                <View
                  testID="next-docked-deliverables"
                  style={{ gap: space[4] }}
                >
                  <Each
                    of={deliverables()}
                    key={(pr) => `${pr.repo}#${pr.number}`}
                  >
                    {(pr) => {
                      const shortRef = () =>
                        formatPrShortRef(pr(), primaryRepo());
                      let prShareRef: ViewRef | undefined;
                      return (
                        <View
                          style={{
                            ...row,
                            gap: space[4],
                            minWidth: 0,
                          }}
                        >
                          <View
                            testID={`next-docked-pr-${pr().number}`}
                            role="button"
                            accessibilityLabel={
                              pr().title
                                ? `${shortRef()} ${pr().title}`
                                : shortRef()
                            }
                            onPress={() =>
                              void host.action(() => openUrl(pr().url))
                            }
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            activeStyle={{
                              backgroundColor: c().selected,
                              opacity: opacity.hover,
                            }}
                            focusVisibleStyle={focusRing(c(), "inset")}
                            style={{
                              ...row,
                              flex: 1,
                              minWidth: 0,
                              gap: space[4],
                              paddingVertical: space[4],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              cursor: "pointer",
                            }}
                          >
                            <KubaiIcon name="gitBranch" sm tone="mutedInk" />
                            <NextText
                              variant="caption"
                              tone="ink"
                              weight={weight.medium}
                              mono
                              tabular
                              style={{ flexShrink: 0 }}
                            >
                              {shortRef()}
                            </NextText>
                            <If when={pr().title}>
                              <NextText
                                variant="caption"
                                tone="muted"
                                lines={1}
                                style={{ flex: 1, minWidth: 0 }}
                              >
                                {pr().title}
                              </NextText>
                            </If>
                          </View>
                          <If when={canShare()}>
                            <View
                              ref={(node) => {
                                prShareRef = node;
                              }}
                              testID={`next-docked-pr-share-${pr().number}`}
                              role="button"
                              accessibilityLabel={uiText("sharePullRequest", {
                                ref: shortRef(),
                              })}
                              tooltip={nextHintTooltip(
                                uiText("sharePullRequest", { ref: shortRef() }),
                              )}
                              onPress={() =>
                                void showShare({
                                  title: pr().title
                                    ? `${shortRef()} ${pr().title}`
                                    : shortRef(),
                                  url: pr().url,
                                  anchor: prShareRef,
                                }).catch(() => undefined)
                              }
                              hoverStyle={{ backgroundColor: c().selected }}
                              activeStyle={{
                                backgroundColor: c().selected,
                                opacity: opacity.hover,
                              }}
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                width: control.sm,
                                height: control.sm,
                                borderRadius: radius.md,
                                alignItems: "center",
                                justifyContent: "center",
                                flexShrink: 0,
                                cursor: "pointer",
                              }}
                            >
                              <KubaiIcon name="share" sm tone="mutedInk" />
                            </View>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>

              {/* Parent & Subtasks: calm on recessed, selectedSoft on hover */}
              <If when={parentTask()}>
                {(parent) => (
                  <View style={{ gap: space[4] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.medium}
                    >
                      {text("nextParentTask")}
                    </NextText>
                    <View
                      testID={`next-docked-parent-${parent().taskId}`}
                      role="button"
                      onPress={() => props.onSelectTask(parent().taskId)}
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      activeStyle={{
                        backgroundColor: c().selected,
                        opacity: opacity.hover,
                      }}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        gap: space[4],
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        cursor: "pointer",
                      }}
                    >
                      <TaskGlyph status={parent().status} />
                      <NextText variant="caption" tone="faint" mono>
                        {`#${parent().number}`}
                      </NextText>
                      <NextText variant="caption" lines={1} style={{ flex: 1 }}>
                        {parent().title}
                      </NextText>
                      <KubaiIcon name="right" sm tone="faint" />
                    </View>
                  </View>
                )}
              </If>

              <If when={(item().children?.length ?? 0) > 0}>
                <View style={{ gap: space[4] }}>
                  <NextText
                    variant="caption"
                    tone="muted"
                    weight={weight.medium}
                  >
                    {text("nextSubtasks")}
                  </NextText>
                  <View style={{ gap: space[2] }}>
                    <Each of={item().children ?? []} key={(ch) => ch.taskId}>
                      {(ch) => (
                        <View
                          testID={`next-docked-subtask-${ch().taskId}`}
                          role="button"
                          onPress={() => props.onSelectTask(ch().taskId)}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          focusVisibleStyle={focusRing(c(), "inset")}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            cursor: "pointer",
                          }}
                        >
                          <TaskGlyph status={ch().status} />
                          <NextText variant="caption" tone="faint" mono>
                            {`#${ch().number}`}
                          </NextText>
                          <NextText
                            variant="caption"
                            lines={1}
                            style={{ flex: 1 }}
                          >
                            {ch().title}
                          </NextText>
                          <KubaiIcon name="right" sm tone="faint" />
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </If>

              {/* Dependencies (Before / After) */}
              <DockedEdgeSection
                label={uiText("tasksBefore", {
                  count: item().dependsOn?.length ?? 0,
                })}
                edges={item().dependsOn ?? []}
                onSelectTask={props.onSelectTask}
              />
              <DockedEdgeSection
                label={uiText("tasksAfter", {
                  count: item().dependents?.length ?? 0,
                })}
                edges={item().dependents ?? []}
                onSelectTask={props.onSelectTask}
              />

              {/* Message & Activity Thread */}
              <If when={activity().length > 0}>
                <NextTaskTimeline
                  entries={activity()}
                  runs={item().runs}
                  executorAgentId={execId()}
                  fallbackSeed={resolveAgentAvatarSeed(host, execId())}
                  compact
                  bubbleVariant="card"
                  onSelectTask={props.onSelectTask}
                  onPreviewArtifact={openArtifact}
                  onInspectRun={(run) => inspectingRun.set(run)}
                />
              </If>

              {/* Running Background Processes */}
              <NextTaskBackgroundList task={item()} variant="card" />

              {/* Inline Task Questions */}
              <If when={item().runs.length}>
                <NextTaskQuestions runs={item().runs} variant="card" />
              </If>
            </NextScroll>

            {/* Region C: Pinned Bottom Dock (12px rail, 1 focal composer card) */}
            <View
              testID="next-docked-composer-zone"
              style={{
                flexShrink: 0,
                backgroundColor: el().recessed,
                paddingTop: space[8],
                paddingHorizontal: space[12],
                paddingBottom: space[12],
                gap: space[8],
              }}
            >
              <NextTaskLiveRunStrip
                task={item()}
                executorName={assigneeName()}
                compact
              />
              <If when={activeWatch() || item().status === "blocked"}>
                <View style={{ gap: space[4] }}>
                  <If when={activeWatch()}>
                    {(w) => (
                      <NextExternalWaitCard
                        testID="next-docked-external-wait"
                        cancelTestID="next-docked-cancel-watch-btn"
                        surface="canvas"
                        compact
                        showHistory={false}
                        watch={w()}
                        cancelling={cancelWatchMutation.isPending()}
                        onCancel={() => cancelWatch()}
                      />
                    )}
                  </If>
                  <If when={item().status === "blocked"}>
                    <NextStatusBanner
                      testID="next-docked-blocked"
                      tone="danger"
                      surface="canvas"
                      indicator="dot"
                      compact
                      lead={
                        failedByName()
                          ? uiText("taskBlockedBy", { name: failedByName()! })
                          : text("nextBlocked")
                      }
                      message={blockError() || undefined}
                      lines={2}
                    />
                  </If>
                </View>
              </If>
              <NextTaskCommentBox
                taskId={props.taskId}
                task={item()}
                activity={activity()}
                assigneeName={assigneeName()}
                compact
                inputTestID="next-docked-reply-input"
                sendTestID="next-docked-reply-send"
              />
            </View>

            {/* Shared Edit Task Modal */}
            <NextTaskEditModal
              task={item()}
              open={editingOpen()}
              onClose={() => editingOpen.set(false)}
              titleTestID="next-docked-edit-title"
              descTestID="next-docked-edit-desc"
              saveTestID="next-docked-edit-save"
            />

            {/* Shared Delete Confirmation Modal */}
            <NextTaskDeleteModal
              task={item()}
              open={confirmDelete()}
              onClose={() => confirmDelete.set(false)}
              onDeleted={props.onBack}
              confirmTestID="next-docked-confirm-delete"
            />

            <NextTaskArchiveModal
              task={item()}
              open={confirmArchive()}
              activeTargets={archiveTargets()}
              busy={archiveMutation.isPending()}
              onClose={() => confirmArchive.set(false)}
              onConfirm={(stopRuns) => void archiveTask(stopRuns)}
              testID="next-docked-archive-confirm"
              confirmTestID="next-docked-archive-confirm-btn"
            />

            {/* Shared Return / Rework Modal */}
            <NextTaskReturnModal
              task={item()}
              open={returning()}
              onClose={() => returning.set(false)}
            />

            {/* Details Modal */}
            <If when={detailModalOpen()}>
              <NextTaskDetailModal
                taskId={props.taskId}
                onClose={() => detailModalOpen.set(false)}
                onOpenInChat={() => detailModalOpen.set(false)}
                onOpenSource={props.onCloseDrawer}
                onSelectTask={(id) => {
                  detailModalOpen.set(false);
                  props.onSelectTask(id);
                }}
                onDeleted={() => {
                  detailModalOpen.set(false);
                  props.onBack();
                }}
                onOpenArtifact={props.onOpenArtifact}
              />
            </If>

            <If when={previewArtifact()}>
              {(art) => (
                <ArtifactPreviewModal
                  artifact={art()}
                  version={art().version}
                  onClose={() => previewArtifact.set(undefined)}
                />
              )}
            </If>

            <If when={inspectingRun()}>
              {(run) => {
                const liveRun = () =>
                  item().runs.find((entry) => entry.id === run().id) ?? run();
                const aid = () =>
                  liveRun().agentId ??
                  item().assigneeAgentId ??
                  item().createdBy.agentId ??
                  "agent";
                const senderName = () =>
                  liveRun().agentId === null
                    ? assigneeName()
                    : (host.agent(liveRun().agentId)?.name ??
                      text("nextExecutor"));
                const nextAt = () => nextTaskRunAt(item().runs, liveRun());
                return (
                  <NextProcessModal
                    taskRun={liveRun()}
                    nextRunAt={nextAt()}
                    session={liveRun().sessionId}
                    senderName={senderName()}
                    avatarSeed={resolveAgentAvatarSeed(host, aid())}
                    onClose={() => inspectingRun.set(undefined)}
                  />
                );
              }}
            </If>
          </View>
        );
      }}
    </If>
  );
}

function TaskTreeRow(props: {
  entry: TreeRow;
  allTasks: BoardTaskView[];
  timeFirst?: boolean;
  muted?: boolean;
  active?: boolean;
  onSelectTask: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();
  const t = () => props.entry.task;
  const badge = () => taskRunBadge(t());
  const execId = () => taskExecutorId(t());
  const assigneeName = () =>
    execId()
      ? (host.agent(execId())?.name ?? execId()!)
      : text("nextUnassigned");
  const subTotal = () => t().subtasks?.total ?? 0;
  const subDone = () => t().subtasks?.done ?? 0;
  const subText = () => (subTotal() ? `${subDone()}/${subTotal()}` : "");
  const subFillWidth = () =>
    subTotal() ? Math.round((subDone() / subTotal()) * subtaskTrackWidth) : 0;
  const changedAt = () => latestChange(t(), props.allTasks);
  const needingCount = () =>
    props.entry.parent && !props.entry.open
      ? needingYou(t(), props.allTasks)
      : 0;
  const waitingDeps = () => unfinishedDeps(t());
  const isChild = () => props.entry.depth > 0;

  return (
    <View
      testID={`next-task-row-${t().id}`}
      role="button"
      accessibilityLabel={`#${t().number} ${t().title}`}
      activeStyle={{ opacity: opacity.hover }}
      onPress={() => props.onSelectTask(t().id)}
      hoverStyle={{
        backgroundColor: props.active ? el().cardHover : c().selectedSoft,
      }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        paddingVertical: isChild() ? space[4] : space[8],
        paddingLeft: space[8] + props.entry.depth * space[16],
        paddingRight: space[8],
        borderRadius: 0,
        gap: space[4],
        opacity: props.muted ? opacity.muted : 1,
        ...(props.active ? el().cardStyle : el().cardGhostStyle),
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, gap: space[4] }}>
        <If when={props.entry.parent}>
          <View
            testID={`next-task-toggle-${t().id}`}
            role="button"
            accessibilityLabel={uiText(
              props.entry.open ? "subtasksHide" : "subtasksShow",
              { title: t().title },
            )}
            accessibilityState={{ expanded: props.entry.open }}
            onPress={() => setParentOpen(t().id, !props.entry.open)}
            hoverStyle={{ backgroundColor: c().selected }}
            activeStyle={{
              backgroundColor: c().selected,
              opacity: opacity.hover,
            }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: chevronButtonSize,
              height: chevronButtonSize,
              borderRadius: radius.sm,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name={props.entry.open ? "down" : "right"} sm />
          </View>
        </If>
        <TaskGlyph status={t().status} />
        <NextText
          variant={isChild() ? "caption" : "small"}
          weight={isChild() ? weight.regular : weight.medium}
          lines={1}
          style={{ flex: 1, minWidth: 0 }}
        >
          {t().title}
        </NextText>
      </View>

      <View
        style={{
          ...row,
          gap: space[4],
          minWidth: 0,
          paddingLeft:
            rowIndent + (props.entry.parent ? chevronButtonSize + space[4] : 0),
        }}
      >
        <NextText variant="caption" tone="faint" mono style={{ flexShrink: 0 }}>
          {`#${t().number}`}
        </NextText>
        <If when={execId()}>
          {(aid) => (
            <WinkfoldAvatar
              id={aid()}
              size={rowAvatarSize}
              shape="circle"
              state={taskFaceState(t())}
              frozen
            />
          )}
        </If>
        <If when={props.timeFirst}>
          <NextText
            variant="caption"
            tone="mutedInk"
            tabular
            style={{ flexShrink: 0 }}
          >
            {relativeTime(changedAt())}
          </NextText>
          <NextText variant="caption" tone="faint" style={{ flexShrink: 0 }}>
            ·
          </NextText>
        </If>
        <If
          when={badge()}
          else={
            <NextText
              variant="caption"
              tone="muted"
              lines={1}
              style={{ flexShrink: 1, minWidth: 0 }}
            >
              {assigneeName()}
            </NextText>
          }
        >
          {(b) => (
            <View
              style={{
                paddingVertical: space[1],
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                backgroundColor: b().live ? c().greenFill : c().warningFill,
                flexShrink: 0,
              }}
            >
              <NextText
                variant="caption"
                tone={b().live ? "green" : "warningInk"}
                weight={weight.medium}
                mono
              >
                {b().label}
              </NextText>
            </View>
          )}
        </If>
        <If when={waitingDeps().length > 0}>
          <View
            testID={`next-task-row-waits-${t().id}`}
            style={{
              paddingVertical: space[1],
              paddingHorizontal: space[4],
              borderRadius: radius.sm,
              backgroundColor: c().warningFill,
              flexShrink: 0,
            }}
          >
            <NextText
              variant="caption"
              tone="warningInk"
              weight={weight.medium}
              mono
            >
              {waitingDeps().length === 1
                ? uiText("taskWhiteboardWaitsShort", {
                    number: waitingDeps()[0]!.number,
                  })
                : uiText("taskWhiteboardWaitsMore", {
                    number: waitingDeps()[0]!.number,
                    more: waitingDeps().length - 1,
                  })}
            </NextText>
          </View>
        </If>
        <If when={needingCount() > 0}>
          <NextText
            variant="caption"
            tone="warningInk"
            tabular
            style={{ flexShrink: 0 }}
          >
            {uiText("subtasksNeedYou", { count: needingCount() })}
          </NextText>
        </If>
        <If when={subText()}>
          {(st) => (
            <View
              style={{
                ...row,
                gap: space[4],
                marginLeft: props.timeFirst ? "auto" : 0,
                flexShrink: 0,
              }}
            >
              <View
                style={{
                  width: subtaskTrackWidth,
                  height: space[4],
                  borderRadius: radius.pill,
                  backgroundColor: c().selected,
                  overflow: "hidden",
                }}
              >
                <View
                  style={{
                    width: subFillWidth(),
                    height: space[4],
                    backgroundColor: c().green,
                  }}
                />
              </View>
              <NextText variant="caption" tone="faint" mono>
                {st()}
              </NextText>
            </View>
          )}
        </If>
        <If when={!props.timeFirst}>
          <NextText
            variant="caption"
            tone="faint"
            tabular
            style={{ marginLeft: subText() ? 0 : "auto", flexShrink: 0 }}
          >
            {relativeTime(changedAt())}
          </NextText>
        </If>
      </View>
    </View>
  );
}

/**
 * Right-sidebar Tasks tab + Docked Detail:
 * - 2-mode sort menu (`needs` [default] / `updated`) + `+ New` button
 * - Borderless flat tonal rows with parent/subtask tree folding
 * - Collapsed `Completed` & `Cancelled` sections
 * - Docked detail with collapsed `Details ▸`, timeline, and inline reply box
 */
export function NextTasksTab(props: {
  tasks: BoardTaskView[];
  dockedTaskId: string;
  panelWidth?: number;
  onSelectTask: (taskId: string) => void;
  onCreateTask: () => void;
  onOpenArtifact?: (artifact: ArtifactPreviewTarget, version?: number) => void;
  onCloseDrawer?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();
  const sortOpen = signal(false);
  const openFolded = signal<BoardTaskStatus[]>([]);
  const listLoad = useLoadState({ targets: () => ["tasks"] });
  const statusFilter = signal<NarrowStatusFilter>("all");
  const viewModeOverride = signal<"list" | "whiteboard" | null>(null);

  const panelWidth = () => props.panelWidth ?? defaultPanelWidth;
  const isWide = () => panelWidth() >= wideWhiteboardWidth;
  let lastWide = isWide();
  effect(() => {
    const nextWide = isWide();
    if (nextWide !== lastWide) {
      lastWide = nextWide;
      viewModeOverride.set(null);
    }
  });
  const effectiveViewMode = (): "list" | "whiteboard" =>
    viewModeOverride() ?? (isWide() ? "whiteboard" : "list");

  const sortLabel = (sort: TaskPanelSort) =>
    sort === "needs" ? uiText("tasksSortNeedsYou") : uiText("tasksSortUpdated");

  const visibleTasks = () => props.tasks.filter((t) => !t.archivedAt);
  const filteredTasks = () => {
    const mode = statusFilter();
    const list = visibleTasks();
    if (mode === "all") return list;
    if (mode === "needs") {
      return list.filter(
        (t) => t.status === "in_review" || t.status === "blocked",
      );
    }
    if (mode === "active") {
      return list.filter((t) => t.status === "in_progress");
    }
    return list.filter(
      (t) =>
        t.status === "todo" ||
        t.status === "backlog" ||
        unfinishedDeps(t).length > 0,
    );
  };
  const allTasks = () => (host.tasks().length ? host.tasks() : props.tasks);
  const tree = () => taskRoots(filteredTasks(), allTasks());
  const roots = () => sortTaskRoots(tree().roots, allTasks());
  const openUpdatedRows = () =>
    treeRows(
      roots().filter((t) => !isTaskClosed(t)),
      tree().revealed,
      allTasks(),
    );

  return (
    <View
      testID="next-tab-tasks"
      style={
        props.dockedTaskId
          ? { ...grow, width: "100%", minHeight: 0 }
          : { width: "100%", minWidth: 0, gap: space[8] }
      }
    >
      <If
        when={props.dockedTaskId}
        else={
          <>
            <View
              testID="next-tasks-toolbar"
              style={{
                ...row,
                gap: space[4],
              }}
            >
              <NextPopover
                open={sortOpen()}
                onOpenChange={sortOpen.set}
                popupStyle={{
                  minWidth: sortMenuMinWidth,
                  padding: space[4],
                  borderRadius: radius.lg,
                  gap: space[2],
                }}
                trigger={
                  <View
                    testID="next-tasks-sort-btn"
                    role="button"
                    accessibilityLabel={uiText("tasksSortBy")}
                    accessibilityState={{ expanded: sortOpen() }}
                    hoverStyle={{ backgroundColor: el().cardHover }}
                    activeStyle={{
                      backgroundColor: el().cardHover,
                      opacity: opacity.hover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      flex: 1,
                      justifyContent: "space-between",
                      gap: space[4],
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      ...el().cardStyle,
                      cursor: "pointer",
                      minWidth: 0,
                    }}
                  >
                    <View
                      style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}
                    >
                      <KubaiIcon name="sliders" sm tone="blue" />
                      <NextText
                        variant="caption"
                        tone="ink"
                        weight={weight.medium}
                        lines={1}
                      >
                        {sortLabel(taskPanelSort())}
                      </NextText>
                    </View>
                    <KubaiIcon name="down" sm tone="faint" />
                  </View>
                }
              >
                <View testID="next-tasks-sort-menu" style={{ gap: space[2] }}>
                  <Each of={["needs", "updated"] as const}>
                    {(opt) => {
                      const active = () => taskPanelSort() === opt();
                      return (
                        <View
                          testID={`next-tasks-sort-${opt()}`}
                          role="button"
                          accessibilityLabel={sortLabel(opt())}
                          accessibilityState={{ selected: active() }}
                          onPress={() => {
                            setTaskPanelSort(opt());
                            sortOpen.set(false);
                          }}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                            height: control.md,
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: active()
                              ? c().selected
                              : "transparent",
                            cursor: "pointer",
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone={active() ? "ink" : "mutedInk"}
                            weight={weight.medium}
                          >
                            {sortLabel(opt())}
                          </NextText>
                          <View
                            style={{
                              opacity: active() ? 1 : 0,
                              flexShrink: 0,
                            }}
                          >
                            <KubaiIcon name="check" sm />
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </NextPopover>

              <If when={isWide() && visibleTasks().length > 0}>
                <SegControl
                  testID="next-tasks-view-toggle"
                  accessibilityLabel={uiText("taskWhiteboardViewMode")}
                  value={effectiveViewMode()}
                  options={[
                    {
                      value: "list" as const,
                      label: uiText("taskViewList"),
                    },
                    {
                      value: "whiteboard" as const,
                      label: uiText("taskViewWhiteboard"),
                    },
                  ]}
                  onChange={(v) => viewModeOverride.set(v)}
                />
              </If>

              <View
                testID="next-tasks-new-btn"
                role="button"
                accessibilityLabel={text("nextNewTask")}
                onPress={props.onCreateTask}
                hoverStyle={{ opacity: opacity.hover }}
                activeStyle={{ opacity: opacity.muted }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <KubaiIcon name="plus" sm tone="buttonInk" />
                <NextText
                  variant="caption"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {text("nextNew")}
                </NextText>
              </View>
            </View>

            <If
              when={visibleTasks().length > 0}
              else={
                <NextEmptyState
                  testID="next-tasks-tab-empty"
                  size="card"
                  load={listLoad}
                  loading={
                    <NextListSkeleton
                      label={uiText("loadingTasks")}
                      compact
                      rows={4}
                    />
                  }
                  empty={{
                    title: text("nextNoTasks"),
                    actions: [
                      {
                        label: text("nextNewTask"),
                        icon: "plus",
                        onPress: props.onCreateTask,
                      },
                    ],
                  }}
                />
              }
            >
              <If
                when={effectiveViewMode() === "whiteboard"}
                else={
                  <>
                    {/* Compact status filter pills in narrow list mode */}
                    <View
                      testID="next-tasks-status-filters"
                      style={{ ...row, flexWrap: "wrap", gap: space[4] }}
                    >
                      <Each
                        of={
                          [
                            {
                              id: "all" as const,
                              label: uiText("taskWhiteboardAllTasks"),
                            },
                            {
                              id: "needs" as const,
                              label: uiText("taskWhiteboardFilterNeeds"),
                            },
                            {
                              id: "active" as const,
                              label: uiText("taskWhiteboardFilterActive"),
                            },
                            {
                              id: "waiting" as const,
                              label: uiText("taskWhiteboardFilterWaiting"),
                            },
                          ] as const
                        }
                        key={(f) => f.id}
                      >
                        {(flt) => {
                          const active = () => statusFilter() === flt().id;
                          return (
                            <View
                              testID={`next-tasks-filter-${flt().id}`}
                              role="button"
                              accessibilityState={{ selected: active() }}
                              onPress={() => statusFilter.set(flt().id)}
                              hoverStyle={{
                                backgroundColor: active()
                                  ? el().cardActive
                                  : c().selectedSoft,
                              }}
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                height: control.sm,
                                paddingHorizontal: space[8],
                                borderRadius: radius.md,
                                justifyContent: "center",
                                ...(active()
                                  ? el().cardStyle
                                  : el().cardGhostStyle),
                                cursor: "pointer",
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone={active() ? "ink" : "muted"}
                                weight={
                                  active() ? weight.strong : weight.medium
                                }
                              >
                                {flt().label}
                              </NextText>
                            </View>
                          );
                        }}
                      </Each>
                    </View>

                    <If when={taskPanelSort() === "updated"}>
                      <View
                        testID="next-tasks-updated-card"
                        style={{
                          backgroundColor: el().card,
                          boxShadow: [...el().shadow.btn],
                          borderRadius: radius.lg,
                          gap: space[1],
                          overflow: "hidden",
                        }}
                      >
                        <Each
                          of={openUpdatedRows()}
                          key={(entry) => entry.task.id}
                        >
                          {(entry) => (
                            <TaskTreeRow
                              entry={entry()}
                              allTasks={allTasks()}
                              timeFirst
                              onSelectTask={props.onSelectTask}
                            />
                          )}
                        </Each>
                      </View>
                    </If>

                    <Each
                      of={taskPanelSort() === "needs" ? taskPanelSections : []}
                    >
                      {(section) => {
                        const sectionItems = () =>
                          roots().filter((t) =>
                            (
                              section()[1] as readonly BoardTaskStatus[]
                            ).includes(t.status),
                          );
                        const rows = () =>
                          treeRows(sectionItems(), tree().revealed, allTasks());
                        return (
                          <If when={sectionItems().length > 0}>
                            <View style={{ gap: space[2] }}>
                              <View
                                testID={`next-tasks-section-${section()[0]}`}
                                style={{
                                  ...row,
                                  justifyContent: "space-between",
                                  paddingTop: space[4],
                                  paddingBottom: space[2],
                                }}
                              >
                                <NextText
                                  variant="caption"
                                  tone="muted"
                                  weight={weight.medium}
                                >
                                  {uiText(section()[0])}
                                </NextText>
                                <NextText variant="caption" tone="faint" mono>
                                  {String(sectionItems().length)}
                                </NextText>
                              </View>
                              <View
                                testID={`next-tasks-section-${section()[0]}-card`}
                                style={{
                                  backgroundColor: el().card,
                                  boxShadow: [...el().shadow.btn],
                                  borderRadius: radius.lg,
                                  gap: space[1],
                                  overflow: "hidden",
                                }}
                              >
                                <Each
                                  of={rows()}
                                  key={(entry) => entry.task.id}
                                >
                                  {(entry) => (
                                    <TaskTreeRow
                                      entry={entry()}
                                      allTasks={allTasks()}
                                      onSelectTask={props.onSelectTask}
                                    />
                                  )}
                                </Each>
                              </View>
                            </View>
                          </If>
                        );
                      }}
                    </Each>

                    <Each of={taskPanelFolded}>
                      {(group) => {
                        const items = () =>
                          roots().filter((t) => t.status === group()[0]);
                        const expanded = () =>
                          openFolded().includes(group()[0]);
                        const rows = () =>
                          expanded()
                            ? treeRows(items(), tree().revealed, allTasks())
                            : [];
                        return (
                          <If when={items().length > 0}>
                            <View style={{ gap: space[2] }}>
                              <View
                                testID={`next-tasks-${group()[0]}-toggle`}
                                role="button"
                                accessibilityState={{ expanded: expanded() }}
                                onPress={() =>
                                  openFolded.set(
                                    expanded()
                                      ? openFolded().filter(
                                          (s) => s !== group()[0],
                                        )
                                      : [...openFolded(), group()[0]],
                                  )
                                }
                                hoverStyle={{ backgroundColor: el().cardHover }}
                                activeStyle={{
                                  backgroundColor: el().cardHover,
                                  opacity: opacity.hover,
                                }}
                                focusVisibleStyle={focusRing(c(), "inset")}
                                style={{
                                  ...row,
                                  gap: space[4],
                                  paddingVertical: space[4],
                                  paddingHorizontal: space[8],
                                  borderRadius: radius.lg,
                                  cursor: "pointer",
                                }}
                              >
                                <KubaiIcon
                                  name={expanded() ? "down" : "right"}
                                  sm
                                />
                                <TaskGlyph status={group()[0]} />
                                <NextText
                                  variant="caption"
                                  tone="muted"
                                  tabular
                                  weight={weight.medium}
                                >
                                  {uiText(group()[1], {
                                    count: items().length,
                                  })}
                                </NextText>
                              </View>

                              <If when={expanded()}>
                                <View
                                  testID={`next-tasks-${group()[0]}-card`}
                                  style={{
                                    backgroundColor: el().card,
                                    boxShadow: [...el().shadow.btn],
                                    borderRadius: radius.lg,
                                    gap: space[1],
                                    overflow: "hidden",
                                  }}
                                >
                                  <Each
                                    of={rows()}
                                    key={(entry) => entry.task.id}
                                  >
                                    {(entry) => (
                                      <TaskTreeRow
                                        entry={entry()}
                                        allTasks={allTasks()}
                                        timeFirst={
                                          taskPanelSort() === "updated"
                                        }
                                        muted
                                        onSelectTask={props.onSelectTask}
                                      />
                                    )}
                                  </Each>
                                </View>
                              </If>
                            </View>
                          </If>
                        );
                      }}
                    </Each>
                  </>
                }
              >
                <MultiTaskWhiteboardOverview
                  tasks={visibleTasks()}
                  onSelectTask={props.onSelectTask}
                />
              </If>
            </If>
          </>
        }
      >
        {(id) => (
          <DockedTaskDetail
            taskId={id()}
            panelWidth={panelWidth()}
            onBack={() => props.onSelectTask("")}
            onSelectTask={props.onSelectTask}
            onOpenArtifact={props.onOpenArtifact}
            onCloseDrawer={props.onCloseDrawer}
          />
        )}
      </If>

      <NextTaskRunConfirm />
    </View>
  );
}
