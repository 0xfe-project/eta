import type {
  BoardTaskStatus,
  BoardTaskView,
  TaskDependencyView,
  TaskRunView,
} from "@eta/client-contracts";
import type { TaskPanelSort } from "../../../shared/panel-sort";
import type { TreeRow } from "../../../shared/panel-tree";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { useMutation } from "tanstack-query-nsh";
import { tasksApi } from "../../../api/domains/tasks";
import { useTransport } from "../../../api/transport";
import { useSubscription } from "../../../api/use-subscription";
import { uiText, useText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import {
  taskExecutorId,
  taskRunBadge,
  taskStatusLabel,
} from "../../../shared/chat-helpers";
import { resolveAgentAvatarSeed } from "../../../shared/etavatar";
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
import {
  activeExternalWait,
  ALL_TASK_STATUSES,
  externalWaitPhase,
  isWatchActive,
  taskBlockReason,
  watchFutureTime,
} from "../../../shared/task-facts";
import { activeTaskRun, nextTaskRunAt } from "../../../shared/task-runs";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  isDarkCanvas,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  ArtifactPreviewModal,
  KubaiIcon,
  Modal,
  NextDetailSkeleton,
  NextEmptyState,
  NextListSkeleton,
  NextMarkdown,
  NextPopover,
  NextScroll,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";
import { NextTaskCommentBox } from "../tasks/task-comment-box";
import { NextTaskDetailModal } from "../tasks/task-detail-modal";
import { NextTaskQuestions } from "../tasks/task-questions";
import {
  NextTaskBackgroundList,
  NextTaskLiveRunStrip,
} from "../tasks/task-run-process";
import { NextTaskTimeline } from "../tasks/task-thread";
import { NextProcessModal } from "./process-modal";

const rowAvatarSize = 16;
const statusDotSize = 6;
const subtaskTrackWidth = 32;
// design-value: concept v73 .rs-row-2 line 2 indents 20px to align under title after 14px TaskGlyph + 6px gap
const rowIndent = 20;
const sortMenuMinWidth = 160;
const chevronButtonSize = 18;
// design-value: Legacy PanelTask TaskTopBar height 40px and 600-char goal preview
const dockedTopBarHeight = 40;
const goalPreview = 600;
const editDescMinHeight = 112;
const editInputFontSize = 13;

function DockedEdgeSection(props: {
  label: string;
  edges: readonly TaskDependencyView[];
  onSelectTask: (taskId: string) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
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
                hoverStyle={el().cardStyle}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  gap: space[4],
                  paddingVertical: space[4],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  ...el().cardGhostStyle,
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
  onBack: () => void;
  onSelectTask: (taskId: string) => void;
}) {
  const host = useHost();
  const transport = useTransport();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const fullGoal = signal(false);
  const statusPickerOpen = signal(false);
  const actionsOpen = signal(false);
  const editingOpen = signal(false);
  const editTitle = signal("");
  const editDesc = signal("");
  const confirmDelete = signal(false);
  const detailModalOpen = signal(false);
  const previewArtifact = signal<
    { id: string; title: string; version?: number } | undefined
  >(undefined);
  const inspectingRun = signal<TaskRunView | undefined>(undefined);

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
  const deleteMutation = useMutation(() =>
    tasksApi.mutations.remove(transport),
  );
  const cancelWatchMutation = useMutation(() =>
    tasksApi.mutations.cancelWatch(transport),
  );

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  function updateStatus(nextStatus: BoardTaskStatus) {
    statusPickerOpen.set(false);
    updateMutation.mutate({ taskId: props.taskId, status: nextStatus });
  }

  function saveEdit() {
    const title = editTitle().trim();
    const description = editDesc().trim();
    if (!title) return;
    editingOpen.set(false);
    updateMutation.mutate({ taskId: props.taskId, title, description });
  }

  function rerunTask() {
    actionsOpen.set(false);
    rerunMutation.mutate({ taskId: props.taskId });
  }

  function interruptTask(runId?: string) {
    actionsOpen.set(false);
    if (!runId) return;
    interruptMutation.mutate({ taskId: props.taskId, runId });
  }

  async function toggleArchive(archived: boolean) {
    actionsOpen.set(false);
    if (archived) {
      unarchiveMutation.mutate({ taskId: props.taskId });
      return;
    }
    try {
      await archiveMutation.mutateAsync({
        taskId: props.taskId,
        stopRuns: false,
      });
      props.onBack();
    } catch {
      // Global errorPolicy routes wire/server failures through MutationCache.
    }
  }

  async function deleteTask() {
    try {
      await deleteMutation.mutateAsync({ taskId: props.taskId });
      confirmDelete.set(false);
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
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[2],
                paddingVertical: space[2],
                paddingLeft: 0,
                paddingRight: space[4],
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
        const activeWatch = () => {
          const w = item().watchDetail ?? activeExternalWait(item());
          return w && isWatchActive(w) ? w : undefined;
        };
        const activeRuns = () => item().runs.filter(activeTaskRun);
        const description = () => item().description ?? "";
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
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[2],
                    paddingVertical: space[2],
                    paddingLeft: 0,
                    paddingRight: space[4],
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
                <NextPopover
                  open={statusPickerOpen()}
                  onOpenChange={statusPickerOpen.set}
                  popupStyle={{ padding: space[4] }}
                  trigger={
                    <View
                      testID="next-docked-status-btn"
                      role="button"
                      accessibilityLabel={taskStatusLabel(item().status)}
                      accessibilityState={{ expanded: statusPickerOpen() }}
                      hoverStyle={{ backgroundColor: el().cardHover }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        height: control.sm,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        ...el().cardStyle,
                        cursor: "pointer",
                      }}
                    >
                      <TaskGlyph status={item().status} />
                      <NextText variant="caption" weight={weight.medium}>
                        {taskStatusLabel(item().status)}
                      </NextText>
                      <KubaiIcon name="down" sm tone="faint" />
                    </View>
                  }
                >
                  <View
                    testID="next-docked-status-picker"
                    style={{ gap: space[2] }}
                  >
                    <Each of={ALL_TASK_STATUSES}>
                      {(st) => (
                        <View
                          testID={`next-docked-status-${st()}`}
                          role="button"
                          onPress={() => void updateStatus(st())}
                          hoverStyle={{
                            backgroundColor: nextElevation(c()).cardHover,
                          }}
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            backgroundColor:
                              item().status === st()
                                ? nextElevation(c()).cardActive
                                : "transparent",
                            cursor: "pointer",
                          }}
                        >
                          <View style={{ ...row, gap: space[8] }}>
                            <TaskGlyph status={st()} />
                            <NextText variant="caption" weight={weight.medium}>
                              {taskStatusLabel(st())}
                            </NextText>
                          </View>
                          <View
                            style={{
                              opacity: item().status === st() ? 1 : 0,
                              flexShrink: 0,
                            }}
                          >
                            <KubaiIcon name="check" sm />
                          </View>
                        </View>
                      )}
                    </Each>
                  </View>
                </NextPopover>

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
                        editTitle.set(item().title);
                        editDesc.set(item().description ?? "");
                        editingOpen.set(true);
                      }}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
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
                      when={activeRuns().length > 0}
                      else={
                        <View
                          testID="next-docked-action-rerun"
                          role="button"
                          onPress={() => void rerunTask()}
                          hoverStyle={{
                            backgroundColor: nextElevation(c()).cardHover,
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
                      }
                    >
                      <View
                        testID="next-docked-action-interrupt"
                        role="button"
                        onPress={() => void interruptTask(activeRuns()[0]?.id)}
                        hoverStyle={{ backgroundColor: c().redFill }}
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
                      onPress={() =>
                        void toggleArchive(Boolean(item().archivedAt))
                      }
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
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
                  />
                  <NextText variant="caption" tone="ink" weight={weight.medium}>
                    {assigneeName()}
                  </NextText>
                  <NextText variant="caption" tone="faint">
                    ·
                  </NextText>
                  <NextText variant="caption" tone="muted">
                    {`${creatorName()} · ${relativeTime(item().createdAt)}`}
                  </NextText>
                </View>
              </View>

              {/* The ONE focal elevated surface in Region B: Goal card */}
              <If when={description()}>
                <View
                  testID="next-docked-goal"
                  style={{
                    ...el().cardStyle,
                    borderRadius: radius.lg,
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    gap: space[4],
                  }}
                >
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
                      style={{ cursor: "pointer", alignSelf: "flex-start" }}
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
              </If>

              {/* Parent & Subtasks: calm on recessed, lift into cardStyle on hover */}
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
                      hoverStyle={el().cardStyle}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        gap: space[4],
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        ...el().cardGhostStyle,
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
                          hoverStyle={el().cardStyle}
                          focusVisibleStyle={focusRing(c(), "inset")}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            ...el().cardGhostStyle,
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
                  createdBy={item().createdBy}
                  fallbackSeed={resolveAgentAvatarSeed(host, execId())}
                  compact
                  onSelectTask={props.onSelectTask}
                  onPreviewArtifact={(art) => previewArtifact.set(art)}
                  onInspectRun={(run) => inspectingRun.set(run)}
                />
              </If>

              {/* Running Background Processes */}
              <NextTaskBackgroundList task={item()} />

              {/* Inline Task Questions */}
              <If when={item().runs.length}>
                <NextTaskQuestions runs={item().runs} />
              </If>
            </NextScroll>

            {/* Region C: Pinned Bottom Dock (12px rail, 1 focal composer card) */}
            <View
              testID="next-docked-composer-zone"
              style={{
                flexShrink: 0,
                borderTopWidth: border.hair,
                borderTopColor: c().border,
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
                      <View
                        testID="next-docked-external-wait"
                        style={{
                          gap: space[2],
                          paddingVertical: space[8],
                          paddingHorizontal: space[12],
                          borderRadius: radius.lg,
                          backgroundColor: c().warningFill,
                        }}
                      >
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                          }}
                        >
                          <View
                            style={{
                              ...row,
                              gap: space[4],
                              flex: 1,
                              minWidth: 0,
                            }}
                          >
                            <View
                              style={{
                                width: statusDotSize,
                                height: statusDotSize,
                                borderRadius: radius.pill,
                                backgroundColor: c().warning,
                                flexShrink: 0,
                              }}
                            />
                            <NextText
                              variant="caption"
                              tone="warningInk"
                              weight={weight.strong}
                              lines={1}
                              style={{ flex: 1, minWidth: 0 }}
                            >
                              {`${text("nextExternalWait")} · ${externalWaitPhase(w())}`}
                            </NextText>
                          </View>
                          <View
                            testID="next-docked-cancel-watch-btn"
                            role="button"
                            accessibilityLabel={text("nextCancelWait")}
                            onPress={() => void cancelWatch()}
                            hoverStyle={{ opacity: opacity.hover }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              paddingVertical: space[2],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
                              flexShrink: 0,
                              cursor: "pointer",
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone="red"
                              weight={weight.medium}
                            >
                              {text("nextCancelWait")}
                            </NextText>
                          </View>
                        </View>
                        <If when={w().summary}>
                          <NextText
                            variant="caption"
                            tone="warningInk"
                            lines={2}
                          >
                            {w().summary}
                          </NextText>
                        </If>
                        <NextText variant="caption" tone="muted" mono lines={1}>
                          {`${text("nextNextCheck")}: ${watchFutureTime(w().nextCheckAt)} · ${text("nextExpires")}: ${watchFutureTime(w().expiresAt, true)}`}
                        </NextText>
                      </View>
                    )}
                  </If>
                  <If when={item().status === "blocked"}>
                    <View
                      testID="next-docked-blocked"
                      style={{
                        ...row,
                        gap: space[8],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.lg,
                        backgroundColor: c().redFill,
                      }}
                    >
                      <View
                        style={{
                          width: statusDotSize,
                          height: statusDotSize,
                          borderRadius: radius.pill,
                          backgroundColor: c().red,
                          flexShrink: 0,
                        }}
                      />
                      <NextText
                        variant="caption"
                        tone="red"
                        weight={weight.medium}
                        lines={2}
                        style={{ flex: 1, minWidth: 0 }}
                      >
                        {blockError()
                          ? `${text("nextBlocked")} · ${blockError()}`
                          : text("nextBlocked")}
                      </NextText>
                    </View>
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

            {/* Edit Task Modal */}
            <If when={editingOpen()}>
              <Modal
                title={text("nextEdit")}
                onClose={() => editingOpen.set(false)}
                footer={
                  <View
                    style={{
                      ...row,
                      justifyContent: "flex-end",
                      gap: space[8],
                    }}
                  >
                    <View
                      role="button"
                      onPress={() => editingOpen.set(false)}
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[12],
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption" tone="mutedInk">
                        {text("nextCancel")}
                      </NextText>
                    </View>
                    <View
                      testID="next-docked-edit-save"
                      role="button"
                      onPress={() => void saveEdit()}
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
                }
              >
                <View style={{ gap: space[12] }}>
                  <Input
                    testID="next-docked-edit-title"
                    value={editTitle()}
                    onChange={({ value }) => editTitle.set(value)}
                    style={{
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      backgroundColor: nextElevation(c()).input,
                      fontFamily: fontFamily(fonts().interface, nextSansFont),
                      fontSize: editInputFontSize,
                      color: c().ink,
                    }}
                  />
                  <Input
                    testID="next-docked-edit-desc"
                    value={editDesc()}
                    onChange={({ value }) => editDesc.set(value)}
                    multiline
                    style={{
                      minHeight: editDescMinHeight,
                      padding: space[8],
                      borderRadius: radius.md,
                      backgroundColor: nextElevation(c()).input,
                      fontFamily: fontFamily(fonts().interface, nextSansFont),
                      fontSize: editInputFontSize,
                      color: c().ink,
                    }}
                  />
                </View>
              </Modal>
            </If>

            {/* Delete Confirmation Modal */}
            <If when={confirmDelete()}>
              <Modal
                title={text("nextDeleteTask")}
                onClose={() => confirmDelete.set(false)}
                footer={
                  <View
                    style={{
                      ...row,
                      justifyContent: "flex-end",
                      gap: space[8],
                    }}
                  >
                    <View
                      role="button"
                      onPress={() => confirmDelete.set(false)}
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[12],
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption" tone="mutedInk">
                        {text("nextCancel")}
                      </NextText>
                    </View>
                    <View
                      testID="next-docked-confirm-delete"
                      role="button"
                      onPress={() => void deleteTask()}
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().red,
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="buttonInk"
                        weight={weight.strong}
                      >
                        {text("nextConfirmDeleteAction")}
                      </NextText>
                    </View>
                  </View>
                }
              >
                <NextText variant="small" tone="mutedInk">
                  {text("nextDeleteConfirm")}
                </NextText>
              </Modal>
            </If>

            {/* Details Modal */}
            <If when={detailModalOpen()}>
              <NextTaskDetailModal
                taskId={props.taskId}
                onClose={() => detailModalOpen.set(false)}
                onOpenInChat={() => detailModalOpen.set(false)}
                onSelectTask={(id) => {
                  detailModalOpen.set(false);
                  props.onSelectTask(id);
                }}
                onDeleted={() => {
                  detailModalOpen.set(false);
                  props.onBack();
                }}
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
  const isChild = () => props.entry.depth > 0;

  return (
    <View
      testID={`next-task-row-${t().id}`}
      role="button"
      accessibilityLabel={`#${t().number} ${t().title}`}
      onPress={() => props.onSelectTask(t().id)}
      hoverStyle={el().cardStyle}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        paddingVertical: isChild() ? space[4] : space[8],
        paddingLeft: space[8] + props.entry.depth * space[16],
        paddingRight: space[8],
        borderRadius: radius.lg,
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
          style={{ flex: 1 }}
        >
          {t().title}
        </NextText>
      </View>

      <View
        style={{
          ...row,
          gap: space[4],
          paddingLeft:
            rowIndent + (props.entry.parent ? chevronButtonSize + space[4] : 0),
        }}
      >
        <NextText variant="caption" tone="faint" mono>
          {`#${t().number}`}
        </NextText>
        <If when={execId()}>
          {(aid) => (
            <WinkfoldAvatar id={aid()} size={rowAvatarSize} shape="circle" />
          )}
        </If>
        <If when={props.timeFirst}>
          <NextText variant="caption" tone="mutedInk">
            {relativeTime(changedAt())}
          </NextText>
          <NextText variant="caption" tone="faint">
            ·
          </NextText>
        </If>
        <If
          when={badge()}
          else={
            <NextText variant="caption" tone="muted" lines={1}>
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
        <If when={needingCount() > 0}>
          <NextText variant="caption" tone="warningInk">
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
            style={{ marginLeft: subText() ? 0 : "auto" }}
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
  onSelectTask: (taskId: string) => void;
  onCreateTask: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();
  const sortOpen = signal(false);
  const openFolded = signal<BoardTaskStatus[]>([]);
  const listLoad = useLoadState({ targets: () => ["tasks"] });

  const sortLabel = (sort: TaskPanelSort) =>
    sort === "needs" ? uiText("tasksSortNeedsYou") : uiText("tasksSortUpdated");

  const visibleTasks = () => props.tasks.filter((t) => !t.archivedAt);
  const allTasks = () => (host.tasks().length ? host.tasks() : props.tasks);
  const tree = () => taskRoots(visibleTasks(), allTasks());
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
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      flex: 1,
                      justifyContent: "space-between",
                      gap: space[4],
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.lg,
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

              <View
                testID="next-tasks-new-btn"
                role="button"
                accessibilityLabel={text("nextNewTask")}
                onPress={props.onCreateTask}
                hoverStyle={{ opacity: opacity.hover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.lg,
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
              <If when={taskPanelSort() === "updated"}>
                <View style={{ gap: space[1] }}>
                  <Each of={openUpdatedRows()} key={(entry) => entry.task.id}>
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

              <Each of={taskPanelSort() === "needs" ? taskPanelSections : []}>
                {(section) => {
                  const sectionItems = () =>
                    roots().filter((t) =>
                      (section()[1] as readonly BoardTaskStatus[]).includes(
                        t.status,
                      ),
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
                        <Each of={rows()} key={(entry) => entry.task.id}>
                          {(entry) => (
                            <TaskTreeRow
                              entry={entry()}
                              allTasks={allTasks()}
                              onSelectTask={props.onSelectTask}
                            />
                          )}
                        </Each>
                      </View>
                    </If>
                  );
                }}
              </Each>

              <Each of={taskPanelFolded}>
                {(group) => {
                  const items = () =>
                    roots().filter((t) => t.status === group()[0]);
                  const expanded = () => openFolded().includes(group()[0]);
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
                                ? openFolded().filter((s) => s !== group()[0])
                                : [...openFolded(), group()[0]],
                            )
                          }
                          hoverStyle={{ backgroundColor: el().cardHover }}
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
                          <KubaiIcon name={expanded() ? "down" : "right"} sm />
                          <TaskGlyph status={group()[0]} />
                          <NextText
                            variant="caption"
                            tone="muted"
                            weight={weight.medium}
                          >
                            {uiText(group()[1], { count: items().length })}
                          </NextText>
                        </View>

                        <If when={expanded()}>
                          <View style={{ gap: space[1] }}>
                            <Each of={rows()} key={(entry) => entry.task.id}>
                              {(entry) => (
                                <TaskTreeRow
                                  entry={entry()}
                                  allTasks={allTasks()}
                                  timeFirst={taskPanelSort() === "updated"}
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
            </If>
          </>
        }
      >
        {(id) => (
          <DockedTaskDetail
            taskId={id()}
            onBack={() => props.onSelectTask("")}
            onSelectTask={props.onSelectTask}
          />
        )}
      </If>
    </View>
  );
}
