import type {
  BoardTaskDetail,
  BoardTaskStatus,
  TaskActivityView,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import { taskExecutorId, taskStatusLabel } from "../../../shared/chat-helpers";
import { taskRunTag } from "../../../shared/task-facts";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  isDarkCanvas,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  layer,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextScroll,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";

const detailPaneWidth = 440;
const detailHeadHeight = 44;
const composerDockPadding = 96;
// design-value: concept v73 user message bubble max-width in task thread is 86%
const userBubbleMaxWidth = "86%";
// design-value: concept v73 task composer font size is 13px
const composerFontSize = 13;

const statusOrder: readonly BoardTaskStatus[] = [
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
];

function formatActivityEvent(
  ev: TaskActivityView,
  actorName: string,
  text: ReturnType<typeof useText>,
): string {
  if (ev.body?.trim()) return ev.body.trim();
  switch (ev.kind) {
    case "created":
      return `${actorName} created task`;
    case "status": {
      const to =
        typeof ev.data.to === "string" ? taskStatusLabel(ev.data.to) : "";
      return to ? `${actorName} → ${to}` : `${actorName} updated status`;
    }
    case "run_queued":
      return `${actorName} queued run`;
    case "run_started":
      return `${actorName} started run`;
    case "run_completed":
      return `${actorName} completed run`;
    case "run_failed":
      return `${actorName} run failed`;
    case "run_interrupted":
      return `${actorName} run interrupted`;
    case "artifact":
      return `${actorName} published ${String(ev.data.title ?? text("nextArtifacts"))}`;
    default:
      return `${actorName} · ${ev.kind}`;
  }
}

/**
 * Right Task Detail pane matching concept v73:
 * - Chat-like thread with zero horizontal dividers
 * - Quiet 1-line summary (inline status picker + executor + live run state)
 * - Direct `打开` button (jumps to group chat + docked task sidebar)
 * - `详情` button (opens 560px progressive-disclosure Task Detail modal)
 * - In Board view: `canvas` bg + `1px` left border + soft left shadow separating from `surface` lanes
 */
export function NextTaskDetailPane(props: {
  taskId: string;
  isBoard: boolean;
  onClose: () => void;
  onOpenInChat: (conversationId: string | null, taskId: string) => void;
  onOpenModal: () => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();

  const statusPickerOpen = signal(false);
  const commentText = signal("");
  const sending = signal(false);

  const target = () => `tasks.${props.taskId}`;
  follow(target);

  const detail = () => host.section<BoardTaskDetail>(target(), "task");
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

  async function postComment() {
    const content = commentText().trim();
    if (!content || sending()) return;
    sending.set(true);
    commentText.set("");
    const res = await host.action(() =>
      host.call("tasks", "comment", {
        taskId: props.taskId,
        body: content,
      }),
    );
    if (res === undefined) commentText.set(content);
    sending.set(false);
  }

  return (
    <If when={task()}>
      {(item) => {
        const execId = () => taskExecutorId(item());
        const assigneeName = () =>
          execId()
            ? (host.agent(execId())?.name ?? execId()!)
            : text("nextUnassigned");
        const runTag = () => taskRunTag(item());
        const blockError = () => {
          const runs = detail()?.runs;
          const failed = runs
            ? [...runs].reverse().find((r) => r.error)
            : undefined;
          if (failed?.error) return failed.error;
          const cancelled = item().waitingOn?.find(
            (w) => w.state === "cancelled",
          );
          if (cancelled) return `#${cancelled.number} ${cancelled.title}`;
          return "";
        };

        return (
          <View
            testID="next-task-detail-pane"
            style={{
              width: detailPaneWidth,
              flexShrink: 0,
              backgroundColor: c().canvas,
              borderLeftWidth: border.hair,
              borderColor: c().border,
              boxShadow: props.isBoard ? [...shadowSet().boardDetail] : [],
              position: "relative",
              overflow: "hidden",
              zIndex: layer.sticky,
            }}
          >
            {/* Header (44px) */}
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                height: detailHeadHeight,
                paddingLeft: space[16],
                paddingRight: space[12],
                flexShrink: 0,
              }}
            >
              <View style={{ ...row, gap: space[8], minWidth: 0, flex: 1 }}>
                <TaskGlyph status={item().status} />
                <NextText
                  variant="caption"
                  tone="muted"
                  weight={weight.strong}
                  mono
                >
                  {`#${item().number}`}
                </NextText>
                <NextText
                  variant="small"
                  weight={weight.strong}
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {item().title}
                </NextText>
              </View>

              <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                <If when={item().status === "in_review"}>
                  <View
                    testID="next-task-detail-done-btn"
                    role="button"
                    onPress={() => void updateStatus("done")}
                    hoverStyle={{ opacity: opacity.hover }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.sm,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      backgroundColor: c().button,
                      boxShadow: [...shadowSet().primary],
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="check" sm tone="buttonInk" />
                    <NextText
                      variant="caption"
                      tone="buttonInk"
                      weight={weight.strong}
                    >
                      Done
                    </NextText>
                  </View>
                </If>

                <View
                  testID="next-task-detail-open-btn"
                  role="button"
                  accessibilityLabel={text("nextOpen")}
                  onPress={() =>
                    props.onOpenInChat(item().conversationId, item().id)
                  }
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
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
                  <KubaiIcon name="external" sm />
                  <NextText variant="caption" tone="mutedInk">
                    {text("nextOpen")}
                  </NextText>
                </View>

                <View
                  testID="next-task-detail-modal-btn"
                  role="button"
                  accessibilityLabel={text("nextDetails")}
                  onPress={props.onOpenModal}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" tone="mutedInk">
                    {text("nextDetails")}
                  </NextText>
                </View>

                <View
                  testID="next-task-detail-close-btn"
                  role="button"
                  accessibilityLabel={text("nextClose")}
                  onPress={props.onClose}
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
                  <KubaiIcon name="close" sm />
                </View>
              </View>
            </View>

            {/* Quiet 1-line summary */}
            <View
              style={{
                ...row,
                gap: space[8],
                paddingHorizontal: space[16],
                paddingBottom: space[8],
                flexShrink: 0,
              }}
            >
              <View
                testID="next-task-detail-status-btn"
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
                      size={avatar.sm}
                      shape="circle"
                    />
                  )}
                </If>
                <NextText variant="caption" tone="mutedInk" lines={1}>
                  {assigneeName()}
                </NextText>
              </View>

              <If when={runTag()}>
                {(tag) => (
                  <>
                    <NextText variant="caption" tone="faint">
                      ·
                    </NextText>
                    <NextText
                      variant="caption"
                      tone={
                        tag().tone === "live"
                          ? "green"
                          : tag().tone === "wait"
                            ? "warningInk"
                            : "red"
                      }
                      lines={1}
                    >
                      {tag().label}
                    </NextText>
                  </>
                )}
              </If>
            </View>

            {/* Inline Status Picker (when toggled) */}
            <If when={statusPickerOpen()}>
              <View
                style={{
                  ...row,
                  flexWrap: "wrap",
                  gap: space[4],
                  marginHorizontal: space[16],
                  marginBottom: space[8],
                  padding: space[8],
                  borderRadius: radius.md,
                  backgroundColor: c().surface,
                  flexShrink: 0,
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
                          item().status === st() ? c().canvas : "transparent",
                        boxShadow:
                          item().status === st() ? [...shadowSet().btn] : [],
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

            {/* Chat-like Activity Thread (zero horizontal dividers) */}
            <NextScroll
              style={{
                ...grow,
                backgroundColor: c().canvas,
                paddingHorizontal: space[16],
                paddingTop: space[4],
                paddingBottom: composerDockPadding,
              }}
              scrollbar={false}
            >
              <View style={{ gap: space[12] }}>
                <If when={item().status === "blocked" && blockError()}>
                  <View
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      backgroundColor: c().redFill,
                    }}
                  >
                    <NextText variant="caption" tone="red">
                      {`${text("nextBlocked")} · ${blockError()}`}
                    </NextText>
                  </View>
                </If>

                <Each of={activity()} key={(ev) => ev.id}>
                  {(ev) => {
                    const isComment = () => ev().kind === "comment";
                    const isUser = () =>
                      isComment() && ev().actor.kind === "user";
                    const actorName = () => {
                      const actor = ev().actor;
                      if (actor.kind === "user") return text("nextYou");
                      if (actor.kind === "agent" && actor.agentId) {
                        return host.agent(actor.agentId)?.name ?? actor.agentId;
                      }
                      return actor.kind;
                    };
                    const actorSeed = () => {
                      const actor = ev().actor;
                      if (actor.kind === "agent" && actor.agentId)
                        return actor.agentId;
                      return execId() ?? "agent";
                    };

                    return (
                      <If
                        when={isComment()}
                        else={
                          <View
                            style={{
                              alignItems: "center",
                              paddingVertical: space[2],
                            }}
                          >
                            <NextText variant="caption" tone="faint">
                              {`${formatActivityEvent(ev(), actorName(), text)} · ${relativeTime(ev().createdAt)}`}
                            </NextText>
                          </View>
                        }
                      >
                        <If
                          when={isUser()}
                          else={
                            <View style={{ gap: space[4] }}>
                              <View
                                style={{
                                  ...row,
                                  justifyContent: "space-between",
                                }}
                              >
                                <View style={{ ...row, gap: space[8] }}>
                                  <WinkfoldAvatar
                                    seed={actorSeed()}
                                    size={avatar.md}
                                    shape="rounded"
                                  />
                                  <NextText
                                    variant="small"
                                    weight={weight.strong}
                                  >
                                    {actorName()}
                                  </NextText>
                                </View>
                                <NextText variant="caption" tone="faint" mono>
                                  {relativeTime(ev().createdAt)}
                                </NextText>
                              </View>
                              <NextText variant="small" tone="ink">
                                {ev().body ?? ""}
                              </NextText>
                            </View>
                          }
                        >
                          <View style={{ alignItems: "flex-end" }}>
                            <View
                              style={{
                                maxWidth: userBubbleMaxWidth,
                                paddingVertical: space[8],
                                paddingHorizontal: space[12],
                                borderRadius: radius.lg,
                                backgroundColor: c().surface,
                              }}
                            >
                              <NextText variant="small" tone="ink">
                                {ev().body ?? ""}
                              </NextText>
                            </View>
                          </View>
                        </If>
                      </If>
                    );
                  }}
                </Each>
              </View>
            </NextScroll>

            {/* Floating Docked Composer */}
            <View
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                paddingTop: space[8],
                paddingHorizontal: space[12],
                paddingBottom: space[12],
                backgroundColor: c().canvas,
              }}
            >
              <View
                style={{
                  backgroundColor: c().canvas,
                  borderRadius: radius.lg,
                  boxShadow: [...shadowSet().float],
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  gap: space[8],
                }}
              >
                <Input
                  testID="next-task-detail-comment-input"
                  accessibilityLabel={text("nextCommentPlaceholder")}
                  value={commentText()}
                  onChange={({ value }) => commentText.set(value)}
                  submitBehavior="submit"
                  onSubmit={() => void postComment()}
                  placeholder={text("nextCommentPlaceholder")}
                  style={{
                    width: "100%",
                    backgroundColor: "transparent",
                    fontFamily: fontFamily(fonts().interface, nextSansFont),
                    fontSize: composerFontSize,
                    color: c().ink,
                    placeholderColor: c().faint,
                  }}
                />
                <View style={{ ...row, justifyContent: "space-between" }}>
                  <NextText variant="caption" tone="muted">
                    {`${text("nextWakeExecutorHint")} ${assigneeName()}`}
                  </NextText>
                  <View
                    testID="next-task-detail-send-btn"
                    role="button"
                    accessibilityLabel={text("nextSend")}
                    onPress={() => void postComment()}
                    hoverStyle={{ opacity: opacity.hover }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.sm,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      backgroundColor: c().button,
                      boxShadow: [...shadowSet().primary],
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="send" sm tone="buttonInk" />
                    <NextText
                      variant="caption"
                      tone="buttonInk"
                      weight={weight.strong}
                    >
                      {text("nextSend")}
                    </NextText>
                  </View>
                </View>
              </View>
            </View>
          </View>
        );
      }}
    </If>
  );
}
