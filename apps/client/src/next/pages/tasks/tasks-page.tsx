import type { BoardTaskStatus, BoardTaskView } from "@eta/client-contracts";
import type {
  TaskDisplayProps,
  TaskFilterTab,
  TaskGroupBy,
  TaskViewMode,
} from "../../../shared/task-facts";
import { effect, signal, View } from "nsh";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import {
  buildBoardColumns,
  filterBoardTasks,
  groupBoardTasks,
} from "../../../shared/task-facts";
import { colors, grow, row } from "../../../shared/theme";
import { NextCardSkeleton, NextEmptyState } from "../../ui";
import { CreateTaskModal } from "./create-task-modal";
import { NextTaskDetailModal } from "./task-detail-modal";
import { NextTaskDetailPane } from "./task-detail-pane";
import { NextTasksBoard } from "./tasks-board";
import { NextTasksHeader } from "./tasks-header";
import { NextTasksList } from "./tasks-list";

/**
 * Linear-style Desktop Tasks page matching concept v73:
 * - Single-tier 44px header (status tabs hidden in Board view, avatar filter, search, Display Options popover)
 * - List view (borderless tonal rows, collapsible group headers) OR Kanban Board view (`surface` lanes + `canvas` cards)
 * - Right Task Detail pane (chat-like thread, 1-line metadata, `打开` jump to chat docked task, `详情` 560px modal)
 */
export function NextTasksPage(props: {
  initialTaskId?: string;
  onOpenTaskInChat: (conversationId: string | null, taskId: string) => void;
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
  const detailModalOpen = signal(false);
  const createModalOpts = signal<{
    status: BoardTaskStatus;
    parentId?: string;
  } | null>(null);

  let lastInitial = props.initialTaskId ?? "";
  effect(() => {
    const incoming = props.initialTaskId ?? "";
    if (incoming && incoming !== lastInitial) {
      lastInitial = incoming;
      selectedTaskId.set(incoming);
    }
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

  // Auto-select first visible task on initial mount if none selected
  let initialized = false;
  effect(() => {
    if (!initialized && !selectedTaskId()) {
      const first = visible()[0];
      if (first) {
        initialized = true;
        selectedTaskId.set(first.id);
      }
    }
  });

  const groups = () =>
    groupBoardTasks(
      visible(),
      allTasks(),
      groupBy(),
      text("nextStandaloneTasks"),
    );

  const columns = () => buildBoardColumns(visible(), showDone());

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

  return (
    <View
      testID="next-tasks-page"
      style={{
        ...grow,
        backgroundColor: c().canvas,
        overflow: "hidden",
      }}
    >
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
        <If
          when={view() === "list"}
          else={
            <If
              when={allTasks().length > 0 || tasksLoad.shown() === "empty"}
              else={
                <NextEmptyState
                  testID="next-tasks-board-empty"
                  size="page"
                  load={tasksLoad}
                  loading={
                    <NextCardSkeleton
                      label={uiText("loadingTasks")}
                      count={3}
                    />
                  }
                  empty={{ title: text("nextNoTasks") }}
                />
              }
            >
              <NextTasksBoard
                columns={columns()}
                selectedTaskId={selectedTaskId()}
                onSelectTask={(id) => {
                  displayOpen.set(false);
                  selectedTaskId.set(id);
                }}
                showProps={showProps()}
                onCreateInLane={(st) => createModalOpts.set({ status: st })}
              />
            </If>
          }
        >
          <NextTasksList
            groups={groups()}
            foldedGroups={foldedGroups()}
            onToggleFold={toggleFold}
            selectedTaskId={selectedTaskId()}
            onSelectTask={(id) => {
              displayOpen.set(false);
              selectedTaskId.set(id);
            }}
            showProps={showProps()}
            load={tasksLoad}
            hasAnyTasks={allTasks().length > 0}
            onCreateInGroup={(st) =>
              createModalOpts.set({ status: st ?? "todo" })
            }
          />
        </If>

        <If when={selectedTaskId()}>
          {(tid) => (
            <NextTaskDetailPane
              taskId={tid()}
              isBoard={view() === "board"}
              onClose={() => selectedTaskId.set("")}
              onOpenInChat={props.onOpenTaskInChat}
              onOpenModal={() => detailModalOpen.set(true)}
              onSelectTask={(id) => selectedTaskId.set(id)}
            />
          )}
        </If>
      </View>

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
          onDeleted={() => selectedTaskId.set("")}
        />
      </If>

      {/* Create Task Modal */}
      <If when={createModalOpts()}>
        {(opts) => (
          <CreateTaskModal
            initialStatus={opts().status}
            initialParentId={opts().parentId}
            onClose={() => createModalOpts.set(null)}
            onCreated={(id) => {
              createModalOpts.set(null);
              selectedTaskId.set(id);
            }}
          />
        )}
      </If>
    </View>
  );
}
