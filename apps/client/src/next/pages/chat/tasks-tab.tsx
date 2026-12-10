import type {
  BoardTaskDetail,
  BoardTaskStatus,
  BoardTaskView,
  TaskActivityView,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import {
  taskExecutorId,
  taskRunBadge,
  taskStatusLabel,
} from "../../../shared/chat-helpers";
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
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextText,
  SegControl,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";

type TaskFilter = "active" | "in_progress" | "in_review" | "blocked";

const rowAvatarSize = 16;
// design-value: concept v73 .rs-row-2 line 2 indents 20px to align under title after 14px TaskGlyph + 6px gap
const rowIndent = 20;
const replyFontSize = 12;

const statusOrder: readonly BoardTaskStatus[] = [
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
];

function DockedTaskDetail(props: {
  taskId: string;
  onBack: () => void;
  onOpenFull: (taskId: string) => void;
}) {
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

              <View style={{ ...row, gap: space[8] }}>
                <NextText variant="caption" tone="muted" mono>
                  {`#${item().number}`}
                </NextText>
                <View
                  testID="next-docked-task-open"
                  role="button"
                  accessibilityLabel={text("nextOpen")}
                  onPress={() => props.onOpenFull(item().id)}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[2],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" tone="ink" weight={weight.medium}>
                    {text("nextOpen")}
                  </NextText>
                  <KubaiIcon name="external" sm />
                </View>
              </View>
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

/**
 * Right-sidebar Tasks tab + Docked Detail matching concept v73:
 * - Status filter SegControl + `+` button
 * - Borderless flat 2-line rows (`TaskGlyph + #number title + avatar`, `run/assignee + subtasks + time`)
 * - Collapsed `已完成` section
 * - Docked detail with collapsed `详情 ▸`, timeline, inline reply box, and crisp `打开` jump button
 */
export function NextTasksTab(props: {
  tasks: BoardTaskView[];
  dockedTaskId: string;
  onSelectTask: (taskId: string) => void;
  onOpenFullTask: (taskId: string) => void;
  onCreateTask: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const filter = signal<TaskFilter>("active");
  const showDone = signal(false);

  const visibleTasks = () => props.tasks.filter((t) => !t.archivedAt);

  const activeTasks = () => {
    const f = filter();
    return visibleTasks().filter((t) => {
      if (f === "active")
        return t.status !== "done" && t.status !== "cancelled";
      return t.status === f;
    });
  };

  const doneTasks = () => visibleTasks().filter((t) => t.status === "done");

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
              }}
            >
              <SegControl<TaskFilter>
                testID="next-tasks-filter"
                value={filter()}
                options={[
                  { value: "active", label: text("nextActive") },
                  { value: "in_progress", label: text("nextInProgress") },
                  { value: "in_review", label: text("nextReviewShort") },
                  { value: "blocked", label: text("nextBlocked") },
                ]}
                onChange={filter.set}
              />
              <View
                testID="next-tasks-new-btn"
                role="button"
                accessibilityLabel={text("nextNewTask")}
                onPress={props.onCreateTask}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.sm,
                  height: control.sm,
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <KubaiIcon name="plus" sm />
              </View>
            </View>

            <View style={{ gap: space[1] }}>
              <If
                when={activeTasks().length > 0}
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
                <Each of={activeTasks()} key={(t) => t.id}>
                  {(t) => {
                    const badge = () => taskRunBadge(t());
                    const execId = () => taskExecutorId(t());
                    const assigneeName = () =>
                      execId()
                        ? (host.agent(execId())?.name ?? execId()!)
                        : text("nextUnassigned");
                    const subText = () =>
                      t().subtasks?.total
                        ? `${t().subtasks!.done}/${t().subtasks!.total}`
                        : "";
                    return (
                      <View
                        testID={`next-task-row-${t().id}`}
                        role="button"
                        accessibilityLabel={`#${t().number} ${t().title}`}
                        onPress={() => props.onSelectTask(t().id)}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          paddingVertical: space[8],
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          gap: space[2],
                          cursor: "pointer",
                        }}
                      >
                        <View style={{ ...row, gap: space[8] }}>
                          <TaskGlyph status={t().status} />
                          <NextText variant="caption" tone="faint" mono>
                            {`#${t().number}`}
                          </NextText>
                          <NextText
                            variant="small"
                            weight={weight.medium}
                            lines={1}
                            style={{ flex: 1 }}
                          >
                            {t().title}
                          </NextText>
                          <If when={execId()}>
                            {(aid) => (
                              <WinkfoldAvatar
                                seed={aid()}
                                size={rowAvatarSize}
                                shape="circle"
                              />
                            )}
                          </If>
                        </View>

                        <View
                          style={{
                            ...row,
                            gap: space[8],
                            paddingLeft: rowIndent,
                          }}
                        >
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
                            )}
                          </If>
                          <If when={subText()}>
                            {(st) => (
                              <NextText variant="caption" tone="faint" mono>
                                {st()}
                              </NextText>
                            )}
                          </If>
                          <NextText
                            variant="caption"
                            tone="faint"
                            style={{ marginLeft: "auto" }}
                          >
                            {relativeTime(t().updatedAt)}
                          </NextText>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </If>
            </View>

            <If when={filter() === "active" && doneTasks().length > 0}>
              <View style={{ gap: space[2] }}>
                <View
                  testID="next-tasks-done-toggle"
                  role="button"
                  accessibilityState={{ expanded: showDone() }}
                  onPress={() => showDone.set(!showDone())}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    paddingTop: space[8],
                    paddingHorizontal: space[8],
                    paddingBottom: space[2],
                    borderRadius: radius.md,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="muted"
                    weight={weight.medium}
                  >
                    {`${text("nextDone")} (${doneTasks().length})`}
                  </NextText>
                  <NextText variant="caption" tone="muted">
                    {showDone() ? "▾" : "▸"}
                  </NextText>
                </View>

                <If when={showDone()}>
                  <View style={{ gap: space[1] }}>
                    <Each of={doneTasks()} key={(t) => t.id}>
                      {(t) => (
                        <View
                          role="button"
                          onPress={() => props.onSelectTask(t().id)}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          focusVisibleStyle={focusRing(c(), "inset")}
                          style={{
                            ...row,
                            gap: space[8],
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            opacity: opacity.muted,
                            cursor: "pointer",
                          }}
                        >
                          <TaskGlyph status={t().status} />
                          <NextText variant="caption" tone="faint" mono>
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
                  </View>
                </If>
              </View>
            </If>
          </>
        }
      >
        {(id) => (
          <DockedTaskDetail
            taskId={id()}
            onBack={() => props.onSelectTask("")}
            onOpenFull={props.onOpenFullTask}
          />
        )}
      </If>
    </View>
  );
}
