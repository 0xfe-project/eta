import type {
  BoardTaskDetail,
  BoardTaskStatus,
  TaskActivityView,
  TaskRunView,
} from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type { ArtifactPreviewTarget } from "../../../shared/artifact-preview";
import { openUrl, signal, View } from "nsh";
import { Input } from "nsh/base";
import { tasksApi } from "../../../api/domains/tasks";
import { useSubmit } from "../../../api/use-submit";
import { TaskChangesButton } from "../../../app/task-changes";
import { uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { taskFaceState } from "../../../shared/avatar-state";
import { isBrowserPickerModifier } from "../../../shared/browsers";
import { taskExecutorId, taskStatusLabel } from "../../../shared/chat-helpers";
import {
  extractTaskPulls,
  extractTaskSummaryComment,
  formatPrShortRef,
} from "../../../shared/inbox-items";
import { openArtifactInBrowser } from "../../../shared/preview-url";
import { buildTaskSharePayload } from "../../../shared/share-format";
import { showShare, useShareAvailable } from "../../../shared/system-share";
import { useArchiveAhead } from "../../../shared/task-archive";
import {
  activeExternalWait,
  failedRunAgentId,
  followsSubtasks,
  formatTaskUsage,
  taskBlockReason,
  taskCompactTime,
  taskRunTag,
} from "../../../shared/task-facts";
import {
  confirmNextTaskMove,
  confirmNextTaskRerun,
} from "../../../shared/task-run-confirm";
import {
  isActiveRunStatus,
  runState,
  tasksRunningUnder,
} from "../../../shared/task-runs";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  nextShadowFor,
  row,
} from "../../../shared/theme";
import {
  avatar,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  ArtifactPreviewModal,
  KubaiIcon,
  Modal,
  NextMarkdown,
  NextPopover,
  NextScroll,
  NextStatusBanner,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";
import { NextExternalWaitCard } from "./external-wait-card";
import {
  NextTaskArchiveModal,
  NextTaskCancelModal,
  NextTaskDeleteModal,
} from "./task-action-modals";
import { NextTaskReturnModal } from "./task-return-modal";
import { NextTaskSourceButton } from "./task-source-button";
import { NextTaskStatusPicker } from "./task-status-picker";
import { NextTaskUsageSection } from "./task-usage-section";
import { NextTaskPlanSubgraph } from "./tasks-plan";

const modalWidth = 560;
const liveDotSize = 6;
const descriptionMinHeight = 88;
const pickerListMaxHeight = 144;
const depPickerWidth = 280;
// design-value: concept v73 form input font size 13px
const inputFontSize = 13;

function isRunActive(run: TaskRunView): boolean {
  return (
    run.status === "running" ||
    run.status === "starting" ||
    run.status === "queued"
  );
}

/**
 * 560px progressive-disclosure Task Detail Modal matching concept v73:
 * - Inline title & description editing
 * - 2-column Swiss properties grid (all 7 statuses, executor, run state, usage, subtasks, updated)
 * - Subtasks list + Add subtask action
 * - Parent / Dependencies (`ancestors`, `dependsOn` with add/remove, `dependents`) with navigation
 * - Clickable Artifacts list (opens `ArtifactPreviewModal`)
 * - External Wait (`watchDetail` / `activeWatch`) with Cancel wait
 * - Active runs (`tasks.interrupt` Stop)
 * - Blocked reason
 * - Footer: `打开`, `重跑`, `归档`/`恢复`, `删除` (with confirmation), `标为已完成`, `关闭`
 */
export function NextTaskDetailModal(props: {
  taskId: string;
  onClose: () => void;
  onOpenInChat: (conversationId: string | null, taskId: string) => void;
  onOpenSource?: () => void;
  onSelectTask?: (id: string) => void;
  onCreateSubtask?: (parentId: string) => void;
  onDeleted?: () => void;
  onOpenArtifact?: (artifact: ArtifactPreviewTarget, version?: number) => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const canShare = useShareAvailable();
  const open = { errorPolicy: "banner", lock: "open" } as const;
  const update = useSubmit(tasksApi.mutations.update, open);
  const describe = useSubmit(tasksApi.mutations.updateAfterAnswer, open);
  const archive = useSubmit(tasksApi.mutations.archive, open);
  const unarchive = useSubmit(tasksApi.mutations.unarchive, open);
  const changeWaits = useSubmit(tasksApi.mutations.changeWaits, open);
  const wait = useSubmit(tasksApi.mutations.addDependency, open);
  const unwait = useSubmit(tasksApi.mutations.removeDependency, open);
  const stopWatching = useSubmit(tasksApi.mutations.cancelWatch, open);
  const rerun = useSubmit(tasksApi.mutations.rerun, open);
  const interrupt = useSubmit(tasksApi.mutations.interrupt, open);
  const archiveAhead = useArchiveAhead();
  let shareBtnRef: ViewRef | undefined;

  const editingTitle = signal(false);
  const titleDraft = signal("");
  const editingDesc = signal(false);
  const descDraft = signal("");
  const depPickerOpen = signal(false);
  const replacingBlock = signal(false);
  const confirmDelete = signal(false);
  const confirmArchive = signal(false);
  const confirmCancel = signal(false);
  const returning = signal(false);
  const previewArtifact = signal<
    { id: string; title: string; version?: number } | undefined
  >(undefined);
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

  const target = () => `tasks.${props.taskId}`;
  follow(target);

  const detail = () => host.section<BoardTaskDetail>(target(), "task");
  const activity = () => host.list<TaskActivityView>(target(), "activity");
  const summary = () => host.tasks().find((t) => t.id === props.taskId);
  const task = () => detail() ?? summary();

  const shadowSet = () => nextShadowFor(c());

  /**
   * Moves the status ahead of the host: every place that shows the task shows it at once, and the
   * old status comes back if the host refuses it. `true` once the move was asked for.
   */
  async function updateStatus(nextStatus: BoardTaskStatus): Promise<boolean> {
    const currentTask = detail() ?? summary();
    if (!currentTask || currentTask.status === nextStatus) return false;
    const execId = taskExecutorId(currentTask);
    const executorName = execId
      ? (host.agent(execId)?.name ?? uiText("taskDeletedAgent"))
      : uiText("theExecutor");
    const res = await confirmNextTaskMove({
      host,
      task: currentTask,
      targetStatus: nextStatus,
      targetStatusLabel: taskStatusLabel(nextStatus),
      executorName,
    });
    if (!res.confirmed) return false;
    await update.run({
      taskId: props.taskId,
      status: nextStatus,
      ...res.choices,
    });
    return true;
  }

  /** Archiving stops these runs, and that cannot be taken back: the dialog says so first. */
  const activeArchiveTargets = () =>
    tasksRunningUnder(host.tasks(), props.taskId);

  /** What the archive dialog's confirm does: stop runs through the host, or go ahead undoably. */
  function archiveConfirmed(stopRuns: boolean) {
    confirmArchive.set(false);
    if (stopRuns) {
      void archive.run({ taskId: props.taskId, stopRuns });
      props.onClose();
      return;
    }
    archiveAhead(props.taskId);
    props.onClose();
  }

  async function toggleArchive(isArchived: boolean) {
    if (isArchived) {
      await unarchive.run({ taskId: props.taskId });
      return;
    }
    confirmArchive.set(true);
  }

  async function saveTitle() {
    const next = titleDraft().trim();
    editingTitle.set(false);
    if (!next || next === task()?.title) return;
    await update.run({ taskId: props.taskId, title: next });
  }

  async function saveDescription() {
    const next = descDraft().trim();
    editingDesc.set(false);
    if (next === (detail()?.description ?? "").trim()) return;
    await describe.run({ taskId: props.taskId, description: next });
  }

  function directCancelledWaits() {
    return (task()?.waitingOn ?? []).filter(
      (edge) => edge.state === "cancelled" && edge.via === null,
    );
  }

  async function clearCancelledWaits() {
    const edges = directCancelledWaits();
    if (!edges.length) return;
    await changeWaits.run({
      taskId: props.taskId,
      remove: edges.map((edge) => edge.taskId),
    });
  }

  function openReplaceWait() {
    replacingBlock.set(true);
    depPickerOpen.set(true);
  }

  async function addDependency(dependsOnId: string) {
    const replace = replacingBlock();
    replacingBlock.set(false);
    depPickerOpen.set(false);
    const edges = replace ? directCancelledWaits() : [];
    await changeWaits.run({
      taskId: props.taskId,
      add: dependsOnId,
      remove: edges.map((edge) => edge.taskId),
    });
  }

  async function removeDependency(dependsOnId: string) {
    await unwait.run({ taskId: props.taskId, dependsOn: dependsOnId });
  }

  async function cancelWatch() {
    await stopWatching.run({ taskId: props.taskId });
  }

  /** The host starts a run over only where the task runs itself and nothing of it is going. */
  const canRerun = () => {
    const current = task();
    return (
      !!current &&
      !followsSubtasks(current) &&
      !(current.runStatus && isActiveRunStatus(current.runStatus))
    );
  };

  async function rerunTask() {
    const currentTask = detail() ?? summary();
    if (!currentTask) return;
    const execId = taskExecutorId(currentTask);
    const executorName = execId
      ? (host.agent(execId)?.name ?? uiText("taskDeletedAgent"))
      : uiText("theExecutor");
    const confirmed = await confirmNextTaskRerun({
      task: currentTask,
      executorName,
    });
    if (!confirmed) return;
    await rerun.run({ taskId: props.taskId });
    props.onClose();
  }

  async function stopRun(runId: string) {
    await interrupt.run({ taskId: props.taskId, runId });
  }

  function navigateToTask(id: string) {
    if (props.onSelectTask) {
      props.onSelectTask(id);
    }
  }

  return (
    <If when={task()}>
      {(item) => {
        const execId = () => taskExecutorId(item());
        const assigneeName = () =>
          execId()
            ? (host.agent(execId())?.name ?? uiText("taskDeletedAgent"))
            : text("nextUnassigned");
        /** The agent whose run failed, when one did: a failure reads as its runner's. */
        const failedByName = () => {
          const id = failedRunAgentId(item(), detail());
          return id === null
            ? undefined
            : (host.agent(id)?.name ?? uiText("taskDeletedAgent"));
        };
        const runTag = () => taskRunTag(item(), Date.now(), failedByName());
        const usageText = () => formatTaskUsage(item()) || "—";
        const subtasksText = () =>
          item().subtasks?.total
            ? `${item().subtasks!.done}/${item().subtasks!.total} ${text("nextCompletedSuffix")}`
            : text("nextNone");
        const ancestors = () => detail()?.ancestors ?? [];
        const children = () => detail()?.children ?? [];
        const parentCrumb = () => {
          const list = ancestors();
          if (list.length > 0) {
            return list.map((a) => `#${a.number} ${a.title}`).join(" / ");
          }
          return "";
        };
        const activeRuns = () => (detail()?.runs ?? []).filter(isRunActive);
        const dependsOn = () => detail()?.dependsOn ?? item().dependsOn ?? [];
        const dependents = () => detail()?.dependents ?? [];
        const artifacts = () => detail()?.artifacts ?? [];
        const taskSummary = () => extractTaskSummaryComment(activity(), item());
        const pullGroups = () => {
          const summaryId = taskSummary()?.id;
          const otherComments = activity()
            .filter((ev) => ev.kind === "comment" && ev.id !== summaryId)
            .map((ev) => ev.body);
          return extractTaskPulls({
            detail: detail(),
            summary: taskSummary()?.body,
            description: detail()?.description,
            comments: otherComments,
          });
        };
        const deliverables = () => pullGroups().deliverables;
        const primaryRepo = () => deliverables()[0]?.repo;
        const watch = () => detail()?.watchDetail ?? activeExternalWait(item());
        const blockError = () => taskBlockReason(item(), detail());
        const stuckEdges = () =>
          (item().waitingOn ?? []).filter(
            (edge) => edge.state === "cancelled" && edge.via === null,
          );
        const canUnstick = () => stuckEdges().length > 0 && !item().archivedAt;
        const eligibleDeps = () => {
          const existing = new Set(dependsOn().map((d) => d.taskId));
          return host
            .tasks()
            .filter(
              (t) =>
                t.id !== props.taskId &&
                !t.archivedAt &&
                t.status !== "cancelled" &&
                !existing.has(t.id),
            );
        };

        return (
          <>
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
              headerActions={
                <View style={{ ...row, gap: space[4] }}>
                  <If when={canShare()}>
                    <View
                      ref={(node) => {
                        shareBtnRef = node;
                      }}
                      testID="next-modal-share-task-btn"
                      role="button"
                      accessibilityLabel={uiText("shareTask")}
                      onPress={() =>
                        void showShare({
                          ...buildTaskSharePayload({
                            number: item().number,
                            title: item().title,
                            statusLabel: taskStatusLabel(item().status),
                            summary: taskSummary()?.body,
                            description: detail()?.description,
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
                        ...row,
                        gap: space[4],
                        height: control.sm,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name="share" sm />
                      <NextText variant="caption" tone="mutedInk">
                        {uiText("share")}
                      </NextText>
                    </View>
                  </If>
                  <View
                    testID="next-modal-edit-title-btn"
                    role="button"
                    accessibilityLabel={text("nextEdit")}
                    onPress={() => {
                      titleDraft.set(item().title);
                      editingTitle.set(!editingTitle());
                    }}
                    hoverStyle={{ backgroundColor: c().selected }}
                    activeStyle={{
                      backgroundColor: c().selected,
                      opacity: opacity.hover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.sm,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="pencil" sm />
                    <NextText variant="caption" tone="mutedInk">
                      {text("nextEdit")}
                    </NextText>
                  </View>
                </View>
              }
              footer={
                <>
                  <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
                    <NextTaskSourceButton
                      taskId={item().id}
                      beforeOpen={() => {
                        props.onClose();
                        props.onOpenSource?.();
                      }}
                    />
                    <View
                      testID="next-modal-open-chat"
                      role="button"
                      onPress={() => {
                        props.onOpenInChat(item().conversationId, item().id);
                        props.onClose();
                      }}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      activeStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                        opacity: opacity.hover,
                      }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        ...nextElevation(c()).cardStyle,
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name="external" sm />
                      <NextText variant="small" weight={weight.medium}>
                        {text("nextOpen")}
                      </NextText>
                    </View>

                    <If when={canRerun()}>
                      <View
                        testID="next-modal-rerun"
                        role="button"
                        onPress={() => void rerunTask()}
                        hoverStyle={{ backgroundColor: c().selected }}
                        activeStyle={{
                          backgroundColor: c().selected,
                          opacity: opacity.hover,
                        }}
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
                    </If>

                    <View
                      testID="next-modal-archive"
                      role="button"
                      onPress={() =>
                        void toggleArchive(Boolean(item().archivedAt))
                      }
                      hoverStyle={{ backgroundColor: c().selected }}
                      activeStyle={{
                        backgroundColor: c().selected,
                        opacity: opacity.hover,
                      }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="small" tone="mutedInk">
                        {item().archivedAt
                          ? text("nextRestore")
                          : text("nextArchive")}
                      </NextText>
                    </View>

                    <View
                      testID="next-modal-delete"
                      role="button"
                      onPress={() => confirmDelete.set(!confirmDelete())}
                      hoverStyle={{ backgroundColor: c().redFill }}
                      activeStyle={{
                        backgroundColor: c().redFill,
                        opacity: opacity.hover,
                      }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="small" tone="red">
                        {text("nextDeleteTask")}
                      </NextText>
                    </View>
                  </View>

                  <View style={{ ...row, gap: space[8] }}>
                    <If
                      when={
                        item().status === "in_review" &&
                        !followsSubtasks(item())
                      }
                    >
                      <View
                        testID="next-modal-return-btn"
                        role="button"
                        accessibilityLabel={uiText("sendBack")}
                        onPress={() => returning.set(true)}
                        hoverStyle={{
                          backgroundColor: nextElevation(c()).cardHover,
                        }}
                        activeStyle={{
                          backgroundColor: nextElevation(c()).cardHover,
                          opacity: opacity.hover,
                        }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          height: control.md,
                          paddingHorizontal: space[12],
                          borderRadius: radius.md,
                          ...nextElevation(c()).cardStyle,
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="small" weight={weight.medium}>
                          {uiText("sendBack")}
                        </NextText>
                      </View>

                      <View
                        testID="next-modal-mark-done"
                        role="button"
                        onPress={() => {
                          void updateStatus("done").then((moved) => {
                            if (moved) props.onClose();
                          });
                        }}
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
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      activeStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                        opacity: opacity.hover,
                      }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        ...nextElevation(c()).cardStyle,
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
                {/* Inline Title Editor */}
                <If when={editingTitle()}>
                  <View style={{ ...row, gap: space[8] }}>
                    <Input
                      testID="next-modal-title-input"
                      autoFocus
                      accessibilityLabel={uiText("taskTitle")}
                      value={titleDraft()}
                      onChange={({ value }) => titleDraft.set(value)}
                      onSubmit={() => void saveTitle()}
                      style={{
                        flex: 1,
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        backgroundColor: nextElevation(c()).input,
                        fontFamily: fontFamily(fonts().interface, nextSansFont),
                        fontSize: inputFontSize,
                        color: c().ink,
                        placeholderColor: c().faint,
                        caretColor: c().ink,
                      }}
                    />
                    <View
                      testID="next-modal-title-save"
                      role="button"
                      onPress={() => void saveTitle()}
                      hoverStyle={{ opacity: opacity.hover }}
                      activeStyle={{ opacity: opacity.muted }}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().button,
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="buttonInk"
                        weight={weight.strong}
                      >
                        {text("nextSave")}
                      </NextText>
                    </View>
                  </View>
                </If>

                {/* 2-Column Swiss Properties Grid */}
                <View
                  style={{
                    ...nextElevation(c()).surfaceStyle,
                    borderRadius: radius.lg,
                    padding: space[12],
                    gap: space[12],
                  }}
                >
                  {/* Row 1: Status & Executor */}
                  <View style={{ ...row, gap: space[20] }}>
                    <View
                      style={{
                        flex: 1,
                        gap: space[4],
                        alignItems: "flex-start",
                      }}
                    >
                      <NextText variant="caption" tone="muted">
                        {text("nextStatus")}
                      </NextText>
                      <NextTaskStatusPicker
                        status={item().status}
                        subtasks={item().subtasks}
                        onSelectStatus={updateStatus}
                        buttonTestID="next-modal-status-btn"
                        optionTestIdPrefix="next-modal-status-"
                        variant="card"
                        waitingCount={dependents().length}
                      />
                    </View>

                    <View style={{ flex: 1, gap: space[4] }}>
                      <NextText variant="caption" tone="muted">
                        {text("nextExecutor")}
                      </NextText>
                      <View style={{ ...row, gap: space[8] }}>
                        <If when={execId()}>
                          {(aid) => (
                            <WinkfoldAvatar
                              id={aid()}
                              size={avatar.sm}
                              shape="circle"
                              state={taskFaceState(item())}
                            />
                          )}
                        </If>
                        <NextText variant="small" weight={weight.strong}>
                          {assigneeName()}
                        </NextText>
                      </View>
                    </View>
                  </View>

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

                {/* Task Goal / Description (Markdown + inline edit) */}
                <View style={{ gap: space[8] }}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextTaskGoal")}
                    </NextText>
                    {/* Edited only once it is here: an edit starts from the text there is. */}
                    <If when={detail()}>
                      <View
                        testID="next-modal-edit-desc-btn"
                        role="button"
                        onPress={() => {
                          descDraft.set(detail()?.description ?? "");
                          editingDesc.set(!editingDesc());
                        }}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        activeStyle={{
                          backgroundColor: c().selected,
                          opacity: opacity.hover,
                        }}
                        style={{
                          paddingVertical: space[2],
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="caption" tone="mutedInk">
                          {text("nextEdit")}
                        </NextText>
                      </View>
                    </If>
                  </View>

                  <If
                    when={editingDesc()}
                    else={
                      <If
                        when={detail()?.description?.trim()}
                        else={
                          <NextText variant="small" tone="muted">
                            {detail()
                              ? text("nextNoDescription")
                              : uiText("loadingEllipsis")}
                          </NextText>
                        }
                      >
                        {(desc) => (
                          <NextMarkdown
                            text={{ text: desc() }}
                            variant="small"
                            selectable
                          />
                        )}
                      </If>
                    }
                  >
                    <View style={{ gap: space[8] }}>
                      <Input
                        testID="next-modal-desc-input"
                        autoFocus
                        accessibilityLabel={uiText("description")}
                        value={descDraft()}
                        onChange={({ value }) => descDraft.set(value)}
                        multiline
                        style={{
                          minHeight: descriptionMinHeight,
                          padding: space[12],
                          borderRadius: radius.md,
                          backgroundColor: nextElevation(c()).input,
                          fontFamily: fontFamily(
                            fonts().interface,
                            nextSansFont,
                          ),
                          fontSize: inputFontSize,
                          color: c().ink,
                          placeholderColor: c().faint,
                          caretColor: c().ink,
                        }}
                      />
                      <View
                        style={{
                          ...row,
                          justifyContent: "flex-end",
                          gap: space[8],
                        }}
                      >
                        <View
                          role="button"
                          onPress={() => editingDesc.set(false)}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          style={{
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="caption" tone="mutedInk">
                            {text("nextCancel")}
                          </NextText>
                        </View>
                        <View
                          testID="next-modal-desc-save"
                          role="button"
                          onPress={() => void saveDescription()}
                          hoverStyle={{ opacity: opacity.hover }}
                          activeStyle={{ opacity: opacity.muted }}
                          style={{
                            paddingVertical: space[4],
                            paddingHorizontal: space[12],
                            borderRadius: radius.md,
                            backgroundColor: c().button,
                            cursor: "pointer",
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone="buttonInk"
                            weight={weight.strong}
                          >
                            {text("nextSave")}
                          </NextText>
                        </View>
                      </View>
                    </View>
                  </If>
                </View>

                {/* Subtasks (with navigation & Add Subtask) */}
                <View style={{ gap: space[8] }}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextSubtasks")}
                    </NextText>
                    <If when={props.onCreateSubtask}>
                      {(createSub) => (
                        <View
                          testID="next-modal-add-subtask-btn"
                          role="button"
                          onPress={() => {
                            props.onClose();
                            createSub()(item().id);
                          }}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingVertical: space[2],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            cursor: "pointer",
                          }}
                        >
                          <KubaiIcon name="plus" sm />
                          <NextText variant="caption" tone="mutedInk">
                            {text("nextAddSubtask")}
                          </NextText>
                        </View>
                      )}
                    </If>
                  </View>

                  <If
                    when={children().length > 0}
                    else={
                      <NextText variant="caption" tone="muted">
                        {detail()
                          ? text("nextSubtasksEmpty")
                          : uiText("loadingEllipsis")}
                      </NextText>
                    }
                  >
                    <View
                      style={{
                        ...nextElevation(c()).surfaceStyle,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[4],
                      }}
                    >
                      <Each of={children()} key={(ch) => ch.taskId}>
                        {(ch) => (
                          <View
                            role="button"
                            onPress={() => navigateToTask(ch().taskId)}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              gap: space[8],
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
                              cursor: "pointer",
                            }}
                          >
                            <TaskGlyph status={ch().status} />
                            <NextText variant="caption" tone="muted" mono>
                              {`#${ch().number}`}
                            </NextText>
                            <NextText
                              variant="caption"
                              lines={1}
                              style={{ flex: 1 }}
                            >
                              {ch().title}
                            </NextText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>

                {/* Parent & Dependencies */}
                <View style={{ gap: space[8] }}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextDependencies")}
                    </NextText>
                    <NextPopover
                      open={depPickerOpen()}
                      onOpenChange={(open) => {
                        depPickerOpen.set(open);
                        if (!open) replacingBlock.set(false);
                      }}
                      align="end"
                      popupStyle={{ padding: space[4], width: depPickerWidth }}
                      trigger={
                        <View
                          testID="next-modal-add-dep-btn"
                          role="button"
                          accessibilityLabel={text("nextAddDependency")}
                          accessibilityState={{ expanded: depPickerOpen() }}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingVertical: space[2],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            cursor: "pointer",
                          }}
                        >
                          <KubaiIcon name="plus" sm />
                          <NextText variant="caption" tone="mutedInk">
                            {text("nextAddDependency")}
                          </NextText>
                        </View>
                      }
                    >
                      <NextScroll
                        testID="next-modal-dep-picker"
                        scrollbar={false}
                        style={{ maxHeight: pickerListMaxHeight }}
                        contentStyle={{ gap: space[2] }}
                      >
                        <Each of={eligibleDeps()} key={(t) => t.id}>
                          {(t) => (
                            <View
                              role="button"
                              onPress={() => void addDependency(t().id)}
                              hoverStyle={{ backgroundColor: c().selectedSoft }}
                              style={{
                                ...row,
                                gap: space[8],
                                paddingVertical: space[4],
                                paddingHorizontal: space[8],
                                borderRadius: radius.sm,
                                cursor: "pointer",
                              }}
                            >
                              <TaskGlyph status={t().status} />
                              <NextText variant="caption" tone="muted" mono>
                                {`#${t().number}`}
                              </NextText>
                              <NextText
                                variant="caption"
                                lines={1}
                                style={{ flex: 1 }}
                              >
                                {t().title}
                              </NextText>
                            </View>
                          )}
                        </Each>
                      </NextScroll>
                    </NextPopover>
                  </View>

                  <If
                    when={
                      ancestors().length > 0 ||
                      dependsOn().length > 0 ||
                      dependents().length > 0
                    }
                    else={
                      <NextText variant="caption" tone="muted">
                        {text("nextNoDependencies")}
                      </NextText>
                    }
                  >
                    <View
                      style={{
                        ...nextElevation(c()).surfaceStyle,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[4],
                      }}
                    >
                      <Each of={ancestors()} key={(a) => a.taskId}>
                        {(anc) => (
                          <View
                            role="button"
                            onPress={() => navigateToTask(anc().taskId)}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
                              cursor: "pointer",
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
                              <TaskGlyph status={anc().status} />
                              <NextText variant="caption" tone="muted" mono>
                                {`#${anc().number}`}
                              </NextText>
                              <NextText
                                variant="caption"
                                lines={1}
                                style={{ flex: 1 }}
                              >
                                {anc().title}
                              </NextText>
                            </View>
                            <NextText variant="caption" tone="faint" mono>
                              {text("nextParentTask")}
                            </NextText>
                          </View>
                        )}
                      </Each>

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
                              role="button"
                              onPress={() => navigateToTask(dep().taskId)}
                              style={{
                                ...row,
                                gap: space[8],
                                flex: 1,
                                minWidth: 0,
                                cursor: "pointer",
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
                            <View
                              style={{ ...row, gap: space[8], flexShrink: 0 }}
                            >
                              {/* 「必须完成才解除」: only `done` resolves the edge, else `in_review` does too */}
                              <View
                                testID={`next-modal-dep-require-done-${dep().taskId}`}
                                role="button"
                                accessibilityLabel={uiText("mustBeDone")}
                                accessibilityState={{
                                  checked: dep().requireDone,
                                }}
                                onPress={() =>
                                  void wait.run({
                                    taskId: props.taskId,
                                    dependsOn: dep().taskId,
                                    requireDone: !dep().requireDone,
                                  })
                                }
                                hoverStyle={{
                                  backgroundColor: c().selectedSoft,
                                }}
                                activeStyle={{
                                  backgroundColor: c().selected,
                                  opacity: opacity.hover,
                                }}
                                focusVisibleStyle={focusRing(c())}
                                style={{
                                  ...row,
                                  gap: space[4],
                                  paddingVertical: space[2],
                                  paddingHorizontal: space[8],
                                  borderRadius: radius.sm,
                                  backgroundColor: dep().requireDone
                                    ? c().selected
                                    : "transparent",
                                  cursor: "pointer",
                                }}
                              >
                                <View
                                  style={{
                                    width: space[8],
                                    height: space[8],
                                    borderWidth: 1,
                                    borderColor: dep().requireDone
                                      ? c().ink
                                      : c().faint,
                                    backgroundColor: dep().requireDone
                                      ? c().ink
                                      : "transparent",
                                  }}
                                />
                                <NextText
                                  variant="caption"
                                  tone={dep().requireDone ? "ink" : "muted"}
                                  weight={
                                    dep().requireDone
                                      ? weight.medium
                                      : weight.regular
                                  }
                                >
                                  {uiText("mustBeDone")}
                                </NextText>
                              </View>
                              <NextText variant="caption" tone="faint" mono>
                                {text("nextWaitingOnLabel")}
                              </NextText>
                              <View
                                role="button"
                                onPress={() =>
                                  void removeDependency(dep().taskId)
                                }
                                hoverStyle={{ backgroundColor: c().redFill }}
                                activeStyle={{
                                  backgroundColor: c().redFill,
                                  opacity: opacity.hover,
                                }}
                                style={{
                                  padding: space[2],
                                  borderRadius: radius.sm,
                                  cursor: "pointer",
                                }}
                              >
                                <KubaiIcon name="close" sm />
                              </View>
                            </View>
                          </View>
                        )}
                      </Each>

                      <Each of={dependents()} key={(d) => d.taskId}>
                        {(dep) => (
                          <View
                            role="button"
                            onPress={() => navigateToTask(dep().taskId)}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
                              cursor: "pointer",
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
                  </If>
                </View>

                <TaskChangesButton task={detail()} next />

                {/* Deliverable Pull Requests */}
                <If when={deliverables().length > 0}>
                  <View
                    testID="next-modal-deliverables"
                    style={{ gap: space[8] }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextInboxDeliverables")}
                    </NextText>
                    <View
                      style={{
                        ...nextElevation(c()).surfaceStyle,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[4],
                      }}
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
                                testID={`next-modal-pr-${pr().number}`}
                                role="button"
                                accessibilityLabel={
                                  pr().title
                                    ? `${shortRef()} ${pr().title}`
                                    : shortRef()
                                }
                                onPress={() =>
                                  void host.action(() => openUrl(pr().url))
                                }
                                style={{
                                  ...row,
                                  gap: space[8],
                                  flex: 1,
                                  minWidth: 0,
                                  cursor: "pointer",
                                }}
                              >
                                <KubaiIcon
                                  name="gitBranch"
                                  sm
                                  tone="mutedInk"
                                />
                                <NextText
                                  variant="caption"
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
                                  testID={`next-modal-pr-share-${pr().number}`}
                                  role="button"
                                  accessibilityLabel={uiText(
                                    "sharePullRequest",
                                    { ref: shortRef() },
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
                  </View>
                </If>

                {/* Artifacts */}
                <If when={artifacts().length > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextArtifacts")}
                    </NextText>
                    <View
                      style={{
                        ...nextElevation(c()).surfaceStyle,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[4],
                      }}
                    >
                      <Each of={artifacts()} key={(a) => a.artifactId}>
                        {(art) => (
                          <View
                            role="button"
                            onPress={(event) => {
                              if (isBrowserPickerModifier(event?.modifiers)) {
                                void host.action(() =>
                                  openArtifactInBrowser(
                                    host,
                                    art().artifactId,
                                    art().version,
                                    { modifiers: event.modifiers },
                                  ),
                                );
                                return;
                              }
                              openArtifact({
                                id: art().artifactId,
                                title: art().title,
                                version: art().version,
                              });
                            }}
                            onContextMenu={(event) =>
                              void host.action(() =>
                                openArtifactInBrowser(
                                  host,
                                  art().artifactId,
                                  art().version,
                                  { modifiers: event.modifiers },
                                ),
                              )
                            }
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
                              cursor: "pointer",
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
                              <KubaiIcon name="artifact" sm tone="muted" />
                              <NextText
                                variant="caption"
                                lines={1}
                                style={{ flex: 1 }}
                              >
                                {art().title}
                              </NextText>
                            </View>
                            <NextText variant="caption" tone="faint" mono>
                              {`v${art().version}`}
                            </NextText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                {/* External Wait */}
                <If when={watch()}>
                  {(w) => (
                    <NextExternalWaitCard
                      testID="next-modal-external-wait"
                      cancelTestID="next-modal-cancel-watch-btn"
                      watch={w()}
                      onCancel={() => void cancelWatch()}
                    />
                  )}
                </If>

                {/* Active Runs / Background Processes */}
                <If when={activeRuns().length > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                      tabular
                    >
                      {`${text("nextActiveRuns")} · ${activeRuns().length}`}
                    </NextText>
                    <View
                      style={{
                        ...nextElevation(c()).surfaceStyle,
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
                                {run().workspace || runState(run())}
                              </NextText>
                            </View>
                            <View
                              role="button"
                              onPress={() => void stopRun(run().id)}
                              hoverStyle={{ backgroundColor: c().redFill }}
                              activeStyle={{
                                backgroundColor: c().redFill,
                                opacity: opacity.hover,
                              }}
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
                <If
                  when={
                    item().status === "blocked" &&
                    (blockError() || canUnstick())
                  }
                >
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextBlockReason")}
                    </NextText>
                    <NextStatusBanner
                      testID="next-modal-blocked"
                      tone="danger"
                      indicator="dot"
                      compact
                      lead={
                        failedByName()
                          ? uiText("taskBlockedBy", { name: failedByName()! })
                          : text("nextBlocked")
                      }
                      message={blockError()}
                    />
                    <If when={canUnstick()}>
                      <View style={{ gap: space[4] }}>
                        <View
                          testID="next-modal-start-despite-block"
                          role="button"
                          accessibilityLabel={uiText("dontWaitStartNow")}
                          onPress={() => void clearCancelledWaits()}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          style={{
                            ...row,
                            alignSelf: "flex-start",
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="caption" weight={weight.medium}>
                            {uiText("dontWaitStartNow")}
                          </NextText>
                        </View>
                        <View
                          testID="next-modal-replace-wait"
                          role="button"
                          accessibilityLabel={uiText("waitForAnotherTask")}
                          onPress={openReplaceWait}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          style={{
                            ...row,
                            alignSelf: "flex-start",
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="caption" weight={weight.medium}>
                            {uiText("waitForAnotherTask")}
                          </NextText>
                        </View>
                        <View
                          testID="next-modal-cancel-blocked"
                          role="button"
                          accessibilityLabel={uiText("cancelThisTask")}
                          onPress={() => confirmCancel.set(true)}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          style={{
                            ...row,
                            alignSelf: "flex-start",
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="caption" weight={weight.medium}>
                            {uiText("cancelThisTask")}
                          </NextText>
                        </View>
                      </View>
                    </If>
                  </View>
                </If>

                {/* Subtask Plan DAG (when task has subtasks) */}
                <NextTaskPlanSubgraph
                  parent={item()}
                  allTasks={host.tasks()}
                  selectedTaskId={props.taskId}
                  onSelectTask={navigateToTask}
                  onCreateSubtask={props.onCreateSubtask}
                />

                {/* Token & Run Usage Breakdown */}
                <NextTaskUsageSection
                  taskId={props.taskId}
                  childCount={children().length}
                  taskRuns={detail()?.runs}
                  defaultOpen
                />
              </View>
            </Modal>

            <NextTaskDeleteModal
              task={item()}
              open={confirmDelete()}
              onClose={() => confirmDelete.set(false)}
              onDeleted={() => {
                props.onClose();
                props.onDeleted?.();
              }}
              testID="next-modal-delete-confirm"
              confirmTestID="next-modal-delete-confirm-btn"
            />

            <NextTaskArchiveModal
              task={item()}
              open={confirmArchive()}
              activeTargets={activeArchiveTargets()}
              busy={false}
              onClose={() => confirmArchive.set(false)}
              onConfirm={archiveConfirmed}
              testID="next-modal-archive-confirm"
              confirmTestID="next-modal-archive-confirm-btn"
            />

            <NextTaskCancelModal
              task={item()}
              open={confirmCancel()}
              busy={false}
              onClose={() => confirmCancel.set(false)}
              onConfirm={() => {
                confirmCancel.set(false);
                void updateStatus("cancelled").then((moved) => {
                  if (moved) props.onClose();
                });
              }}
              testID="next-modal-cancel-confirm"
              confirmTestID="next-modal-cancel-confirm-btn"
            />

            <NextTaskReturnModal
              task={item()}
              open={returning()}
              onClose={() => returning.set(false)}
            />

            <If when={previewArtifact()}>
              {(art) => (
                <ArtifactPreviewModal
                  artifact={art()}
                  version={art().version}
                  onClose={() => previewArtifact.set(undefined)}
                />
              )}
            </If>
          </>
        );
      }}
    </If>
  );
}
