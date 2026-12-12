import type {
  BoardTaskDetail,
  BoardTaskStatus,
  MessageView,
  TaskActivityView,
  TaskRunView,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { taskExecutorId, taskStatusLabel } from "../../../shared/chat-helpers";
import {
  activeExternalWait,
  ALL_TASK_STATUSES,
  externalWaitPhase,
  isWatchActive,
  taskBlockReason,
  taskRunTag,
  watchFutureTime,
} from "../../../shared/task-facts";
import { activeTaskRun } from "../../../shared/task-runs";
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
  NextDetailSkeleton,
  NextEmptyState,
  NextMarkdown,
  NextPopover,
  NextScroll,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";
import { NextProcessModal } from "../chat/process-modal";
import { NextTaskCommentBox } from "./task-comment-box";
import { NextTaskQuestions } from "./task-questions";
import {
  NextTaskBackgroundList,
  NextTaskLiveRunStrip,
} from "./task-run-process";
import { NextTaskTimeline } from "./task-thread";

const detailPaneWidth = 440;
const detailHeadHeight = 44;
const composerDockPadding = 128;
// design-value: concept v73 task composer font size is 13px
const composerFontSize = 13;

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
  const previewArtifact = signal<
    { id: string; title: string; version?: number } | undefined
  >(undefined);
  const inspectingRun = signal<TaskRunView | undefined>(undefined);

  const target = () => `tasks.${props.taskId}`;
  follow(target);

  const detail = () =>
    host.section<BoardTaskDetail>(target(), "task") ??
    host.section<BoardTaskDetail>(target(), "detail");
  const summary = () => host.tasks().find((t) => t.id === props.taskId);
  const task = () => detail() ?? summary();
  const taskLoad = useLoadState({
    targets: () => [target()],
    ready: () => Boolean(detail()),
  });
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

  return (
    <If
      when={taskLoad.status() === "ready" ? detail() : undefined}
      else={
        <View
          testID="next-task-detail-pane"
          style={{
            width: detailPaneWidth,
            flexShrink: 0,
            minHeight: 0,
            backgroundColor: c().canvas,
            borderLeftWidth: border.hair,
            borderColor: c().border,
            boxShadow: props.isBoard ? [...shadowSet().boardDetail] : [],
          }}
        >
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              height: detailHeadHeight,
              paddingLeft: space[16],
              paddingRight: space[12],
              flexShrink: 0,
            }}
          >
            <View style={{ ...row, gap: space[8], minWidth: 0, flex: 1 }}>
              <If when={summary()}>
                {(sum) => (
                  <>
                    <TaskGlyph status={sum().status} />
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                      mono
                    >
                      {`#${sum().number}`}
                    </NextText>
                  </>
                )}
              </If>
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
          <View style={grow}>
            <NextEmptyState
              testID="next-task-detail-empty"
              size="page"
              width="narrow"
              load={taskLoad}
              loading={<NextDetailSkeleton label={uiText("loadingTask")} />}
              empty={{ title: uiText("loadFailedMissing") }}
            />
          </View>
        </View>
      }
    >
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
              <NextPopover
                open={statusPickerOpen()}
                onOpenChange={statusPickerOpen.set}
                popupStyle={{ padding: space[4] }}
                trigger={
                  <View
                    testID="next-task-detail-status-btn"
                    role="button"
                    accessibilityLabel={taskStatusLabel(item().status)}
                    accessibilityState={{ expanded: statusPickerOpen() }}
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
                }
              >
                <View
                  testID="next-task-pane-status-picker"
                  style={{ gap: space[2] }}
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
                        <If when={item().status === st()}>
                          <KubaiIcon name="check" sm />
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              </NextPopover>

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

            {/* Chat-like Activity Thread (zero horizontal dividers) */}
            <NextScroll
              style={{
                ...grow,
                backgroundColor: c().canvas,
                paddingHorizontal: space[16],
                paddingTop: space[4],
                paddingBottom: space[12],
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

                {/* Unified Event Timeline */}
                <NextTaskTimeline
                  entries={activity()}
                  runs={detail()?.runs ?? []}
                  createdBy={item().createdBy}
                  fallbackSeed={execId() ?? "agent"}
                  onSelectTask={props.onSelectTask}
                  onPreviewArtifact={(art) => previewArtifact.set(art)}
                  onInspectRun={(run) => inspectingRun.set(run)}
                />

                {/* Background Processes */}
                <NextTaskBackgroundList task={item()} />

                {/* Inline Task Questions */}
                <If when={item().runs.length}>
                  <NextTaskQuestions runs={item().runs} />
                </If>
              </View>
            </NextScroll>

            {/* Pinned Live-Run Strip + Bottom Composer */}
            <View
              style={{
                flexShrink: 0,
                backgroundColor: c().canvas,
                paddingTop: space[4],
              }}
            >
              <NextTaskLiveRunStrip
                task={item()}
                executorName={assigneeName()}
              />
              <View
                style={{
                  paddingTop: space[4],
                  paddingHorizontal: space[12],
                  paddingBottom: space[12],
                }}
              >
                <NextTaskCommentBox
                  taskId={props.taskId}
                  task={item()}
                  activity={activity()}
                  assigneeName={assigneeName()}
                />
              </View>
            </View>

            <If when={inspectingRun()}>
              {(run) => {
                const aid =
                  run().agentId ??
                  item().assigneeAgentId ??
                  item().createdBy.agentId ??
                  "agent";
                const senderName =
                  run().agentId === null
                    ? assigneeName()
                    : (host.agent(run().agentId)?.name ?? text("nextExecutor"));
                const syntheticReply = {
                  id: `task-run-${run().id}`,
                  conversationId: item().conversationId ?? "",
                  sender: { kind: "agent", agentId: aid },
                  text: "",
                  status: activeTaskRun(run())
                    ? "streaming"
                    : run().status === "failed"
                      ? "failed"
                      : "sent",
                  createdAt: run().startedAt ?? Date.now(),
                  data: {},
                } as unknown as MessageView;
                return (
                  <NextProcessModal
                    reply={syntheticReply}
                    session={run().sessionId}
                    senderName={senderName}
                    avatarSeed={aid}
                    onClose={() => inspectingRun.set(undefined)}
                  />
                );
              }}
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
          </View>
        );
      }}
    </If>
  );
}
