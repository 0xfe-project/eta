import type { BoardTaskStatus, BoardTaskView } from "@eta/client-contracts";
import type { WorkerSummaryView } from "../../../shared/supervised-workers";
import type { TaskFilterTab } from "../../../shared/task-facts";
import { effect, signal, View, windowSize } from "nsh";
import { useQuery } from "tanstack-query-nsh";
import { tasksApi } from "../../../api/domains/tasks";
import { useTransport } from "../../../api/transport";
import { useSubmit } from "../../../api/use-submit";
import { uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { taskExecutorId, taskStatusLabel } from "../../../shared/chat-helpers";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import {
  createLeavingSnapshot,
  createPushTransition,
} from "../../../shared/push-transition";
import {
  canStopWorker,
  filterAuditWorkers,
  formatWorkerElapsed,
  workerPhaseLabel,
  workerPhaseTone,
} from "../../../shared/supervised-workers";
import { createTaskDisplayPrefs } from "../../../shared/task-display-prefs";
import {
  buildBoardColumns,
  filterBoardTasks,
  groupBoardTasks,
} from "../../../shared/task-facts";
import { confirmNextTaskMove } from "../../../shared/task-run-confirm";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import { border, control, radius, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  NextCardSkeleton,
  NextEmptyState,
  NextText,
} from "../../ui";
import { PushStack } from "../../ui/push-stack";
import { CreateTaskModal } from "./create-task-modal";
import { NextTaskDetailModal } from "./task-detail-modal";
import { NextTaskDetailPane } from "./task-detail-pane";
import { NextTaskRunConfirm } from "./task-run-confirm";
import { NextTasksBoard } from "./tasks-board";
import { NextTasksHeader } from "./tasks-header";
import { NextTasksList } from "./tasks-list";
import { NextTasksPlanBoard } from "./tasks-plan";

/**
 * Linear-style Desktop Tasks page matching concept v73:
 * - Single-tier 44px header (status tabs hidden in Board view, avatar filter, search, Display Options popover)
 * - List view (borderless tonal rows, collapsible group headers) OR Kanban Board view (`surface` lanes + `canvas` cards)
 * - Right Task Detail pane (chat-like thread, 1-line metadata, `打开` jump to chat docked task, `详情` 560px modal)
 */
export function NextTasksPage(props: {
  initialTaskId?: string;
  /** A new task the search palette starts from its query: opens the create form on it. */
  createTaskDraft?: { title: string };
  /** The open conversation: where a new task starts. */
  conversationId?: string;
  onOpenTaskInChat: (conversationId: string | null, taskId: string) => void;
  /** The user closed the detail. The workspace must forget the remembered id. */
  onDetailClosed?: () => void;
}) {
  const host = useHost();
  const transport = useTransport();
  const c = colors();
  const text = useText();
  const tasksLoad = useLoadState({ targets: () => ["tasks"] });

  const display = createTaskDisplayPrefs({
    view: "list",
    groupBy: "status",
    showDone: false,
    showArchived: false,
    showWorkers: false,
    showProps: { run: true, usage: true, time: true },
  });
  const view = display.view;
  const filter = signal<TaskFilterTab>("all");
  const agentFilter = signal("");
  const query = signal("");
  const groupBy = display.groupBy;
  const showDone = display.showDone;
  const showArchived = display.showArchived;
  const showWorkers = display.showWorkers;
  const showProps = display.showProps;
  const displayOpen = signal(false);
  const foldedGroups = signal<string[]>([]);
  const selectedTaskId = signal(props.initialTaskId ?? "");
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const phoneDetailOpen = signal(Boolean(props.initialTaskId));
  const detailModalOpen = signal(false);
  const createModalOpts = signal<{
    status: BoardTaskStatus;
    title?: string;
    parentId?: string;
    conversationId?: string;
    dependsOn?: string[];
  } | null>(null);

  let lastInitial = props.initialTaskId ?? "";
  effect(() => {
    const incoming = props.initialTaskId ?? "";
    if (incoming === lastInitial) return;
    lastInitial = incoming;
    selectedTaskId.set(incoming);
    phoneDetailOpen.set(Boolean(incoming));
  });

  // The search palette's "new task …" row: open the create form with the query as its title.
  let lastDraft: { title: string } | undefined;
  effect(() => {
    const draft = props.createTaskDraft;
    if (draft && draft !== lastDraft) {
      createModalOpts.set({ status: "todo", title: draft.title });
    }
    lastDraft = draft;
  });

  const allTasks = () =>
    showArchived()
      ? [...host.tasks(), ...host.list<BoardTaskView>("tasks", "archived")]
      : host.tasks();

  const visible = () =>
    filterBoardTasks(allTasks(), {
      filter: filter(),
      showDone: showDone(),
      showArchived: showArchived(),
      agentId: agentFilter(),
      query: query(),
    });

  const groups = () =>
    groupBoardTasks(
      visible(),
      allTasks(),
      groupBy(),
      text("nextStandaloneTasks"),
    );

  const planTasks = () =>
    filterBoardTasks(allTasks(), {
      filter: "all",
      showDone: true,
      showArchived: showArchived(),
      agentId: agentFilter(),
      query: query(),
    });

  const columns = () => buildBoardColumns(visible(), showDone());

  // Lazy audit query & subscription for ephemeral workers — never mutates host.tasks() or default counts.
  follow(() => (showWorkers() ? "tasks.workers" : undefined));
  const workersQuery = useQuery(() =>
    tasksApi.queries.workers(
      transport,
      { scope: "all", visibility: "ephemeral" },
      { enabled: showWorkers() },
    ),
  );
  const stopWorker = useSubmit(tasksApi.mutations.stopWorker, {
    errorPolicy: "banner",
    lock: "each",
    key: (vars) => vars.workerId,
  });
  const auditWorkers = (): WorkerSummaryView[] => {
    if (!showWorkers()) return [];
    const live = host.list<WorkerSummaryView>("tasks.workers", "list");
    const fetched = workersQuery.data()?.workers ?? [];
    const merged = live.length > 0 ? live : fetched;
    return filterAuditWorkers(merged, {
      agentId: agentFilter(),
      query: query(),
    });
  };

  const update = useSubmit(tasksApi.mutations.updateAfterAnswer, {
    errorPolicy: "banner",
    lock: "open",
  });

  async function moveTask(task: BoardTaskView, status: BoardTaskStatus) {
    if (task.status === status) return;
    const execId = taskExecutorId(task);
    const executorName = execId
      ? (host.agent(execId)?.name ?? execId)
      : uiText("theExecutor");
    const res = await confirmNextTaskMove({
      host,
      task,
      targetStatus: status,
      targetStatusLabel: taskStatusLabel(status),
      executorName,
    });
    if (!res.confirmed) return;
    await update.run({ taskId: task.id, status, ...res.choices });
  }

  function toggleFold(key: string) {
    const cur = foldedGroups();
    foldedGroups.set(
      cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key],
    );
  }

  const selectTask = (id: string) => {
    displayOpen.set(false);
    selectedTaskId.set(id);
    if (isPhone()) phoneDetailOpen.set(true);
  };

  function closeDetail() {
    if (isPhone()) phoneDetailOpen.set(false);
    else selectedTaskId.set("");
    props.onDetailClosed?.();
  }

  const showPhoneDetail = () =>
    isPhone() && phoneDetailOpen() && Boolean(selectedTaskId());
  const leavingTaskId = createLeavingSnapshot(
    () => selectedTaskId() || undefined,
  );
  const desktopPaneTravel = 28;
  const desktopPaneEnterMs = 180;
  const desktopPaneExitMs = 140;
  const desktopDetailTx = createPushTransition({
    travel: desktopPaneTravel,
    parallaxRatio: 0,
    scrimOpacity: 0,
    fade: true,
    enterDuration: desktopPaneEnterMs,
    exitDuration: desktopPaneExitMs,
  });
  let prevDesktopDetailOpen = !isPhone() && Boolean(selectedTaskId());
  effect(() => {
    const desktopOpen = !isPhone() && Boolean(selectedTaskId());
    if (isPhone()) {
      prevDesktopDetailOpen = false;
      desktopDetailTx.settle();
      return;
    }
    if (desktopOpen === prevDesktopDetailOpen) return;
    prevDesktopDetailOpen = desktopOpen;
    if (desktopOpen) void desktopDetailTx.enter();
    else void desktopDetailTx.leave();
  });

  const renderWorkersAudit = () => (
    <If when={showWorkers()}>
      <View
        testID="next-tasks-workers-audit"
        style={{
          flexShrink: 0,
          borderTopWidth: border.hair,
          borderColor: c().border,
          backgroundColor: nextElevation(c()).recessed,
          paddingHorizontal: space[16],
          paddingVertical: space[12],
          gap: space[8],
        }}
      >
        <View
          style={{ ...row, justifyContent: "space-between", gap: space[8] }}
        >
          <View style={{ ...row, gap: space[8] }}>
            <KubaiIcon name="tasks" sm tone="muted" />
            <NextText variant="small" tone="mutedInk" weight={weight.strong}>
              {uiText("workerAuditSection")}
            </NextText>
            <NextText variant="caption" tone="faint" mono tabular>
              {String(auditWorkers().length)}
            </NextText>
          </View>
        </View>
        <If
          when={auditWorkers().length > 0}
          else={
            <NextText
              testID="next-tasks-workers-audit-empty"
              variant="caption"
              tone="muted"
            >
              {workersQuery.isFetching()
                ? uiText("workerAuditLoading")
                : uiText("workerAuditEmpty")}
            </NextText>
          }
        >
          <View style={{ gap: space[4] }}>
            <Each of={auditWorkers()} key={(w) => w.workerId}>
              {(w) => {
                const selected = () => selectedTaskId() === w().workerId;
                const stopping = () => stopWorker.pending(w().workerId);
                return (
                  <View
                    testID={`next-tasks-worker-row-${w().workerId}`}
                    style={{
                      ...row,
                      height: control.lg,
                      paddingHorizontal: space[8],
                      gap: space[8],
                      borderRadius: radius.md,
                      backgroundColor: selected()
                        ? c().selected
                        : "transparent",
                    }}
                  >
                    <View
                      role="button"
                      focusable
                      onPress={() => selectTask(w().workerId)}
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        flex: 1,
                        minWidth: 0,
                        height: control.lg,
                        gap: space[8],
                        borderRadius: radius.sm,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption" tone="faint" mono tabular>
                        {`#${w().number}`}
                      </NextText>
                      <View
                        style={{
                          paddingVertical: space[1],
                          paddingHorizontal: space[4],
                          borderRadius: radius.sm,
                          backgroundColor: c().selected,
                          flexShrink: 0,
                        }}
                      >
                        <NextText variant="caption" tone="muted">
                          {w().role?.trim() || uiText("workerBadge")}
                        </NextText>
                      </View>
                      <NextText
                        variant="small"
                        tone="ink"
                        lines={1}
                        style={{ flex: 1, minWidth: 0 }}
                      >
                        {w().title}
                      </NextText>
                      <NextText
                        variant="caption"
                        tone="faint"
                        mono
                        tabular
                        style={{ flexShrink: 0 }}
                      >
                        {uiText("workerGeneration", { gen: w().generation })}
                      </NextText>
                      <NextText
                        variant="caption"
                        tone={workerPhaseTone(w().phase)}
                        style={{ flexShrink: 0 }}
                      >
                        {workerPhaseLabel(w().phase)}
                      </NextText>
                      <NextText
                        variant="caption"
                        tone="muted"
                        mono
                        tabular
                        style={{ flexShrink: 0 }}
                      >
                        {formatWorkerElapsed(w(), Date.now())}
                      </NextText>
                    </View>
                    <If when={canStopWorker(w())}>
                      <View
                        testID={`next-tasks-worker-stop-${w().workerId}`}
                        role="button"
                        focusable
                        accessibilityLabel={uiText("workerStopLabel", {
                          title: w().title,
                        })}
                        accessibilityState={{ disabled: stopping() }}
                        onPress={() => {
                          if (!stopping()) {
                            void stopWorker.run({
                              workerId: w().workerId,
                              generation: w().generation,
                            });
                          }
                        }}
                        hoverStyle={{ backgroundColor: c().selected }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          width: control.sm,
                          height: control.sm,
                          borderRadius: radius.md,
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: stopping() ? "default" : "pointer",
                        }}
                      >
                        <KubaiIcon name="stop" sm tone="mutedInk" />
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>
    </If>
  );

  const renderTaskViews = () => (
    <View style={{ ...grow, overflow: "hidden" }}>
      <If when={view() === "list"}>
        <NextTasksList
          groups={groups()}
          allTasks={allTasks()}
          foldedGroups={foldedGroups()}
          onToggleFold={toggleFold}
          selectedTaskId={selectedTaskId()}
          onSelectTask={selectTask}
          showProps={showProps()}
          load={tasksLoad}
          hasAnyTasks={allTasks().length > 0}
          onClearSearch={query().trim() ? () => query.set("") : undefined}
          onClearFilters={
            agentFilter() || filter() !== "all"
              ? () => {
                  agentFilter.set("");
                  filter.set("all");
                }
              : undefined
          }
          onCreateInGroup={(st) =>
            createModalOpts.set({ status: st ?? "todo" })
          }
        />
      </If>

      <If when={view() === "board"}>
        <If
          when={allTasks().length > 0 || tasksLoad.shown() === "empty"}
          else={
            <NextEmptyState
              testID="next-tasks-board-empty"
              size="page"
              load={tasksLoad}
              loading={
                <NextCardSkeleton label={uiText("loadingTasks")} count={3} />
              }
              empty={{ title: text("nextNoTasks") }}
            />
          }
        >
          <NextTasksBoard
            columns={columns()}
            allTasks={allTasks()}
            selectedTaskId={selectedTaskId()}
            onSelectTask={selectTask}
            showProps={showProps()}
            onCreateInLane={(st) => createModalOpts.set({ status: st })}
            onMoveTask={(task, st) => void moveTask(task, st)}
          />
        </If>
      </If>

      <If when={view() === "plan"}>
        <NextTasksPlanBoard
          tasks={planTasks()}
          selectedTaskId={selectedTaskId()}
          onSelectTask={selectTask}
          onCreateSubtask={(parentId) =>
            createModalOpts.set({ status: "todo", parentId })
          }
          onAddStep={(stepOpts) =>
            createModalOpts.set({
              status: "todo",
              parentId: stepOpts.parentId,
              conversationId: stepOpts.conversationId,
              dependsOn: stepOpts.dependsOn,
            })
          }
        />
      </If>

      {renderWorkersAudit()}
    </View>
  );

  const renderTasksHeader = () => (
    <NextTasksHeader
      tasks={allTasks()}
      view={view()}
      onViewChange={display.changeView}
      filter={filter()}
      onFilterChange={filter.set}
      agentFilter={agentFilter()}
      onAgentFilterChange={agentFilter.set}
      query={query()}
      onQueryChange={query.set}
      groupBy={groupBy()}
      onGroupByChange={display.changeGroupBy}
      showDone={showDone()}
      onShowDoneChange={display.changeShowDone}
      showArchived={showArchived()}
      onShowArchivedChange={display.changeShowArchived}
      showWorkers={showWorkers()}
      onShowWorkersChange={display.changeShowWorkers}
      showProps={showProps()}
      onToggleProp={display.toggleShowProp}
      displayOpen={displayOpen()}
      onDisplayOpenChange={displayOpen.set}
      onCreateTask={() => createModalOpts.set({ status: "todo" })}
    />
  );

  const renderPhoneDetail = () => (
    <View
      style={{
        ...grow,
        backgroundColor: nextElevation(c()).recessed,
        overflow: "hidden",
      }}
    >
      <View
        testID="next-tasks-phone-back-bar"
        style={{
          ...row,
          height: control.touch,
          paddingHorizontal: space[8],
          backgroundColor: nextElevation(c()).recessed,
          borderBottomWidth: border.hair,
          borderColor: nextElevation(c()).railBorder,
          flexShrink: 0,
        }}
      >
        <View
          role="button"
          focusable
          accessibilityLabel={text("back")}
          onPress={closeDetail}
          hoverStyle={{ backgroundColor: c().selectedSoft }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            height: control.touch,
            paddingHorizontal: space[8],
            gap: space[4],
            borderRadius: radius.md,
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="back" sm />
          <NextText variant="small" weight={weight.medium}>
            {text("tasks")}
          </NextText>
        </View>
      </View>
      <If when={leavingTaskId()}>
        {(tid) => (
          <NextTaskDetailPane
            taskId={tid()}
            isBoard={view() === "board"}
            phone
            onClose={closeDetail}
            onOpenInChat={props.onOpenTaskInChat}
            onOpenModal={() => detailModalOpen.set(true)}
            onSelectTask={selectTask}
          />
        )}
      </If>
    </View>
  );

  return (
    <View
      testID="next-tasks-page"
      style={{
        ...grow,
        backgroundColor: nextElevation(c()).recessed,
        overflow: "hidden",
      }}
    >
      <If when={isPhone()}>
        <PushStack
          testID="next-tasks-phone-stack"
          open={showPhoneDetail()}
          animated
          onBack={closeDetail}
          backPriority="detail"
          base={() => (
            <View
              style={{
                ...grow,
                backgroundColor: nextElevation(c()).recessed,
                overflow: "hidden",
              }}
            >
              {renderTasksHeader()}
              <View
                style={{
                  ...row,
                  ...grow,
                  alignItems: "stretch",
                  overflow: "hidden",
                }}
              >
                {renderTaskViews()}
              </View>
            </View>
          )}
          pushed={renderPhoneDetail}
        />
      </If>

      <If when={!isPhone()}>
        {renderTasksHeader()}
        {/* Workspace: List or Board + Right Task Detail Pane */}
        <View
          style={{
            ...row,
            ...grow,
            alignItems: "stretch",
            overflow: "hidden",
          }}
        >
          {renderTaskViews()}

          <If
            when={
              selectedTaskId() ||
              (desktopDetailTx.leaving() ? leavingTaskId() : "")
            }
          >
            {(tid) => (
              <View
                style={{
                  ...row,
                  alignItems: "stretch",
                  flexShrink: 0,
                  minHeight: 0,
                  pointerEvents: desktopDetailTx.leaving() ? "none" : "auto",
                  ...desktopDetailTx.topStyle(),
                }}
              >
                <NextTaskDetailPane
                  taskId={tid()}
                  isBoard={view() === "board"}
                  phone={false}
                  onClose={closeDetail}
                  onOpenInChat={props.onOpenTaskInChat}
                  onOpenModal={() => detailModalOpen.set(true)}
                  onSelectTask={selectTask}
                />
              </View>
            )}
          </If>
        </View>
      </If>

      {/* 560px Progressive-Disclosure Task Detail Modal */}
      <If when={detailModalOpen() && selectedTaskId()}>
        <NextTaskDetailModal
          taskId={selectedTaskId()}
          onClose={() => detailModalOpen.set(false)}
          onOpenInChat={props.onOpenTaskInChat}
          onSelectTask={(id) => selectedTaskId.set(id)}
          onCreateSubtask={(parentId) =>
            createModalOpts.set({ status: "todo", parentId })
          }
          onDeleted={() => {
            selectedTaskId.set("");
            phoneDetailOpen.set(false);
            props.onDetailClosed?.();
          }}
        />
      </If>

      {/* Create Task Modal */}
      <If when={createModalOpts()}>
        {(opts) => (
          <CreateTaskModal
            initialStatus={opts().status}
            initialTitle={opts().title}
            initialParentId={opts().parentId}
            initialConversationId={
              opts().conversationId ?? props.conversationId
            }
            initialDependsOn={opts().dependsOn}
            onClose={() => createModalOpts.set(null)}
            onCreated={(id) => {
              createModalOpts.set(null);
              selectedTaskId.set(id);
            }}
          />
        )}
      </If>

      <NextTaskRunConfirm />
    </View>
  );
}
