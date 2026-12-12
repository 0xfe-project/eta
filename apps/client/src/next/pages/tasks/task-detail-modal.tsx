import type {
  BoardTaskDetail,
  BoardTaskStatus,
  TaskRunView,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { isBrowserPickerModifier } from "../../../shared/browsers";
import { taskExecutorId, taskStatusLabel } from "../../../shared/chat-helpers";
import { openArtifactInBrowser } from "../../../shared/preview-url";
import {
  activeExternalWait,
  ALL_TASK_STATUSES,
  externalWaitPhase,
  formatTaskUsage,
  isWatchActive,
  taskBlockReason,
  taskCompactTime,
  taskRunTag,
  watchFutureTime,
} from "../../../shared/task-facts";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  isDarkCanvas,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  avatar,
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  ArtifactPreviewModal,
  KubaiIcon,
  Modal,
  NextMarkdown,
  NextPopover,
  NextScroll,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";

const modalWidth = 560;
const liveDotSize = 6;
const descriptionMinHeight = 88;
const pickerListMaxHeight = 144;
const depPickerWidth = 280;
// design-value: concept v73 form input font size 13px
const inputFontSize = 13;

function isRunActive(run: TaskRunView): boolean {
  return (
    run.status === "running" ||
    run.status === "starting" ||
    run.status === "queued"
  );
}

/**
 * 560px progressive-disclosure Task Detail Modal matching concept v73:
 * - Inline title & description editing
 * - 2-column Swiss properties grid (all 7 statuses, executor, run state, usage, subtasks, updated)
 * - Subtasks list + Add subtask action
 * - Parent / Dependencies (`ancestors`, `dependsOn` with add/remove, `dependents`) with navigation
 * - Clickable Artifacts list (opens `ArtifactPreviewModal`)
 * - External Wait (`watchDetail` / `activeWatch`) with Cancel wait
 * - Active runs (`tasks.interrupt` Stop)
 * - Blocked reason
 * - Footer: `打开`, `重跑`, `归档`/`恢复`, `删除` (with confirmation), `标为已完成`, `关闭`
 */
export function NextTaskDetailModal(props: {
  taskId: string;
  onClose: () => void;
  onOpenInChat: (conversationId: string | null, taskId: string) => void;
  onSelectTask?: (id: string) => void;
  onCreateSubtask?: (parentId: string) => void;
  onDeleted?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();

  const statusOpen = signal(false);
  const editingTitle = signal(false);
  const titleDraft = signal("");
  const editingDesc = signal(false);
  const descDraft = signal("");
  const depPickerOpen = signal(false);
  const confirmDelete = signal(false);
  const previewArtifact = signal<
    { id: string; title: string; version?: number } | undefined
  >(undefined);

  const target = () => `tasks.${props.taskId}`;
  follow(target);

  const detail = () => host.section<BoardTaskDetail>(target(), "task");
  const summary = () => host.tasks().find((t) => t.id === props.taskId);
  const task = () => detail() ?? summary();

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  async function updateStatus(nextStatus: BoardTaskStatus) {
    statusOpen.set(false);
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

  async function addDependency(dependsOnId: string) {
    depPickerOpen.set(false);
    await host.action(() =>
      host.call("tasks", "addDependency", {
        taskId: props.taskId,
        dependsOn: dependsOnId,
      }),
    );
  }

  async function removeDependency(dependsOnId: string) {
    await host.action(() =>
      host.call("tasks", "removeDependency", {
        taskId: props.taskId,
        dependsOn: dependsOnId,
      }),
    );
  }

  async function cancelWatch() {
    await host.action(() =>
      host.call("tasks", "cancelWatch", { taskId: props.taskId }),
    );
  }

  async function rerunTask() {
    await host.action(() =>
      host.call("tasks", "rerun", { taskId: props.taskId }),
    );
    props.onClose();
  }

  async function stopRun(runId: string) {
    await host.action(() =>
      host.call("tasks", "interrupt", { taskId: props.taskId, runId }),
    );
  }

  async function toggleArchive(isArchived: boolean) {
    if (isArchived) {
      await host.action(() =>
        host.optimistic(props.taskId, { archivedAt: null }, () =>
          host.call("tasks", "unarchive", { taskId: props.taskId }),
        ),
      );
      return;
    }
    await host.action(() =>
      host.optimistic(props.taskId, { archivedAt: Date.now() }, () =>
        host.call("tasks", "archive", {
          taskId: props.taskId,
          stopRuns: false,
        }),
      ),
    );
    props.onClose();
  }

  async function deleteTask() {
    const res = await host.action(() =>
      host.call("tasks", "delete", { taskId: props.taskId }),
    );
    if (res !== undefined) {
      confirmDelete.set(false);
      props.onClose();
      props.onDeleted?.();
    }
  }

  function navigateToTask(id: string) {
    if (props.onSelectTask) {
      props.onSelectTask(id);
    }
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
        const usageText = () => formatTaskUsage(item()) || "—";
        const subtasksText = () =>
          item().subtasks?.total
            ? `${item().subtasks!.done}/${item().subtasks!.total} ${text("nextCompletedSuffix")}`
            : text("nextNone");
        const ancestors = () => detail()?.ancestors ?? [];
        const children = () => detail()?.children ?? [];
        const parentCrumb = () => {
          const list = ancestors();
          if (list.length > 0) {
            return list.map((a) => `#${a.number} ${a.title}`).join(" / ");
          }
          return "";
        };
        const activeRuns = () => (detail()?.runs ?? []).filter(isRunActive);
        const dependsOn = () => detail()?.dependsOn ?? item().dependsOn ?? [];
        const dependents = () => detail()?.dependents ?? [];
        const artifacts = () => detail()?.artifacts ?? [];
        const watch = () => detail()?.watchDetail ?? activeExternalWait(item());
        const blockError = () => taskBlockReason(item(), detail());
        const eligibleDeps = () => {
          const existing = new Set(dependsOn().map((d) => d.taskId));
          return host
            .tasks()
            .filter(
              (t) =>
                t.id !== props.taskId &&
                !t.archivedAt &&
                t.status !== "cancelled" &&
                !existing.has(t.id),
            );
        };

        return (
          <>
            <Modal
              testID="next-task-detail-modal"
              title={item().title}
              subtitle={
                parentCrumb()
                  ? `#${item().number} / ${parentCrumb()}`
                  : `#${item().number}`
              }
              width={modalWidth}
              onClose={props.onClose}
              headerActions={
                <View
                  testID="next-modal-edit-title-btn"
                  role="button"
                  accessibilityLabel={text("nextEdit")}
                  onPress={() => {
                    titleDraft.set(item().title);
                    editingTitle.set(!editingTitle());
                  }}
                  hoverStyle={{ backgroundColor: c().selected }}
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
                  <KubaiIcon name="pencil" sm />
                  <NextText variant="caption" tone="mutedInk">
                    {text("nextEdit")}
                  </NextText>
                </View>
              }
              footer={
                <>
                  <View style={{ ...row, gap: space[4] }}>
                    <View
                      testID="next-modal-open-chat"
                      role="button"
                      onPress={() => {
                        props.onOpenInChat(item().conversationId, item().id);
                        props.onClose();
                      }}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        ...nextElevation(c()).cardStyle,
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name="external" sm />
                      <NextText variant="small" weight={weight.medium}>
                        {text("nextOpen")}
                      </NextText>
                    </View>

                    <View
                      testID="next-modal-rerun"
                      role="button"
                      onPress={() => void rerunTask()}
                      hoverStyle={{ backgroundColor: c().selected }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name="refresh" sm />
                      <NextText variant="small" tone="mutedInk">
                        {text("nextRetry")}
                      </NextText>
                    </View>

                    <View
                      testID="next-modal-archive"
                      role="button"
                      onPress={() =>
                        void toggleArchive(Boolean(item().archivedAt))
                      }
                      hoverStyle={{ backgroundColor: c().selected }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="small" tone="mutedInk">
                        {item().archivedAt
                          ? text("nextRestore")
                          : text("nextArchive")}
                      </NextText>
                    </View>

                    <View
                      testID="next-modal-delete"
                      role="button"
                      onPress={() => confirmDelete.set(!confirmDelete())}
                      hoverStyle={{ backgroundColor: c().redFill }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="small" tone="red">
                        {text("nextDeleteTask")}
                      </NextText>
                    </View>
                  </View>

                  <View style={{ ...row, gap: space[8] }}>
                    <If when={item().status === "in_review"}>
                      <View
                        testID="next-modal-mark-done"
                        role="button"
                        onPress={() => {
                          void updateStatus("done");
                          props.onClose();
                        }}
                        hoverStyle={{ opacity: opacity.hover }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          gap: space[4],
                          height: control.md,
                          paddingHorizontal: space[12],
                          borderRadius: radius.md,
                          backgroundColor: c().button,
                          boxShadow: [...shadowSet().primary],
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon name="check" sm tone="buttonInk" />
                        <NextText
                          variant="small"
                          tone="buttonInk"
                          weight={weight.strong}
                        >
                          {text("nextMarkDone")}
                        </NextText>
                      </View>
                    </If>

                    <View
                      testID="next-modal-close"
                      role="button"
                      onPress={props.onClose}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        ...nextElevation(c()).cardStyle,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="small" weight={weight.medium}>
                        {text("nextClose")}
                      </NextText>
                    </View>
                  </View>
                </>
              }
            >
              <View style={{ gap: space[16] }}>
                {/* Delete Confirmation Banner */}
                <If when={confirmDelete()}>
                  <View
                    testID="next-modal-delete-confirm"
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[12],
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      backgroundColor: c().redFill,
                    }}
                  >
                    <NextText variant="caption" tone="red" style={{ flex: 1 }}>
                      {text("nextDeleteConfirm")}
                    </NextText>
                    <View style={{ ...row, gap: space[4] }}>
                      <View
                        role="button"
                        onPress={() => confirmDelete.set(false)}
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
                        testID="next-modal-delete-confirm-btn"
                        role="button"
                        onPress={() => void deleteTask()}
                        style={{
                          paddingVertical: space[4],
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          backgroundColor: c().red,
                          cursor: "pointer",
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone="buttonInk"
                          weight={weight.strong}
                        >
                          {text("nextConfirmDeleteAction")}
                        </NextText>
                      </View>
                    </View>
                  </View>
                </If>

                {/* Inline Title Editor */}
                <If when={editingTitle()}>
                  <View style={{ ...row, gap: space[8] }}>
                    <Input
                      testID="next-modal-title-input"
                      value={titleDraft()}
                      onChange={({ value }) => titleDraft.set(value)}
                      onSubmit={() => void saveTitle()}
                      style={{
                        flex: 1,
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        backgroundColor: nextElevation(c()).input,
                        fontFamily: fontFamily(fonts().interface, nextSansFont),
                        fontSize: inputFontSize,
                        color: c().ink,
                      }}
                    />
                    <View
                      testID="next-modal-title-save"
                      role="button"
                      onPress={() => void saveTitle()}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[12],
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
                </If>

                {/* 2-Column Swiss Properties Grid */}
                <View
                  style={{
                    ...nextElevation(c()).surfaceStyle,
                    borderRadius: radius.lg,
                    padding: space[12],
                    gap: space[12],
                  }}
                >
                  {/* Row 1: Status & Executor */}
                  <View style={{ ...row, gap: space[20] }}>
                    <View style={{ flex: 1, gap: space[4] }}>
                      <NextText variant="caption" tone="muted">
                        {text("nextStatus")}
                      </NextText>
                      <NextPopover
                        open={statusOpen()}
                        onOpenChange={statusOpen.set}
                        popupStyle={{ padding: space[4] }}
                        trigger={
                          <View
                            testID="next-modal-status-btn"
                            role="button"
                            accessibilityLabel={taskStatusLabel(item().status)}
                            accessibilityState={{ expanded: statusOpen() }}
                            style={{
                              ...row,
                              gap: space[4],
                              alignSelf: "flex-start",
                              height: control.sm,
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
                              cursor: "pointer",
                            }}
                          >
                            <TaskGlyph status={item().status} />
                            <NextText variant="caption" weight={weight.medium}>
                              {taskStatusLabel(item().status)}
                            </NextText>
                            <NextText variant="caption" tone="faint">
                              ▾
                            </NextText>
                          </View>
                        }
                      >
                        <View style={{ gap: space[2] }}>
                          <Each of={ALL_TASK_STATUSES}>
                            {(st) => (
                              <View
                                testID={`next-modal-status-${st()}`}
                                role="button"
                                onPress={() => void updateStatus(st())}
                                hoverStyle={{
                                  backgroundColor: c().selectedSoft,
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
                                      ? c().selected
                                      : "transparent",
                                  cursor: "pointer",
                                }}
                              >
                                <NextText
                                  variant="caption"
                                  weight={weight.medium}
                                >
                                  {taskStatusLabel(st())}
                                </NextText>
                                <View
                                  style={{
                                    opacity: item().status === st() ? 1 : 0,
                                    flexShrink: 0,
                                  }}
                                >
                                  <KubaiIcon name="check" sm />
                                </View>
                              </View>
                            )}
                          </Each>
                        </View>
                      </NextPopover>
                    </View>

                    <View style={{ flex: 1, gap: space[4] }}>
                      <NextText variant="caption" tone="muted">
                        {text("nextExecutor")}
                      </NextText>
                      <View style={{ ...row, gap: space[8] }}>
                        <If when={execId()}>
                          {(aid) => (
                            <WinkfoldAvatar
                              seed={aid()}
                              size={avatar.sm}
                              shape="circle"
                            />
                          )}
                        </If>
                        <NextText variant="small" weight={weight.strong}>
                          {assigneeName()}
                        </NextText>
                      </View>
                    </View>
                  </View>

                  {/* Row 2: Run state & Usage */}
                  <View style={{ ...row, gap: space[20] }}>
                    <View style={{ flex: 1, gap: space[4] }}>
                      <NextText variant="caption" tone="muted">
                        {text("nextFieldRun")}
                      </NextText>
                      <If
                        when={runTag()}
                        else={
                          <NextText variant="small" tone="muted">
                            {text("nextIdle")}
                          </NextText>
                        }
                      >
                        {(tag) => (
                          <View
                            style={{
                              alignSelf: "flex-start",
                              paddingVertical: space[2],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor:
                                tag().tone === "live"
                                  ? c().greenFill
                                  : tag().tone === "wait"
                                    ? c().warningFill
                                    : c().redFill,
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone={
                                tag().tone === "live"
                                  ? "green"
                                  : tag().tone === "wait"
                                    ? "warningInk"
                                    : "red"
                              }
                              weight={weight.medium}
                            >
                              {tag().label}
                            </NextText>
                          </View>
                        )}
                      </If>
                    </View>

                    <View style={{ flex: 1, gap: space[4] }}>
                      <NextText variant="caption" tone="muted">
                        {text("nextFieldUsage")}
                      </NextText>
                      <NextText variant="small" mono>
                        {usageText()}
                      </NextText>
                    </View>
                  </View>

                  {/* Row 3: Subtasks & Updated */}
                  <View style={{ ...row, gap: space[20] }}>
                    <View style={{ flex: 1, gap: space[4] }}>
                      <NextText variant="caption" tone="muted">
                        {text("nextSubtasks")}
                      </NextText>
                      <NextText variant="small" mono>
                        {subtasksText()}
                      </NextText>
                    </View>

                    <View style={{ flex: 1, gap: space[4] }}>
                      <NextText variant="caption" tone="muted">
                        {text("nextFieldTime")}
                      </NextText>
                      <NextText variant="small" tone="mutedInk" mono>
                        {taskCompactTime(item())}
                      </NextText>
                    </View>
                  </View>
                </View>

                {/* Task Goal / Description (Markdown + inline edit) */}
                <View style={{ gap: space[8] }}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextTaskGoal")}
                    </NextText>
                    <View
                      testID="next-modal-edit-desc-btn"
                      role="button"
                      onPress={() => {
                        descDraft.set(detail()?.description ?? "");
                        editingDesc.set(!editingDesc());
                      }}
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      style={{
                        paddingVertical: space[2],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption" tone="mutedInk">
                        {text("nextEdit")}
                      </NextText>
                    </View>
                  </View>

                  <If
                    when={editingDesc()}
                    else={
                      <If
                        when={detail()?.description?.trim()}
                        else={
                          <NextText variant="small" tone="muted">
                            {text("nextNoDescription")}
                          </NextText>
                        }
                      >
                        {(desc) => (
                          <NextMarkdown
                            text={{ text: desc() }}
                            variant="small"
                            selectable
                          />
                        )}
                      </If>
                    }
                  >
                    <View style={{ gap: space[8] }}>
                      <Input
                        testID="next-modal-desc-input"
                        value={descDraft()}
                        onChange={({ value }) => descDraft.set(value)}
                        multiline
                        style={{
                          minHeight: descriptionMinHeight,
                          padding: space[12],
                          borderRadius: radius.md,
                          backgroundColor: nextElevation(c()).input,
                          fontFamily: fontFamily(
                            fonts().interface,
                            nextSansFont,
                          ),
                          fontSize: inputFontSize,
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
                          testID="next-modal-desc-save"
                          role="button"
                          onPress={() => void saveDescription()}
                          style={{
                            paddingVertical: space[4],
                            paddingHorizontal: space[12],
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

                {/* Subtasks (with navigation & Add Subtask) */}
                <View style={{ gap: space[8] }}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextSubtasks")}
                    </NextText>
                    <If when={props.onCreateSubtask}>
                      {(createSub) => (
                        <View
                          testID="next-modal-add-subtask-btn"
                          role="button"
                          onPress={() => {
                            props.onClose();
                            createSub()(item().id);
                          }}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingVertical: space[2],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            cursor: "pointer",
                          }}
                        >
                          <KubaiIcon name="plus" sm />
                          <NextText variant="caption" tone="mutedInk">
                            {text("nextAddSubtask")}
                          </NextText>
                        </View>
                      )}
                    </If>
                  </View>

                  <If
                    when={children().length > 0}
                    else={
                      <NextText variant="caption" tone="muted">
                        {text("nextSubtasksEmpty")}
                      </NextText>
                    }
                  >
                    <View
                      style={{
                        ...nextElevation(c()).surfaceStyle,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[4],
                      }}
                    >
                      <Each of={children()} key={(ch) => ch.taskId}>
                        {(ch) => (
                          <View
                            role="button"
                            onPress={() => navigateToTask(ch().taskId)}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              gap: space[8],
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
                              cursor: "pointer",
                            }}
                          >
                            <TaskGlyph status={ch().status} />
                            <NextText variant="caption" tone="muted" mono>
                              {`#${ch().number}`}
                            </NextText>
                            <NextText
                              variant="caption"
                              lines={1}
                              style={{ flex: 1 }}
                            >
                              {ch().title}
                            </NextText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>

                {/* Parent & Dependencies */}
                <View style={{ gap: space[8] }}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextDependencies")}
                    </NextText>
                    <NextPopover
                      open={depPickerOpen()}
                      onOpenChange={depPickerOpen.set}
                      align="end"
                      popupStyle={{ padding: space[4], width: depPickerWidth }}
                      trigger={
                        <View
                          testID="next-modal-add-dep-btn"
                          role="button"
                          accessibilityLabel={text("nextAddDependency")}
                          accessibilityState={{ expanded: depPickerOpen() }}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingVertical: space[2],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            cursor: "pointer",
                          }}
                        >
                          <KubaiIcon name="plus" sm />
                          <NextText variant="caption" tone="mutedInk">
                            {text("nextAddDependency")}
                          </NextText>
                        </View>
                      }
                    >
                      <NextScroll
                        testID="next-modal-dep-picker"
                        scrollbar={false}
                        style={{ maxHeight: pickerListMaxHeight }}
                        contentStyle={{ gap: space[2] }}
                      >
                        <Each of={eligibleDeps()} key={(t) => t.id}>
                          {(t) => (
                            <View
                              role="button"
                              onPress={() => void addDependency(t().id)}
                              hoverStyle={{ backgroundColor: c().selectedSoft }}
                              style={{
                                ...row,
                                gap: space[8],
                                paddingVertical: space[4],
                                paddingHorizontal: space[8],
                                borderRadius: radius.sm,
                                cursor: "pointer",
                              }}
                            >
                              <TaskGlyph status={t().status} />
                              <NextText variant="caption" tone="muted" mono>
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
                      </NextScroll>
                    </NextPopover>
                  </View>

                  <If
                    when={
                      ancestors().length > 0 ||
                      dependsOn().length > 0 ||
                      dependents().length > 0
                    }
                    else={
                      <NextText variant="caption" tone="muted">
                        {text("nextNoDependencies")}
                      </NextText>
                    }
                  >
                    <View
                      style={{
                        ...nextElevation(c()).surfaceStyle,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[4],
                      }}
                    >
                      <Each of={ancestors()} key={(a) => a.taskId}>
                        {(anc) => (
                          <View
                            role="button"
                            onPress={() => navigateToTask(anc().taskId)}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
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
                              <TaskGlyph status={anc().status} />
                              <NextText variant="caption" tone="muted" mono>
                                {`#${anc().number}`}
                              </NextText>
                              <NextText
                                variant="caption"
                                lines={1}
                                style={{ flex: 1 }}
                              >
                                {anc().title}
                              </NextText>
                            </View>
                            <NextText variant="caption" tone="faint" mono>
                              {text("nextParentTask")}
                            </NextText>
                          </View>
                        )}
                      </Each>

                      <Each of={dependsOn()} key={(d) => d.taskId}>
                        {(dep) => (
                          <View
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
                            }}
                          >
                            <View
                              role="button"
                              onPress={() => navigateToTask(dep().taskId)}
                              style={{
                                ...row,
                                gap: space[8],
                                flex: 1,
                                minWidth: 0,
                                cursor: "pointer",
                              }}
                            >
                              <TaskGlyph status={dep().status} />
                              <NextText variant="caption" tone="muted" mono>
                                {`#${dep().number}`}
                              </NextText>
                              <NextText
                                variant="caption"
                                lines={1}
                                style={{ flex: 1 }}
                              >
                                {dep().title}
                              </NextText>
                            </View>
                            <View style={{ ...row, gap: space[4] }}>
                              <NextText variant="caption" tone="faint" mono>
                                {text("nextWaitingOnLabel")}
                              </NextText>
                              <View
                                role="button"
                                onPress={() =>
                                  void removeDependency(dep().taskId)
                                }
                                hoverStyle={{ backgroundColor: c().redFill }}
                                style={{
                                  padding: space[2],
                                  borderRadius: radius.sm,
                                  cursor: "pointer",
                                }}
                              >
                                <KubaiIcon name="close" sm />
                              </View>
                            </View>
                          </View>
                        )}
                      </Each>

                      <Each of={dependents()} key={(d) => d.taskId}>
                        {(dep) => (
                          <View
                            role="button"
                            onPress={() => navigateToTask(dep().taskId)}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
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
                              <TaskGlyph status={dep().status} />
                              <NextText variant="caption" tone="muted" mono>
                                {`#${dep().number}`}
                              </NextText>
                              <NextText
                                variant="caption"
                                lines={1}
                                style={{ flex: 1 }}
                              >
                                {dep().title}
                              </NextText>
                            </View>
                            <NextText variant="caption" tone="faint" mono>
                              {text("nextDependentsLabel")}
                            </NextText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>

                {/* Artifacts */}
                <If when={artifacts().length > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextArtifacts")}
                    </NextText>
                    <View
                      style={{
                        ...nextElevation(c()).surfaceStyle,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[4],
                      }}
                    >
                      <Each of={artifacts()} key={(a) => a.artifactId}>
                        {(art) => (
                          <View
                            role="button"
                            onPress={(event) => {
                              if (isBrowserPickerModifier(event?.modifiers)) {
                                void host.action(() =>
                                  openArtifactInBrowser(
                                    host,
                                    art().artifactId,
                                    art().version,
                                    { modifiers: event.modifiers },
                                  ),
                                );
                                return;
                              }
                              previewArtifact.set({
                                id: art().artifactId,
                                title: art().title,
                                version: art().version,
                              });
                            }}
                            onContextMenu={(event) =>
                              void host.action(() =>
                                openArtifactInBrowser(
                                  host,
                                  art().artifactId,
                                  art().version,
                                  { modifiers: event.modifiers },
                                ),
                              )
                            }
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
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
                                variant="caption"
                                lines={1}
                                style={{ flex: 1 }}
                              >
                                {art().title}
                              </NextText>
                            </View>
                            <NextText variant="caption" tone="faint" mono>
                              {`v${art().version}`}
                            </NextText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                {/* External Wait */}
                <If when={watch()}>
                  {(w) => (
                    <View style={{ gap: space[8] }}>
                      <NextText
                        variant="caption"
                        tone="muted"
                        weight={weight.strong}
                      >
                        {text("nextExternalWait")}
                      </NextText>
                      <View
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
                            {externalWaitPhase(w())}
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
                            role="button"
                            onPress={() => void cancelWatch()}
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
                    </View>
                  )}
                </If>

                {/* Active Runs / Background Processes */}
                <If when={activeRuns().length > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {`${text("nextActiveRuns")} · ${activeRuns().length}`}
                    </NextText>
                    <View
                      style={{
                        ...nextElevation(c()).surfaceStyle,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[4],
                      }}
                    >
                      <Each of={activeRuns()} key={(r) => r.id}>
                        {(run) => (
                          <View
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                              paddingVertical: space[8],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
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
                              <View
                                style={{
                                  width: liveDotSize,
                                  height: liveDotSize,
                                  borderRadius: radius.sm,
                                  backgroundColor: c().green,
                                  flexShrink: 0,
                                }}
                              />
                              <NextText
                                variant="caption"
                                mono
                                lines={1}
                                style={{ flex: 1 }}
                              >
                                {run().workspace ||
                                  `${run().status} (${run().id.slice(0, 8)})`}
                              </NextText>
                            </View>
                            <View
                              role="button"
                              onPress={() => void stopRun(run().id)}
                              hoverStyle={{ backgroundColor: c().redFill }}
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                paddingVertical: space[2],
                                paddingHorizontal: space[8],
                                borderRadius: radius.md,
                                cursor: "pointer",
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone="red"
                                weight={weight.medium}
                              >
                                {text("nextStop")}
                              </NextText>
                            </View>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                {/* Blocked Reason */}
                <If when={item().status === "blocked" && blockError()}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {text("nextBlockReason")}
                    </NextText>
                    <View
                      style={{
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.lg,
                        backgroundColor: c().redFill,
                      }}
                    >
                      <NextText variant="caption" tone="red">
                        {blockError()}
                      </NextText>
                    </View>
                  </View>
                </If>
              </View>
            </Modal>

            <If when={previewArtifact()}>
              {(art) => (
                <ArtifactPreviewModal
                  artifact={art()}
                  version={art().version}
                  onClose={() => previewArtifact.set(undefined)}
                />
              )}
            </If>
          </>
        );
      }}
    </If>
  );
}
