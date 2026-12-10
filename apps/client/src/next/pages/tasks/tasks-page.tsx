import type { BoardTaskStatus, TaskResults } from "@eta/client-contracts";
import type {
  TaskDisplayProps,
  TaskFilterTab,
  TaskGroupBy,
  TaskViewMode,
} from "../../../shared/task-facts";
import { effect, signal, View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  buildBoardColumns,
  filterBoardTasks,
  groupBoardTasks,
} from "../../../shared/task-facts";
import {
  colors,
  fontFamily,
  Fonts,
  grow,
  isDarkCanvas,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  control,
  nextShadow,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { Modal, NextText } from "../../ui";
import { NextTaskDetailModal } from "./task-detail-modal";
import { NextTaskDetailPane } from "./task-detail-pane";
import { NextTasksBoard } from "./tasks-board";
import { NextTasksHeader } from "./tasks-header";
import { NextTasksList } from "./tasks-list";

const descriptionMinHeight = 88;
// design-value: concept v73 form input font size is 13px
const inputFontSize = 13;

function CreateTaskModal(props: {
  initialStatus?: BoardTaskStatus;
  onClose: () => void;
  onCreated: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const title = signal("");
  const description = signal("");
  const saving = signal(false);

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  async function submit() {
    const t = title().trim();
    if (!t || saving()) return;
    const defaultAgent = host.agents()[0]?.id ?? "";
    const defaultConv = host
      .conversations()
      .find((item) => item.kind === "group" && !item.archived)?.id;
    saving.set(true);
    const created = await host.action(() =>
      host.call<TaskResults["create"]>("tasks", "create", {
        tasks: [
          {
            title: t,
            description: description().trim(),
            assignee: defaultAgent,
          },
        ],
        conversationId: defaultConv,
        status: props.initialStatus === "backlog" ? "backlog" : "todo",
      }),
    );
    saving.set(false);
    const first = created?.tasks[0];
    if (first?.id) {
      props.onCreated(first.id);
    } else if (created !== undefined) {
      props.onClose();
    }
  }

  return (
    <Modal
      testID="next-tasks-new-modal"
      title={text("nextNewTask")}
      onClose={props.onClose}
      footer={
        <>
          <View />
          <View style={{ ...row, gap: space[8] }}>
            <View
              role="button"
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: c().selected }}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                cursor: "pointer",
              }}
            >
              <NextText variant="small" tone="mutedInk">
                {text("nextCancel")}
              </NextText>
            </View>
            <View
              role="button"
              onPress={() => void submit()}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().button,
                cursor: "pointer",
              }}
            >
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {text("nextCreate")}
              </NextText>
            </View>
          </View>
        </>
      }
    >
      <View style={{ gap: space[12] }}>
        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {text("nextTitle")}
          </NextText>
          <Input
            accessibilityLabel={text("nextTitle")}
            value={title()}
            onChange={({ value }) => title.set(value)}
            placeholder={text("nextTaskTitlePlaceholder")}
            style={{
              height: control.lg,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().surface,
              boxShadow: [...shadowSet().btn],
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              fontSize: inputFontSize,
              color: c().ink,
              placeholderColor: c().faint,
            }}
          />
        </View>
        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {text("nextDescription")}
          </NextText>
          <Input
            accessibilityLabel={text("nextDescription")}
            value={description()}
            onChange={({ value }) => description.set(value)}
            multiline
            placeholder={text("nextTaskDescriptionPlaceholder")}
            style={{
              minHeight: descriptionMinHeight,
              padding: space[12],
              borderRadius: radius.md,
              backgroundColor: c().surface,
              boxShadow: [...shadowSet().btn],
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              fontSize: inputFontSize,
              color: c().ink,
              placeholderColor: c().faint,
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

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

  const view = signal<TaskViewMode>("list");
  const filter = signal<TaskFilterTab>("all");
  const agentFilter = signal("");
  const query = signal("");
  const groupBy = signal<TaskGroupBy>("status");
  const showDone = signal(false);
  const showProps = signal<TaskDisplayProps>({
    run: true,
    usage: true,
    time: true,
  });
  const displayOpen = signal(false);
  const foldedGroups = signal<string[]>([]);
  const selectedTaskId = signal(props.initialTaskId ?? "");
  const detailModalOpen = signal(false);
  const createModalStatus = signal<BoardTaskStatus | null>(null);

  let lastInitial = props.initialTaskId ?? "";
  effect(() => {
    const incoming = props.initialTaskId ?? "";
    if (incoming && incoming !== lastInitial) {
      lastInitial = incoming;
      selectedTaskId.set(incoming);
    }
  });

  const allTasks = () => host.tasks();
  const visible = () =>
    filterBoardTasks(allTasks(), {
      filter: filter(),
      showDone: showDone(),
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
        showProps={showProps()}
        onToggleProp={toggleProp}
        displayOpen={displayOpen()}
        onDisplayOpenChange={displayOpen.set}
        onCreateTask={() => createModalStatus.set("todo")}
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
            <NextTasksBoard
              columns={columns()}
              selectedTaskId={selectedTaskId()}
              onSelectTask={(id) => {
                displayOpen.set(false);
                selectedTaskId.set(id);
              }}
              showProps={showProps()}
              onCreateInLane={(st) => createModalStatus.set(st)}
            />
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
            onCreateInGroup={(st) => createModalStatus.set(st ?? "todo")}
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
        />
      </If>

      {/* Create Task Modal */}
      <If when={createModalStatus()}>
        {(st) => (
          <CreateTaskModal
            initialStatus={st()}
            onClose={() => createModalStatus.set(null)}
            onCreated={(id) => {
              createModalStatus.set(null);
              selectedTaskId.set(id);
            }}
          />
        )}
      </If>
    </View>
  );
}
