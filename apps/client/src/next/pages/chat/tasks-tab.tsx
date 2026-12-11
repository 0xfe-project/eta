import type {
  BoardTaskDetail,
  BoardTaskStatus,
  BoardTaskView,
  TaskActivityView,
} from "@eta/client-contracts";
import type { TaskPanelSort } from "../../../shared/panel-sort";
import type { TreeRow } from "../../../shared/panel-tree";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import {
  taskExecutorId,
  taskRunBadge,
  taskStatusLabel,
} from "../../../shared/chat-helpers";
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
  colors,
  focusRing,
  fontFamily,
  Fonts,
  isDarkCanvas,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  control,
  layer,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText, TaskGlyph, WinkfoldAvatar } from "../../ui";

const rowAvatarSize = 16;
// design-value: concept v73 .rs-row-2 line 2 indents 20px to align under title after 14px TaskGlyph + 6px gap
const rowIndent = 20;
const replyFontSize = 12;
const sortMenuMinWidth = 160;
const chevronButtonSize = 18;

const statusOrder: readonly BoardTaskStatus[] = [
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
];

function DockedTaskDetail(props: { taskId: string; onBack: () => void }) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const detailsOpen = signal(false);
  const statusPickerOpen = signal(false);
  const reply = signal("");
  const sending = signal(false);

  const target = () => `tasks.${props.taskId}`;
  follow(target);

  const detail = () =>
    host.section<BoardTaskDetail>(target(), "task") ??
    host.section<BoardTaskDetail>(target(), "detail");
  const summary = () => host.tasks().find((t) => t.id === props.taskId);
  const task = () => detail() ?? summary();
  const activity = () => host.list<TaskActivityView>(target(), "activity");

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  async function updateStatus(nextStatus: BoardTaskStatus) {
    statusPickerOpen.set(false);
    await host.action(() =>
      host.optimistic(props.taskId, { status: nextStatus }, () =>
        host.call("tasks", "update", {
          taskId: props.taskId,
          status: nextStatus,
        }),
      ),
    );
  }

  async function sendReply() {
    const content = reply().trim();
    if (!content || sending()) return;
    sending.set(true);
    reply.set("");
    const result = await host.action(() =>
      host.call("tasks", "comment", {
        taskId: props.taskId,
        body: content,
      }),
    );
    if (result === undefined) reply.set(content);
    sending.set(false);
  }

  return (
    <If
      when={task()}
      else={
        <View style={{ padding: space[12], gap: space[8] }}>
          <View
            role="button"
            onPress={props.onBack}
            style={{ ...row, gap: space[4], cursor: "pointer" }}
          >
            <KubaiIcon name="back" sm />
            <NextText variant="small" tone="mutedInk">
              {text("tasks")}
            </NextText>
          </View>
          <NextText variant="small" tone="muted">
            {text("nextLoading")}
          </NextText>
        </View>
      }
    >
      {(item) => {
        const execId = () => taskExecutorId(item());
        const assignee = () => (execId() ? host.agent(execId()) : undefined);
        const badge = () => taskRunBadge(item());
        const description = () => detail()?.description ?? "";

        return (
          <View
            testID="next-docked-task-detail"
            style={{ gap: space[8], paddingHorizontal: space[2] }}
          >
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                paddingBottom: space[4],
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
                  gap: space[4],
                  paddingVertical: space[2],
                  paddingHorizontal: space[4],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="back" sm />
                <NextText variant="caption" tone="mutedInk">
                  {text("tasks")}
                </NextText>
              </View>

              <NextText variant="caption" tone="muted" mono>
                {`#${item().number}`}
              </NextText>
            </View>

            <View
              style={{
                ...row,
                alignItems: "flex-start",
                gap: space[8],
                paddingHorizontal: space[2],
              }}
            >
              <View style={{ marginTop: space[2] }}>
                <TaskGlyph status={item().status} />
              </View>
              <NextText
                variant="small"
                weight={weight.strong}
                style={{ flex: 1 }}
              >
                {item().title}
              </NextText>
            </View>

            <View
              style={{
                ...row,
                flexWrap: "wrap",
                gap: space[4],
                paddingHorizontal: space[2],
              }}
            >
              <View
                role="button"
                accessibilityLabel={taskStatusLabel(item().status)}
                onPress={() => statusPickerOpen.set(!statusPickerOpen())}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[2],
                  paddingVertical: space[2],
                  paddingHorizontal: space[4],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <NextText variant="caption" weight={weight.medium}>
                  {taskStatusLabel(item().status)}
                </NextText>
                <NextText variant="caption" tone="faint">
                  ▾
                </NextText>
              </View>

              <NextText variant="caption" tone="faint">
                ·
              </NextText>

              <View style={{ ...row, gap: space[4] }}>
                <If when={execId()}>
                  {(aid) => (
                    <WinkfoldAvatar
                      seed={aid()}
                      size={rowAvatarSize}
                      shape="circle"
                    />
                  )}
                </If>
                <NextText variant="caption" tone="ink">
                  {assignee()?.name ?? text("nextUnassigned")}
                </NextText>
              </View>

              <If when={badge()}>
                {(b) => (
                  <>
                    <NextText variant="caption" tone="faint">
                      ·
                    </NextText>
                    <View
                      style={{
                        paddingVertical: space[1],
                        paddingHorizontal: space[4],
                        borderRadius: radius.sm,
                        backgroundColor: b().live
                          ? c().greenFill
                          : c().warningFill,
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone={b().live ? "green" : "warningInk"}
                        mono
                      >
                        {b().label}
                      </NextText>
                    </View>
                  </>
                )}
              </If>

              <View
                testID="next-docked-details-toggle"
                role="button"
                accessibilityState={{ expanded: detailsOpen() }}
                onPress={() => detailsOpen.set(!detailsOpen())}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  marginLeft: "auto",
                  paddingVertical: space[2],
                  paddingHorizontal: space[4],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <NextText variant="caption" tone="mutedInk">
                  {`${text("nextDetails")} ${detailsOpen() ? "▾" : "▸"}`}
                </NextText>
              </View>
            </View>

            <If when={statusPickerOpen()}>
              <View
                style={{
                  ...row,
                  flexWrap: "wrap",
                  gap: space[4],
                  padding: space[8],
                  borderRadius: radius.md,
                  backgroundColor: c().canvas,
                  boxShadow: [...shadowSet().btn],
                }}
              >
                <Each of={statusOrder}>
                  {(st) => (
                    <View
                      role="button"
                      onPress={() => void updateStatus(st())}
                      hoverStyle={{ backgroundColor: c().selected }}
                      style={{
                        paddingVertical: space[2],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        backgroundColor:
                          item().status === st() ? c().selected : "transparent",
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="caption"
                        weight={
                          item().status === st()
                            ? weight.strong
                            : weight.regular
                        }
                      >
                        {taskStatusLabel(st())}
                      </NextText>
                    </View>
                  )}
                </Each>
              </View>
            </If>

            <If when={detailsOpen()}>
              <View
                testID="next-docked-details-box"
                style={{
                  gap: space[4],
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().canvas,
                }}
              >
                <NextText variant="caption" tone="ink">
                  {description() || text("nextNoDescription")}
                </NextText>
              </View>
            </If>

            <If when={item().status === "blocked"}>
              <View
                style={{
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().redFill,
                }}
              >
                <NextText variant="caption" tone="red" weight={weight.medium}>
                  {text("nextBlocked")}
                </NextText>
              </View>
            </If>

            <If when={activity().length > 0}>
              <View
                style={{
                  gap: space[8],
                  paddingVertical: space[4],
                  paddingHorizontal: space[2],
                }}
              >
                <Each of={activity()} key={(ev) => ev.id}>
                  {(ev) => {
                    const isComment = () => ev().kind === "comment";
                    const isUser = () =>
                      isComment() && ev().actor.kind === "user";
                    const actorName = () => {
                      const actor = ev().actor;
                      if (actor.kind === "user") return text("nextYou");
                      if (actor.kind === "agent" && actor.agentId)
                        return host.agent(actor.agentId)?.name ?? actor.agentId;
                      return actor.kind;
                    };
                    const actorSeed = () => {
                      const actor = ev().actor;
                      if (actor.kind === "agent" && actor.agentId)
                        return actor.agentId;
                      return execId() ?? "agent";
                    };
                    const bodyText = () => ev().body ?? ev().kind;
                    return (
                      <If
                        when={isComment()}
                        else={
                          <NextText variant="caption" tone="muted">
                            {`${bodyText()} · ${relativeTime(ev().createdAt)}`}
                          </NextText>
                        }
                      >
                        <If
                          when={isUser()}
                          else={
                            <View
                              style={{
                                ...row,
                                alignItems: "flex-start",
                                gap: space[8],
                              }}
                            >
                              <View style={{ marginTop: space[2] }}>
                                <WinkfoldAvatar
                                  seed={actorSeed()}
                                  size={rowAvatarSize}
                                  shape="circle"
                                />
                              </View>
                              <NextText
                                variant="caption"
                                tone="mutedInk"
                                style={{ flex: 1 }}
                              >
                                {`${actorName()}：${bodyText()}`}
                              </NextText>
                            </View>
                          }
                        >
                          <View
                            style={{
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                            }}
                          >
                            <NextText variant="caption" tone="ink">
                              {`${text("nextYou")}：${bodyText()}`}
                            </NextText>
                          </View>
                        </If>
                      </If>
                    );
                  }}
                </Each>
              </View>
            </If>

            <If
              when={
                item().status === "in_review" || item().status === "blocked"
              }
            >
              <View style={{ ...row, gap: space[8] }}>
                <If
                  when={item().status === "in_review"}
                  else={
                    <View
                      role="button"
                      onPress={() => void updateStatus("in_progress")}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        flex: 1,
                        justifyContent: "center",
                        gap: space[4],
                        height: control.md,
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
                        {text("nextRetry")}
                      </NextText>
                    </View>
                  }
                >
                  <View
                    role="button"
                    onPress={() => void updateStatus("done")}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      flex: 1,
                      justifyContent: "center",
                      gap: space[4],
                      height: control.md,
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
                      {text("nextMarkDone")}
                    </NextText>
                  </View>
                </If>
              </View>
            </If>

            <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
              <Input
                testID="next-docked-reply-input"
                accessibilityLabel={text("nextCommentPlaceholder")}
                value={reply()}
                onChange={({ value }) => reply.set(value)}
                submitBehavior="submit"
                onSubmit={() => void sendReply()}
                placeholder={text("nextCommentPlaceholder")}
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: control.md,
                  paddingHorizontal: space[8],
                  borderRadius: radius.lg,
                  backgroundColor: c().canvas,
                  boxShadow: [...shadowSet().btn],
                  fontFamily: fontFamily(fonts().interface, nextSansFont),
                  fontSize: replyFontSize,
                  color: c().ink,
                  placeholderColor: c().faint,
                }}
              />
              <View
                testID="next-docked-reply-send"
                role="button"
                accessibilityLabel={text("nextSend")}
                onPress={() => void sendReply()}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  justifyContent: "center",
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().canvas,
                  boxShadow: [...shadowSet().btn],
                  cursor: "pointer",
                }}
              >
                <NextText variant="caption" weight={weight.medium}>
                  {text("nextSend")}
                </NextText>
              </View>
            </View>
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
  onSelectTask: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const t = () => props.entry.task;
  const badge = () => taskRunBadge(t());
  const execId = () => taskExecutorId(t());
  const assigneeName = () =>
    execId()
      ? (host.agent(execId())?.name ?? execId()!)
      : text("nextUnassigned");
  const subText = () =>
    t().subtasks?.total ? `${t().subtasks!.done}/${t().subtasks!.total}` : "";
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
      hoverStyle={{ backgroundColor: c().selectedSoft }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        paddingVertical: isChild() ? space[4] : space[8],
        paddingLeft: space[8] + props.entry.depth * space[16],
        paddingRight: space[8],
        borderRadius: radius.md,
        gap: space[2],
        opacity: props.muted ? opacity.muted : 1,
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
        <NextText variant="caption" tone="faint" mono>
          {`#${t().number}`}
        </NextText>
        <NextText
          variant={isChild() ? "caption" : "small"}
          weight={isChild() ? weight.regular : weight.medium}
          lines={1}
          style={{ flex: 1 }}
        >
          {t().title}
        </NextText>
        <If when={execId()}>
          {(aid) => (
            <WinkfoldAvatar seed={aid()} size={rowAvatarSize} shape="circle" />
          )}
        </If>
      </View>

      <View
        style={{
          ...row,
          gap: space[8],
          paddingLeft:
            rowIndent + (props.entry.parent ? chevronButtonSize + space[4] : 0),
        }}
      >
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
            <NextText variant="caption" tone="muted">
              {assigneeName()}
            </NextText>
          }
        >
          {(b) => (
            <View
              style={{
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                backgroundColor: b().live ? c().greenFill : c().warningFill,
              }}
            >
              <NextText
                variant="caption"
                tone={b().live ? "green" : "warningInk"}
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
            <NextText variant="caption" tone="faint" mono>
              {st()}
            </NextText>
          )}
        </If>
        <If when={!props.timeFirst}>
          <NextText
            variant="caption"
            tone="faint"
            style={{ marginLeft: "auto" }}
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
  const text = useText();
  const sortOpen = signal(false);
  const openFolded = signal<BoardTaskStatus[]>([]);

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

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
    <View testID="next-tab-tasks" style={{ gap: space[8] }}>
      <If
        when={props.dockedTaskId}
        else={
          <>
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                paddingHorizontal: space[2],
                position: "relative",
                zIndex: layer.modal,
              }}
            >
              <View
                testID="next-tasks-sort-btn"
                role="button"
                accessibilityLabel={uiText("tasksSortBy")}
                accessibilityState={{ expanded: sortOpen() }}
                onPress={() => sortOpen.set(!sortOpen())}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  cursor: "pointer",
                  minWidth: 0,
                }}
              >
                <KubaiIcon name="sliders" sm />
                <NextText
                  variant="caption"
                  tone="ink"
                  weight={weight.medium}
                  lines={1}
                >
                  {sortLabel(taskPanelSort())}
                </NextText>
                <KubaiIcon name="down" sm />
              </View>

              <View
                testID="next-tasks-new-btn"
                role="button"
                accessibilityLabel={text("nextNewTask")}
                onPress={props.onCreateTask}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <KubaiIcon name="plus" sm />
                <NextText variant="caption" tone="ink" weight={weight.medium}>
                  {text("nextNew")}
                </NextText>
              </View>

              <If when={sortOpen()}>
                <View
                  testID="next-tasks-sort-menu"
                  style={{
                    position: "absolute",
                    top: control.sm + space[4],
                    left: space[2],
                    minWidth: sortMenuMinWidth,
                    padding: space[4],
                    borderRadius: radius.lg,
                    backgroundColor: c().canvas,
                    boxShadow: [...shadowSet().float],
                    gap: space[2],
                    zIndex: layer.modal,
                  }}
                >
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
                            weight={active() ? weight.strong : weight.medium}
                          >
                            {sortLabel(opt())}
                          </NextText>
                          <If when={active()}>
                            <KubaiIcon name="check" sm />
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>
            </View>

            <If
              when={visibleTasks().length > 0}
              else={
                <View
                  style={{ paddingVertical: space[24], alignItems: "center" }}
                >
                  <NextText variant="caption" tone="muted">
                    {text("nextNoTasks")}
                  </NextText>
                </View>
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
                      <View style={{ gap: space[1] }}>
                        <NextText
                          variant="caption"
                          tone="muted"
                          weight={weight.medium}
                          style={{
                            paddingTop: space[4],
                            paddingHorizontal: space[8],
                            paddingBottom: space[2],
                          }}
                        >
                          {`${uiText(section()[0])} ${sectionItems().length}`}
                        </NextText>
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
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          focusVisibleStyle={focusRing(c(), "inset")}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingTop: space[8],
                            paddingHorizontal: space[8],
                            paddingBottom: space[2],
                            borderRadius: radius.md,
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
          />
        )}
      </If>
    </View>
  );
}
