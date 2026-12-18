import type { BoardTaskStatus, TaskRunView } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { useMutation } from "tanstack-query-nsh";
import { tasksApi } from "../../../api/domains/tasks";
import { useTransport } from "../../../api/transport";
import { useSubscription } from "../../../api/use-subscription";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { taskExecutorId, taskStatusLabel } from "../../../shared/chat-helpers";
import { resolveAgentAvatarSeed } from "../../../shared/etavatar";
import {
  activeExternalWait,
  externalWaitPhase,
  isWatchActive,
  taskBlockReason,
  taskRunTag,
  watchFutureTime,
} from "../../../shared/task-facts";
import { confirmNextTaskMove } from "../../../shared/task-run-confirm";
import { nextTaskRunAt } from "../../../shared/task-runs";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  nextElevation,
  nextSansFont,
  nextShadowFor,
  row,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  layer,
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
  NextScroll,
  NextStatusBanner,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";
import { NextProcessModal } from "../chat/process-modal";
import { NextTaskCommentBox } from "./task-comment-box";
import { NextTaskQuestions } from "./task-questions";
import { NextTaskReturnModal } from "./task-return-modal";
import {
  NextTaskBackgroundList,
  NextTaskLiveRunStrip,
} from "./task-run-process";
import { NextTaskStatusPicker } from "./task-status-picker";
import { NextTaskTimeline } from "./task-thread";
import {
  createTaskThreadScroll,
  taskAnchorMessageId,
  taskLinkedConversationId,
  TaskScrollJumpPill,
} from "./task-thread-scroll";
import { NextTaskUsageSection } from "./task-usage-section";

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
  phone?: boolean;
  onClose: () => void;
  onOpenInChat: (
    conversationId: string | null,
    taskId: string,
    focus?: { messageId?: string; seq?: number; cardKey?: string },
  ) => void;
  onOpenModal: () => void;
  onSelectTask?: (id: string) => void;
}) {
  const host = useHost();
  const transport = useTransport();
  const c = colors();
  const fonts = Fonts();
  const text = useText();

  const editingTitle = signal(false);
  const titleDraft = signal("");
  const editingDesc = signal(false);
  const descDraft = signal("");
  const returning = signal(false);
  const previewArtifact = signal<
    { id: string; title: string; version?: number } | undefined
  >(undefined);
  const inspectingRun = signal<TaskRunView | undefined>(undefined);

  const taskLoad = useSubscription(() =>
    tasksApi.subscriptions.detail(props.taskId),
  );
  const detail = () => taskLoad.data()?.detail;
  const summary = () => host.tasks().find((t) => t.id === props.taskId);
  const task = () => detail() ?? summary();
  const activity = () => taskLoad.data()?.activity ?? [];

  const scroll = createTaskThreadScroll({
    taskId: () => props.taskId,
    hasComments: () =>
      (detail()?.comments ?? summary()?.comments ?? 0) > 0 ||
      activity().some((entry) => entry.kind === "comment"),
    activityCount: () => activity().length,
  });

  const updateMutation = useMutation(() =>
    tasksApi.mutations.update(transport),
  );
  const cancelWatchMutation = useMutation(() =>
    tasksApi.mutations.cancelWatch(transport),
  );
  const unarchiveMutation = useMutation(() =>
    tasksApi.mutations.unarchive(transport),
  );

  const shadowSet = () => nextShadowFor(c());

  /** Why the last status change failed, said under the status until the menu opens again. */
  const statusError = signal("");
  /** The status a failed change was going to; Retry posts it again. */
  let lastStatusTarget: BoardTaskStatus | undefined;

  /**
   * Moves the status ahead of the host: every place that shows the task shows it at once. If the
   * host refuses it, the old status comes back and why is said under the status, where a Retry
   * posts the same move again.
   */
  async function updateStatus(nextStatus: BoardTaskStatus) {
    const currentTask = task();
    if (!currentTask || currentTask.status === nextStatus) return;
    const execId = taskExecutorId(currentTask);
    const executorName = execId
      ? (host.agent(execId)?.name ?? execId)
      : uiText("theExecutor");
    const res = await confirmNextTaskMove({
      host,
      task: currentTask,
      targetStatus: nextStatus,
      targetStatusLabel: taskStatusLabel(nextStatus),
      executorName,
    });
    if (!res.confirmed) return;
    lastStatusTarget = nextStatus;
    statusError.set("");
    try {
      await host.action(() =>
        host.optimistic(props.taskId, { status: nextStatus }, () =>
          host.call("tasks", "update", {
            taskId: props.taskId,
            status: nextStatus,
            ...res.choices,
          }),
        ),
      );
    } catch (problem) {
      statusError.set(
        uiText("statusChangeFailed", {
          message: problem instanceof Error ? problem.message : String(problem),
        }),
      );
    }
  }

  function retryStatus() {
    if (lastStatusTarget) void updateStatus(lastStatusTarget);
  }

  function saveTitle() {
    const next = titleDraft().trim();
    editingTitle.set(false);
    if (!next || next === task()?.title) return;
    updateMutation.mutate({ taskId: props.taskId, title: next });
  }

  function saveDescription() {
    const next = descDraft().trim();
    editingDesc.set(false);
    if (next === (detail()?.description ?? "").trim()) return;
    updateMutation.mutate({ taskId: props.taskId, description: next });
  }

  function cancelWatch() {
    cancelWatchMutation.mutate({ taskId: props.taskId });
  }

  function restoreArchived() {
    unarchiveMutation.mutate({ taskId: props.taskId });
  }

  return (
    <If
      when={taskLoad.status() === "ready" ? detail() : undefined}
      else={
        <View
          testID="next-task-detail-pane"
          style={{
            width: props.phone ? undefined : detailPaneWidth,
            flex: props.phone ? 1 : undefined,
            flexShrink: props.phone ? undefined : 0,
            minHeight: 0,
            backgroundColor: nextElevation(c()).card,
            borderLeftWidth: props.phone ? 0 : border.hair,
            borderColor: nextElevation(c()).isDark
              ? nextElevation(c()).cardBorder
              : c().border,
            boxShadow:
              !props.phone && props.isBoard ? [...shadowSet().boardDetail] : [],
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
        const linkedConvId = () =>
          taskLinkedConversationId({
            conversationId: item().conversationId,
            originConversationId: item().originConversationId,
          });
        const linkedGroupName = () => {
          const cid = linkedConvId();
          return cid ? host.conversation(cid)?.name : undefined;
        };
        const anchorMsgId = () => taskAnchorMessageId(item(), activity());
        const openInLinkedChat = () => {
          const cid = linkedConvId();
          if (!cid) return;
          const msgId = anchorMsgId();
          props.onOpenInChat(
            cid,
            item().id,
            msgId ? { messageId: msgId } : undefined,
          );
        };

        return (
          <View
            testID="next-task-detail-pane"
            style={{
              width: props.phone ? undefined : detailPaneWidth,
              flex: props.phone ? 1 : undefined,
              flexShrink: props.phone ? undefined : 0,
              backgroundColor: nextElevation(c()).card,
              borderLeftWidth: props.phone ? 0 : border.hair,
              borderColor: nextElevation(c()).isDark
                ? nextElevation(c()).cardBorder
                : c().border,
              boxShadow:
                !props.phone && props.isBoard
                  ? [...shadowSet().boardDetail]
                  : [],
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
                borderBottomWidth: border.hair,
                borderColor: scroll.condensed() ? c().border : "transparent",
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
                  style={{ flexShrink: 0 }}
                >
                  {`#${item().number}`}
                </NextText>
                <If
                  when={editingTitle()}
                  else={
                    <View
                      testID={
                        scroll.condensed()
                          ? "next-task-detail-condensed-title"
                          : undefined
                      }
                      role="button"
                      accessibilityLabel={
                        scroll.condensed()
                          ? uiText("scrollToTop")
                          : text("nextEdit")
                      }
                      onPress={() => {
                        if (scroll.condensed()) {
                          scroll.scrollToTop();
                          return;
                        }
                        titleDraft.set(item().title);
                        editingTitle.set(true);
                      }}
                      hoverStyle={
                        scroll.condensed()
                          ? { backgroundColor: c().selectedSoft }
                          : undefined
                      }
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        borderRadius: radius.sm,
                        cursor: "pointer",
                      }}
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
                    testID="next-task-detail-return-btn"
                    role="button"
                    accessibilityLabel={uiText("sendBack")}
                    onPress={() => returning.set(true)}
                    hoverStyle={{ backgroundColor: c().selectedSoft }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      height: control.sm,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      ...nextElevation(c()).cardStyle,
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="caption" weight={weight.medium}>
                      {uiText("sendBack")}
                    </NextText>
                  </View>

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

                <If when={linkedConvId()}>
                  <View
                    testID="next-task-detail-open-btn"
                    role="button"
                    accessibilityLabel={text("nextOpen")}
                    onPress={openInLinkedChat}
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
                </If>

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
              <If when={linkedGroupName()}>
                {(groupName) => (
                  <>
                    <View
                      testID="next-task-detail-channel-link"
                      role="button"
                      accessibilityLabel={`#${groupName()}`}
                      onPress={openInLinkedChat}
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[2],
                        paddingVertical: space[1],
                        paddingHorizontal: space[4],
                        marginLeft: -space[4],
                        borderRadius: radius.sm,
                        flexShrink: 1,
                        minWidth: 0,
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="mutedInk"
                        weight={weight.medium}
                        mono
                        lines={1}
                      >
                        {`#${groupName()}`}
                      </NextText>
                      <NextText variant="caption" tone="faint" mono>
                        ›
                      </NextText>
                    </View>
                    <NextText variant="caption" tone="faint">
                      ·
                    </NextText>
                  </>
                )}
              </If>

              <NextTaskStatusPicker
                status={item().status}
                onSelectStatus={updateStatus}
                buttonTestID="next-task-detail-status-btn"
                popoverTestID="next-task-pane-status-picker"
                optionTestIdPrefix="next-pane-status-"
                variant="inline"
                waitingCount={detail()?.dependents?.length ?? 0}
                errorText={statusError() || undefined}
                onRetry={retryStatus}
              />

              <NextText variant="caption" tone="faint">
                ·
              </NextText>

              <View style={{ ...row, gap: space[4] }}>
                <If when={execId()}>
                  {(aid) => (
                    <WinkfoldAvatar
                      id={aid()}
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
              testID="next-task-detail-scroll"
              ref={scroll.ref}
              onScroll={scroll.onScroll}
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
                  <NextStatusBanner
                    testID="next-task-pane-blocked"
                    tone="danger"
                    indicator="dot"
                    compact
                    lead={text("nextBlocked")}
                    message={blockError()}
                  />
                </If>

                {/* Active External Wait status */}
                <If when={watch()}>
                  {(w) => (
                    <NextStatusBanner
                      testID="next-task-pane-external-wait"
                      tone="warning"
                      indicator="dot"
                      compact
                      title={`${text("nextExternalWait")} · ${externalWaitPhase(w())}`}
                      trailing={
                        isWatchActive(w()) ? (
                          <View
                            testID="next-pane-cancel-watch-btn"
                            role="button"
                            onPress={() => void cancelWatch()}
                            hoverStyle={{
                              backgroundColor: nextElevation(c()).cardHover,
                            }}
                            style={{
                              paddingVertical: space[4],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              ...nextElevation(c()).cardStyle,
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
                        ) : undefined
                      }
                    >
                      <NextText variant="caption" tone="ink">
                        {w().summary}
                      </NextText>
                      <NextText variant="caption" tone="faint" mono>
                        {`${text("nextNextCheck")}: ${watchFutureTime(w().nextCheckAt)} · ${text("nextExpires")}: ${watchFutureTime(w().expiresAt, true)}`}
                      </NextText>
                    </NextStatusBanner>
                  )}
                </If>

                {/* Description box (Markdown + inline edit) */}
                <If when={detail()?.description?.trim() || editingDesc()}>
                  <View
                    onLayout={scroll.onHeaderLayout}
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
                  fallbackSeed={resolveAgentAvatarSeed(host, execId())}
                  onSelectTask={props.onSelectTask}
                  onPreviewArtifact={(art) => previewArtifact.set(art)}
                  onInspectRun={(run) => inspectingRun.set(run)}
                />

                {/* Background Processes */}
                <NextTaskBackgroundList task={item()} />

                {/* Token & Run Usage */}
                <NextTaskUsageSection
                  taskId={props.taskId}
                  childCount={detail()?.children?.length ?? 0}
                  taskRuns={item().runs}
                  defaultOpen={false}
                />

                {/* Inline Task Questions */}
                <If when={item().runs.length}>
                  <NextTaskQuestions runs={item().runs} />
                </If>
              </View>
            </NextScroll>

            {/* Floating "↓ N new updates" Jump Pill */}
            <TaskScrollJumpPill
              count={scroll.unseenCount()}
              onJump={scroll.jumpToLatest}
              testID="next-task-pane-jump-latest"
            />

            {/* Pinned Live-Run Strip + Bottom Composer */}
            <View
              style={{
                flexShrink: 0,
                backgroundColor: nextElevation(c()).card,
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

            <If when={previewArtifact()}>
              {(art) => (
                <ArtifactPreviewModal
                  artifact={art()}
                  version={art().version}
                  onClose={() => previewArtifact.set(undefined)}
                />
              )}
            </If>

            <NextTaskReturnModal
              task={item()}
              open={returning()}
              onClose={() => returning.set(false)}
            />
          </View>
        );
      }}
    </If>
  );
}
