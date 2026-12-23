import type { BoardTaskStatus, BoardTaskView } from "@eta/client-contracts";
import type {
  TaskDisplayProps,
  TaskFilterTab,
  TaskGroupBy,
  TaskViewMode,
} from "../../../shared/task-facts";
import { effect, signal, View, windowSize } from "nsh";
import { tasksApi } from "../../../api/domains/tasks";
import { useSubmit } from "../../../api/use-submit";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { taskExecutorId, taskStatusLabel } from "../../../shared/chat-helpers";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import {
  createLeavingSnapshot,
  createPushTransition,
} from "../../../shared/push-transition";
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
  const c = colors();
  const text = useText();
  const tasksLoad = useLoadState({ targets: () => ["tasks"] });

  const view = signal<TaskViewMode>("list");
  const filter = signal<TaskFilterTab>("all");
  const agentFilter = signal("");
  const query = signal("");
  const groupBy = signal<TaskGroupBy>("status");
  const showDone = signal(false);
  const showArchived = signal(false);
  const showProps = signal<TaskDisplayProps>({
    run: true,
    usage: true,
    time: true,
  });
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

  function toggleProp(key: keyof TaskDisplayProps) {
    const cur = showProps();
    showProps.set({ ...cur, [key]: !cur[key] });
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

  const renderTaskViews = () => (
    <>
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
    </>
  );

  const renderTasksHeader = () => (
    <NextTasksHeader
      tasks={allTasks()}
      view={view()}
      onViewChange={view.set}
      filter={filter()}
      onFilterChange={filter.set}
      agentFilter={agentFilter()}
      onAgentFilterChange={agentFilter.set}
      query={query()}
      onQueryChange={query.set}
      groupBy={groupBy()}
      onGroupByChange={groupBy.set}
      showDone={showDone()}
      onShowDoneChange={showDone.set}
      showArchived={showArchived()}
      onShowArchivedChange={showArchived.set}
      showProps={showProps()}
      onToggleProp={toggleProp}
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
                onPress={() => {
                  if (displayOpen()) displayOpen.set(false);
                }}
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
          onPress={() => {
            if (displayOpen()) displayOpen.set(false);
          }}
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
