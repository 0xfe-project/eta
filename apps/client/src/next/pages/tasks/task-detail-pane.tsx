import type { BoardTaskStatus, TaskRunView } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import { openUrl, signal, View } from "nsh";
import { Input } from "nsh/base";
import { useMutation } from "tanstack-query-nsh";
import { tasksApi } from "../../../api/domains/tasks";
import { useTransport } from "../../../api/transport";
import { useSubmit } from "../../../api/use-submit";
import { useSubscription } from "../../../api/use-subscription";
import { TaskChangesButton } from "../../../app/task-changes";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { taskFaceState } from "../../../shared/avatar-state";
import { taskExecutorId, taskStatusLabel } from "../../../shared/chat-helpers";
import { resolveAgentAvatarSeed } from "../../../shared/etavatar";
import {
  extractTaskPulls,
  extractTaskSummaryComment,
  formatPrShortRef,
} from "../../../shared/inbox-items";
import { buildTaskSharePayload } from "../../../shared/share-format";
import { showShare, useShareAvailable } from "../../../shared/system-share";
import {
  activeExternalWait,
  failedRunAgentId,
  followsSubtasks,
  taskBlockReason,
  taskRunTag,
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
import { NextExternalWaitCard } from "./external-wait-card";
import { NextTaskCommentBox } from "./task-comment-box";
import { NextTaskQuestions } from "./task-questions";
import { NextTaskReturnModal } from "./task-return-modal";
import {
  NextTaskBackgroundList,
  NextTaskLiveRunStrip,
} from "./task-run-process";
import { NextTaskSourceButton } from "./task-source-button";
import { NextTaskStatusPicker } from "./task-status-picker";
import { NextTaskTimeline } from "./task-thread";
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
  onOpenInChat: (conversationId: string | null, taskId: string) => void;
  onOpenModal: () => void;
  onSelectTask?: (id: string) => void;
}) {
  const host = useHost();
  const transport = useTransport();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const canShare = useShareAvailable();
  let shareBtnRef: ViewRef | undefined;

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

  const updateMutation = useMutation(() =>
    tasksApi.mutations.update(transport),
  );
  const cancelWatchMutation = useMutation(() =>
    tasksApi.mutations.cancelWatch(transport),
  );
  const unarchiveMutation = useMutation(() =>
    tasksApi.mutations.unarchive(transport),
  );

  const move = useSubmit(tasksApi.mutations.update, {
    errorPolicy: "banner",
    lock: "open",
  });

  const shadowSet = () => nextShadowFor(c());

  /**
   * Moves the status ahead of the host: every place that shows the task shows it at once, and the
   * old status comes back if the host refuses it.
   */
  async function updateStatus(nextStatus: BoardTaskStatus) {
    const currentTask = task();
    if (!currentTask || currentTask.status === nextStatus) return;
    const execId = taskExecutorId(currentTask);
    const executorName = execId
      ? (host.agent(execId)?.name ?? uiText("taskDeletedAgent"))
      : uiText("theExecutor");
    const res = await confirmNextTaskMove({
      host,
      task: currentTask,
      targetStatus: nextStatus,
      targetStatusLabel: taskStatusLabel(nextStatus),
      executorName,
    });
    if (!res.confirmed) return;
    await move.run({
      taskId: props.taskId,
      status: nextStatus,
      ...res.choices,
    });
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
              activeStyle={{
                backgroundColor: c().selected,
                opacity: opacity.hover,
              }}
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
            ? (host.agent(execId())?.name ?? uiText("taskDeletedAgent"))
            : text("nextUnassigned");
        /** The agent whose run failed, when one did: a failure reads as its runner's. */
        const failedByName = () => {
          const id = failedRunAgentId(item(), detail());
          return id === null
            ? undefined
            : (host.agent(id)?.name ?? uiText("taskDeletedAgent"));
        };
        const runTag = () => taskRunTag(item(), Date.now(), failedByName());
        const blockError = () => taskBlockReason(item(), detail());
        const blockedLead = () => {
          const name = failedByName();
          return name ? uiText("taskBlockedBy", { name }) : text("nextBlocked");
        };
        const watch = () => detail()?.watchDetail ?? activeExternalWait(item());
        const taskSummary = () => extractTaskSummaryComment(activity(), item());
        const pullGroups = () => {
          const summaryId = taskSummary()?.id;
          const otherComments = activity()
            .filter((ev) => ev.kind === "comment" && ev.id !== summaryId)
            .map((ev) => ev.body);
          return extractTaskPulls({
            detail: item(),
            summary: taskSummary()?.body,
            description: item().description,
            comments: otherComments,
          });
        };
        const deliverables = () => pullGroups().deliverables;
        const primaryRepo = () => deliverables()[0]?.repo;

        return (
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
                    autoFocus
                    accessibilityLabel={uiText("taskTitle")}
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
                      placeholderColor: c().faint,
                      caretColor: c().ink,
                    }}
                  />
                </If>
              </View>

              <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                <If
                  when={
                    item().status === "in_review" && !followsSubtasks(item())
                  }
                >
                  <View
                    testID="next-task-detail-return-btn"
                    role="button"
                    accessibilityLabel={uiText("sendBack")}
                    onPress={() => returning.set(true)}
                    hoverStyle={{ backgroundColor: c().selectedSoft }}
                    activeStyle={{
                      backgroundColor: c().selected,
                      opacity: opacity.hover,
                    }}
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
                    activeStyle={{ opacity: opacity.muted }}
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

                <If when={canShare()}>
                  <View
                    ref={(node) => {
                      shareBtnRef = node;
                    }}
                    testID="next-task-detail-share-btn"
                    role="button"
                    accessibilityLabel={uiText("shareTask")}
                    onPress={() =>
                      void showShare({
                        ...buildTaskSharePayload({
                          number: item().number,
                          title: item().title,
                          statusLabel: taskStatusLabel(item().status),
                          summary: taskSummary()?.body,
                          description: item().description,
                          primaryPrUrl: deliverables()[0]?.url,
                        }),
                        anchor: shareBtnRef,
                      }).catch(() => undefined)
                    }
                    hoverStyle={{ backgroundColor: c().selectedSoft }}
                    activeStyle={{
                      backgroundColor: c().selected,
                      opacity: opacity.hover,
                    }}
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
                    <KubaiIcon name="share" sm />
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
                  activeStyle={{
                    backgroundColor: c().selected,
                    opacity: opacity.hover,
                  }}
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
                  activeStyle={{
                    backgroundColor: c().selected,
                    opacity: opacity.hover,
                  }}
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
                  activeStyle={{
                    backgroundColor: c().selected,
                    opacity: opacity.hover,
                  }}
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

            {/* Status, executor and source */}
            <View
              style={{
                ...row,
                gap: space[8],
                paddingHorizontal: space[16],
                paddingBottom: space[8],
                flexShrink: 0,
              }}
            >
              <NextTaskStatusPicker
                status={item().status}
                subtasks={item().subtasks}
                onSelectStatus={updateStatus}
                buttonTestID="next-task-detail-status-btn"
                popoverTestID="next-task-pane-status-picker"
                optionTestIdPrefix="next-pane-status-"
                variant="inline"
                waitingCount={detail()?.dependents?.length ?? 0}
              />

              <NextText variant="caption" tone="faint">
                ·
              </NextText>

              <View
                style={{ ...row, gap: space[4], flexShrink: 1, minWidth: 0 }}
              >
                <If when={execId()}>
                  {(aid) => (
                    <WinkfoldAvatar
                      id={aid()}
                      size={avatar.sm}
                      shape="circle"
                      state={taskFaceState(item())}
                    />
                  )}
                </If>
                <NextText
                  variant="caption"
                  tone="mutedInk"
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {assigneeName()}
                </NextText>
              </View>

              <If when={runTag()}>
                {(tag) => (
                  <>
                    <NextText
                      variant="caption"
                      tone="faint"
                      style={{ flexShrink: 0 }}
                    >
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
                      style={{ flexShrink: 0 }}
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
                  activeStyle={{
                    backgroundColor: c().selected,
                    opacity: opacity.hover,
                  }}
                  style={{
                    paddingVertical: space[1],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    ...nextElevation(c()).surfaceStyle,
                    flexShrink: 0,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" tone="mutedInk" lines={1}>
                    {text("nextRestore")}
                  </NextText>
                </View>
              </If>
              <NextTaskSourceButton taskId={item().id} />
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
                  <NextStatusBanner
                    testID="next-task-pane-blocked"
                    tone="danger"
                    indicator="dot"
                    compact
                    lead={blockedLead()}
                    message={blockError()}
                  />
                </If>

                {/* Active External Wait status */}
                <If when={watch()}>
                  {(w) => (
                    <NextExternalWaitCard
                      testID="next-task-pane-external-wait"
                      cancelTestID="next-pane-cancel-watch-btn"
                      watch={w()}
                      cancelling={cancelWatchMutation.isPending()}
                      onCancel={() => cancelWatch()}
                    />
                  )}
                </If>

                {/* Deliverable PRs */}
                <If when={deliverables().length > 0}>
                  <View
                    testID="next-task-pane-deliverables"
                    style={{ gap: space[4] }}
                  >
                    <Each
                      of={deliverables()}
                      key={(pr) => `${pr.repo}#${pr.number}`}
                    >
                      {(pr) => {
                        const shortRef = () =>
                          formatPrShortRef(pr(), primaryRepo());
                        let prShareRef: ViewRef | undefined;
                        return (
                          <View style={{ ...row, gap: space[4], minWidth: 0 }}>
                            <View
                              testID={`next-task-pane-pr-${pr().number}`}
                              role="button"
                              accessibilityLabel={
                                pr().title
                                  ? `${shortRef()} ${pr().title}`
                                  : shortRef()
                              }
                              onPress={() =>
                                void host.action(() => openUrl(pr().url))
                              }
                              hoverStyle={{ backgroundColor: c().selectedSoft }}
                              activeStyle={{
                                backgroundColor: c().selected,
                                opacity: opacity.hover,
                              }}
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                ...row,
                                flex: 1,
                                minWidth: 0,
                                gap: space[4],
                                paddingVertical: space[4],
                                paddingHorizontal: space[8],
                                borderRadius: radius.md,
                                ...nextElevation(c()).surfaceStyle,
                                cursor: "pointer",
                              }}
                            >
                              <KubaiIcon name="gitBranch" sm tone="mutedInk" />
                              <NextText
                                variant="caption"
                                tone="ink"
                                weight={weight.medium}
                                mono
                                tabular
                                style={{ flexShrink: 0 }}
                              >
                                {shortRef()}
                              </NextText>
                              <If when={pr().title}>
                                <NextText
                                  variant="caption"
                                  tone="muted"
                                  lines={1}
                                  style={{ flex: 1, minWidth: 0 }}
                                >
                                  {pr().title}
                                </NextText>
                              </If>
                            </View>
                            <If when={canShare()}>
                              <View
                                ref={(node) => {
                                  prShareRef = node;
                                }}
                                testID={`next-task-pane-pr-share-${pr().number}`}
                                role="button"
                                accessibilityLabel={uiText("sharePullRequest", {
                                  ref: shortRef(),
                                })}
                                onPress={() =>
                                  void showShare({
                                    title: pr().title
                                      ? `${shortRef()} ${pr().title}`
                                      : shortRef(),
                                    url: pr().url,
                                    anchor: prShareRef,
                                  }).catch(() => undefined)
                                }
                                hoverStyle={{ backgroundColor: c().selected }}
                                activeStyle={{
                                  backgroundColor: c().selected,
                                  opacity: opacity.hover,
                                }}
                                focusVisibleStyle={focusRing(c(), "inset")}
                                style={{
                                  width: control.sm,
                                  height: control.sm,
                                  borderRadius: radius.md,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  flexShrink: 0,
                                  cursor: "pointer",
                                }}
                              >
                                <KubaiIcon name="share" sm tone="mutedInk" />
                              </View>
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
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
                          autoFocus
                          accessibilityLabel={uiText("description")}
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
                            placeholderColor: c().faint,
                            caretColor: c().ink,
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
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            activeStyle={{
                              backgroundColor: c().selected,
                              opacity: opacity.hover,
                            }}
                            style={{
                              paddingVertical: space[4],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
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
                            hoverStyle={{ opacity: opacity.hover }}
                            activeStyle={{ opacity: opacity.muted }}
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
                  executorAgentId={execId()}
                  fallbackSeed={resolveAgentAvatarSeed(host, execId())}
                  onSelectTask={props.onSelectTask}
                  onPreviewArtifact={(art) => previewArtifact.set(art)}
                  onInspectRun={(run) => inspectingRun.set(run)}
                />

                <TaskChangesButton task={detail()} next />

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
