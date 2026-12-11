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
import { openArtifactInBrowser } from "../../../shared/preview-url";
import {
  activeExternalWait,
  ALL_TASK_STATUSES,
  externalWaitPhase,
  extractActivityArtifactRef,
  isQuietCommentActivity,
  isWatchActive,
  taskBlockReason,
  taskRunTag,
  watchFutureTime,
} from "../../../shared/task-facts";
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
  ArtifactPreviewModal,
  KubaiIcon,
  NextMarkdown,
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
    case "archived":
      return `${actorName} archived task`;
    case "unarchived":
      return `${actorName} restored task`;
    default:
      return `${actorName} · ${ev.kind}`;
  }
}

/**
 * Right Task Detail pane matching concept v73:
 * - Chat-like thread with zero horizontal dividers
 * - Quiet 1-line summary (inline status picker across all 7 statuses + executor + live run state)
 * - Direct `打开` button (jumps to group chat + docked task sidebar)
 * - `详情` button (opens 560px progressive-disclosure Task Detail modal)
 * - Markdown rendering via `NextMarkdown`, clickable artifact previews, active external wait status,
 *   inline title/description editing, and `仅记录不唤醒` (`wake: false`) comment toggle.
 */
export function NextTaskDetailPane(props: {
  taskId: string;
  isBoard: boolean;
  onClose: () => void;
  onOpenInChat: (conversationId: string | null, taskId: string) => void;
  onOpenModal: () => void;
  onSelectTask?: (id: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();

  const statusPickerOpen = signal(false);
  const editingTitle = signal(false);
  const titleDraft = signal("");
  const editingDesc = signal(false);
  const descDraft = signal("");
  const commentText = signal("");
  const noteOnly = signal(false);
  const sending = signal(false);
  const previewArtifact = signal<
    { id: string; title: string; version?: number } | undefined
  >(undefined);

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

  async function saveTitle() {
    const next = titleDraft().trim();
    editingTitle.set(false);
    if (!next || next === task()?.title) return;
    await host.action(() =>
      host.optimistic(props.taskId, { title: next }, () =>
        host.call("tasks", "update", {
          taskId: props.taskId,
          title: next,
        }),
      ),
    );
  }

  async function saveDescription() {
    const next = descDraft().trim();
    editingDesc.set(false);
    if (next === (detail()?.description ?? "").trim()) return;
    await host.action(() =>
      host.call("tasks", "update", {
        taskId: props.taskId,
        description: next,
      }),
    );
  }

  async function cancelWatch() {
    await host.action(() =>
      host.call("tasks", "cancelWatch", { taskId: props.taskId }),
    );
  }

  async function restoreArchived() {
    await host.action(() =>
      host.optimistic(props.taskId, { archivedAt: null }, () =>
        host.call("tasks", "unarchive", { taskId: props.taskId }),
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
        ...(noteOnly() ? { wake: false } : {}),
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
        const blockError = () => taskBlockReason(item(), detail());
        const watch = () => detail()?.watchDetail ?? activeExternalWait(item());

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
                <If
                  when={editingTitle()}
                  else={
                    <View
                      role="button"
                      accessibilityLabel={text("nextEdit")}
                      onPress={() => {
                        titleDraft.set(item().title);
                        editingTitle.set(true);
                      }}
                      style={{ flex: 1, minWidth: 0, cursor: "pointer" }}
                    >
                      <NextText
                        variant="small"
                        weight={weight.strong}
                        lines={1}
                        style={{ flex: 1, minWidth: 0 }}
                      >
                        {item().title}
                      </NextText>
                    </View>
                  }
                >
                  <Input
                    testID="next-task-pane-title-input"
                    value={titleDraft()}
                    onChange={({ value }) => titleDraft.set(value)}
                    onSubmit={() => void saveTitle()}
                    onBlur={() => void saveTitle()}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      height: control.sm,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      backgroundColor: nextElevation(c()).input,
                      fontFamily: fontFamily(fonts().interface, nextSansFont),
                      fontSize: composerFontSize,
                      color: c().ink,
                    }}
                  />
                </If>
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

              <If when={item().archivedAt}>
                <View
                  role="button"
                  onPress={() => void restoreArchived()}
                  hoverStyle={{ backgroundColor: c().selected }}
                  style={{
                    paddingVertical: space[1],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    ...nextElevation(c()).surfaceStyle,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" tone="mutedInk">
                    {text("nextRestore")}
                  </NextText>
                </View>
              </If>
            </View>

            {/* Inline Status Picker (all 7 statuses) */}
            <If when={statusPickerOpen()}>
              <View
                testID="next-task-pane-status-picker"
                style={{
                  ...row,
                  flexWrap: "wrap",
                  gap: space[4],
                  marginHorizontal: space[16],
                  marginBottom: space[8],
                  padding: space[8],
                  borderRadius: radius.md,
                  ...nextElevation(c()).surfaceStyle,
                  flexShrink: 0,
                }}
              >
                <Each of={ALL_TASK_STATUSES}>
                  {(st) => (
                    <View
                      testID={`next-pane-status-${st()}`}
                      role="button"
                      onPress={() => void updateStatus(st())}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      style={{
                        paddingVertical: space[2],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        ...(item().status === st()
                          ? nextElevation(c()).cardStyle
                          : { backgroundColor: "transparent" }),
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
                {/* Blocked alert */}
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

                {/* Active External Wait status */}
                <If when={watch()}>
                  {(w) => (
                    <View
                      testID="next-task-pane-external-wait"
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[8],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.lg,
                        backgroundColor: c().warningFill,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <NextText
                          variant="caption"
                          tone="warningInk"
                          weight={weight.strong}
                        >
                          {`${text("nextExternalWait")} · ${externalWaitPhase(w())}`}
                        </NextText>
                        <NextText variant="caption" tone="warningInk">
                          {w().summary}
                        </NextText>
                        <NextText variant="caption" tone="muted" mono>
                          {`${text("nextNextCheck")}: ${watchFutureTime(w().nextCheckAt)} · ${text("nextExpires")}: ${watchFutureTime(w().expiresAt, true)}`}
                        </NextText>
                      </View>
                      <If when={isWatchActive(w())}>
                        <View
                          testID="next-pane-cancel-watch-btn"
                          role="button"
                          onPress={() => void cancelWatch()}
                          hoverStyle={{ opacity: opacity.hover }}
                          style={{
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            boxShadow: [...shadowSet().btn],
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
                      </If>
                    </View>
                  )}
                </If>

                {/* Description box (Markdown + inline edit) */}
                <If when={detail()?.description?.trim() || editingDesc()}>
                  <View
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      ...nextElevation(c()).surfaceStyle,
                      gap: space[4],
                    }}
                  >
                    <If
                      when={editingDesc()}
                      else={
                        <View
                          role="button"
                          onPress={() => {
                            descDraft.set(detail()?.description ?? "");
                            editingDesc.set(true);
                          }}
                          style={{ cursor: "pointer" }}
                        >
                          <NextMarkdown
                            text={{ text: detail()?.description ?? "" }}
                            variant="small"
                            selectable
                          />
                        </View>
                      }
                    >
                      <View style={{ gap: space[8] }}>
                        <Input
                          testID="next-task-pane-desc-input"
                          value={descDraft()}
                          onChange={({ value }) => descDraft.set(value)}
                          multiline
                          style={{
                            minHeight: composerDockPadding,
                            padding: space[8],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            fontFamily: fontFamily(
                              fonts().interface,
                              nextSansFont,
                            ),
                            fontSize: composerFontSize,
                            color: c().ink,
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
                            style={{
                              paddingVertical: space[4],
                              paddingHorizontal: space[8],
                              cursor: "pointer",
                            }}
                          >
                            <NextText variant="caption" tone="mutedInk">
                              {text("nextCancel")}
                            </NextText>
                          </View>
                          <View
                            role="button"
                            onPress={() => void saveDescription()}
                            style={{
                              paddingVertical: space[4],
                              paddingHorizontal: space[8],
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
                </If>

                {/* Activity Timeline */}
                <Each of={activity()} key={(ev) => ev.id}>
                  {(ev) => {
                    const isComment = () => ev().kind === "comment";
                    const isUser = () =>
                      isComment() && ev().actor.kind === "user";
                    const isQuiet = () => isQuietCommentActivity(ev());
                    const artRef = () => extractActivityArtifactRef(ev());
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
                          <If
                            when={artRef()}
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
                            {(art) => (
                              <View
                                testID={`next-task-artifact-${art().artifactId}`}
                                role="button"
                                onPress={() =>
                                  previewArtifact.set({
                                    id: art().artifactId,
                                    title: art().title,
                                    version: art().version,
                                  })
                                }
                                onContextMenu={() =>
                                  void host.action(() =>
                                    openArtifactInBrowser(
                                      host,
                                      art().artifactId,
                                      art().version,
                                    ),
                                  )
                                }
                                hoverStyle={{
                                  backgroundColor: c().selectedSoft,
                                }}
                                focusVisibleStyle={focusRing(c())}
                                style={{
                                  ...row,
                                  justifyContent: "space-between",
                                  gap: space[8],
                                  paddingVertical: space[8],
                                  paddingHorizontal: space[12],
                                  borderRadius: radius.lg,
                                  ...nextElevation(c()).surfaceStyle,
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
                                    variant="small"
                                    weight={weight.medium}
                                    lines={1}
                                    style={{ flex: 1 }}
                                  >
                                    {art().title}
                                  </NextText>
                                </View>
                                <If when={art().version !== undefined}>
                                  <NextText variant="caption" tone="muted" mono>
                                    {`v${art().version}`}
                                  </NextText>
                                </If>
                              </View>
                            )}
                          </If>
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
                                  <If when={isQuiet()}>
                                    <View
                                      style={{
                                        paddingVertical: space[1],
                                        paddingHorizontal: space[4],
                                        borderRadius: radius.sm,
                                        ...nextElevation(c()).surfaceStyle,
                                      }}
                                    >
                                      <NextText variant="caption" tone="muted">
                                        {text("nextNoteOnlyShort")}
                                      </NextText>
                                    </View>
                                  </If>
                                </View>
                                <NextText variant="caption" tone="faint" mono>
                                  {relativeTime(ev().createdAt)}
                                </NextText>
                              </View>
                              <NextMarkdown
                                text={{ text: ev().body ?? "" }}
                                variant="small"
                                selectable
                              />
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
                                ...nextElevation(c()).surfaceStyle,
                                gap: space[4],
                              }}
                            >
                              <NextMarkdown
                                text={{ text: ev().body ?? "" }}
                                variant="small"
                                selectable
                              />
                              <If when={isQuiet()}>
                                <NextText variant="caption" tone="faint">
                                  {text("nextNoteOnlyShort")}
                                </NextText>
                              </If>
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
                  ...nextElevation(c()).popoverStyle,
                  borderRadius: radius.lg,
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
                    {noteOnly()
                      ? text("nextNoteOnlyHint")
                      : `${text("nextWakeExecutorHint")} ${assigneeName()}`}
                  </NextText>
                  <View style={{ ...row, gap: space[4] }}>
                    <View
                      testID="next-task-detail-note-only-btn"
                      role="button"
                      accessibilityLabel={text("nextNoteOnly")}
                      accessibilityState={{ checked: noteOnly() }}
                      onPress={() => noteOnly.set(!noteOnly())}
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.sm,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        backgroundColor: noteOnly()
                          ? c().selected
                          : "transparent",
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone={noteOnly() ? "ink" : "muted"}
                        weight={noteOnly() ? weight.medium : weight.regular}
                      >
                        {text("nextNoteOnly")}
                      </NextText>
                    </View>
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

            <If when={previewArtifact()}>
              {(art) => (
                <ArtifactPreviewModal
                  artifact={art()}
                  version={art().version}
                  onClose={() => previewArtifact.set(undefined)}
                />
              )}
            </If>
          </View>
        );
      }}
    </If>
  );
}
