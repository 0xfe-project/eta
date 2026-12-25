import type { BoardTaskStatus } from "@eta/client-contracts";
import { keymap, signal, View } from "nsh";
import { Input } from "nsh/base";
import { tasksApi } from "../../../api/domains/tasks";
import { useSubmit } from "../../../api/use-submit";
import { uiText, useText } from "../../../i18n";
import { taskStatusLabel } from "../../../shared/chat-helpers";
import { sendShortcut } from "../../../shared/shortcuts";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { Modal, NextText } from "../../ui";

const editModalWidth = 480;
const deleteModalWidth = 400;
const descInputHeight = 120;
// design-value: form input font size aligns with NextText body 13px
const formFontSize = 13;

interface ModalTaskRef {
  id: string;
  number: number;
  title: string;
  description?: string;
}

function EditModalBody(props: {
  task: ModalTaskRef;
  onClose: () => void;
  onSaved?: () => void;
  testID?: string;
  titleTestID?: string;
  descTestID?: string;
  saveTestID?: string;
}) {
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const el = () => nextElevation(c());

  const title = signal(props.task.title);
  const description = signal(props.task.description ?? "");
  const update = useSubmit(tasksApi.mutations.updateAfterAnswer, {
    errorPolicy: "banner",
  });
  const saving = () => update.pending();

  const canSave = () => !saving() && title().trim().length > 0;

  async function save() {
    const trimmed = title().trim();
    if (!trimmed) return;
    await update.run(
      {
        taskId: props.task.id,
        title: trimmed,
        description: description(),
      },
      {
        onSettled: () => {
          props.onSaved?.();
          props.onClose();
        },
      },
    );
  }

  keymap.bind(
    "mod+enter",
    () => {
      if (canSave()) void save();
    },
    { when: "always" },
  );

  return (
    <Modal
      testID={props.testID ?? "next-task-edit-modal"}
      title={`${uiText("editTask")} #${props.task.number}`}
      width={editModalWidth}
      onClose={props.onClose}
      footer={
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            width: "100%",
          }}
        >
          <NextText variant="caption" tone="faint" mono>
            {sendShortcut}
          </NextText>
          <View style={{ ...row, gap: space[8] }}>
            <View
              role="button"
              accessibilityLabel={text("nextCancel")}
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: el().cardHover }}
              activeStyle={{
                backgroundColor: el().cardHover,
                opacity: opacity.hover,
              }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                ...el().cardGhostStyle,
                cursor: "pointer",
              }}
            >
              <NextText variant="small" tone="ink" weight={weight.medium}>
                {text("nextCancel")}
              </NextText>
            </View>
            <View
              testID={props.saveTestID ?? "next-task-edit-save"}
              role="button"
              accessibilityLabel={uiText("saveTask")}
              accessibilityState={{ disabled: !canSave(), busy: saving() }}
              onPress={() => void save()}
              hoverStyle={canSave() ? { opacity: opacity.hover } : undefined}
              activeStyle={canSave() ? { opacity: opacity.muted } : undefined}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().button,
                opacity: canSave() ? 1 : opacity.disabled,
                cursor: canSave() ? "pointer" : "default",
              }}
            >
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {uiText("saveTask")}
              </NextText>
            </View>
          </View>
        </View>
      }
    >
      <View style={{ gap: space[12] }}>
        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="mutedInk" weight={weight.medium}>
            {uiText("taskTitle")}
          </NextText>
          <View
            style={{
              backgroundColor: el().input,
              borderWidth: border.hair,
              borderColor: c().border,
              borderRadius: radius.md,
              paddingHorizontal: space[8],
            }}
          >
            <Input
              testID={props.titleTestID ?? "next-task-edit-title"}
              accessibilityLabel={uiText("taskTitle")}
              value={title()}
              onChange={({ value }) => title.set(value)}
              onSubmit={() => void save()}
              style={{
                width: "100%",
                height: control.lg,
                backgroundColor: "transparent",
                fontFamily: fontFamily(fonts().interface, nextSansFont),
                fontSize: formFontSize,
                color: c().ink,
                placeholderColor: c().faint,
                caretColor: c().ink,
              }}
            />
          </View>
        </View>

        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="mutedInk" weight={weight.medium}>
            {uiText("taskDescription")}
          </NextText>
          <View
            style={{
              backgroundColor: el().input,
              borderWidth: border.hair,
              borderColor: c().border,
              borderRadius: radius.md,
              padding: space[8],
            }}
          >
            <Input
              testID={props.descTestID ?? "next-task-edit-desc"}
              accessibilityLabel={uiText("taskDescription")}
              multiline
              value={description()}
              onChange={({ value }) => description.set(value)}
              style={{
                width: "100%",
                height: descInputHeight,
                backgroundColor: "transparent",
                fontFamily: fontFamily(fonts().interface, nextSansFont),
                fontSize: formFontSize,
                color: c().ink,
                placeholderColor: c().faint,
                caretColor: c().ink,
              }}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** Shared task Edit Title/Description modal reused across Tasks and Chat Tasks surfaces. */
export function NextTaskEditModal(props: {
  task: ModalTaskRef | null | undefined;
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  testID?: string;
  titleTestID?: string;
  descTestID?: string;
  saveTestID?: string;
}) {
  return (
    <If when={props.open ? props.task : null}>
      {(task) => (
        <EditModalBody
          task={task()}
          onClose={props.onClose}
          onSaved={props.onSaved}
          testID={props.testID}
          titleTestID={props.titleTestID}
          descTestID={props.descTestID}
          saveTestID={props.saveTestID}
        />
      )}
    </If>
  );
}

/** Shared destructive task Delete confirmation modal. */
export function NextTaskDeleteModal(props: {
  task: ModalTaskRef | null | undefined;
  open: boolean;
  onClose: () => void;
  onDeleted?: () => void;
  testID?: string;
  confirmTestID?: string;
}) {
  const c = colors();
  const text = useText();
  const el = () => nextElevation(c());
  const deletion = useSubmit(tasksApi.mutations.remove, {
    errorPolicy: "banner",
  });
  const deleting = () => deletion.pending();

  async function remove(task: ModalTaskRef) {
    if (!(await deletion.run({ taskId: task.id }))) return;
    props.onClose();
    props.onDeleted?.();
  }

  return (
    <If when={props.open ? props.task : null}>
      {(task) => (
        <Modal
          testID={props.testID ?? "next-task-delete-modal"}
          title={`${text("nextDeleteTask")} #${task().number}`}
          width={deleteModalWidth}
          onClose={props.onClose}
          footer={
            <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
              <View
                role="button"
                accessibilityLabel={text("nextCancel")}
                onPress={props.onClose}
                hoverStyle={{ backgroundColor: el().cardHover }}
                activeStyle={{
                  backgroundColor: el().cardHover,
                  opacity: opacity.hover,
                }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  ...el().cardGhostStyle,
                  cursor: "pointer",
                }}
              >
                <NextText variant="small" tone="ink" weight={weight.medium}>
                  {text("nextCancel")}
                </NextText>
              </View>
              <View
                testID={props.confirmTestID ?? "next-task-confirm-delete"}
                role="button"
                accessibilityLabel={text("nextConfirmDeleteAction")}
                accessibilityState={{ busy: deleting() }}
                onPress={() => void remove(task())}
                hoverStyle={deleting() ? undefined : { opacity: opacity.hover }}
                activeStyle={
                  deleting() ? undefined : { opacity: opacity.muted }
                }
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().red,
                  opacity: deleting() ? opacity.disabled : 1,
                  cursor: deleting() ? "default" : "pointer",
                }}
              >
                <NextText
                  variant="small"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {text("nextConfirmDeleteAction")}
                </NextText>
              </View>
            </View>
          }
        >
          <NextText variant="body" tone="mutedInk">
            {text("nextDeleteConfirm")}
          </NextText>
        </Modal>
      )}
    </If>
  );
}

interface ArchiveTargetRef {
  number: number;
  status: BoardTaskStatus;
}

/**
 * The archive confirmation: what happens to runs still going in the task's subtree decides the
 * wording. With runs, archiving stops them and that cannot be undone (`stopAndArchive`, the host
 * answers when it has stopped them). Without, the task simply leaves the lists — and a toast
 * offers to take it back, which `onConfirm(false)`'s caller (`archiveAhead`) provides.
 */
export function NextTaskArchiveModal(props: {
  task: ModalTaskRef | null | undefined;
  open: boolean;
  activeTargets: readonly ArchiveTargetRef[];
  busy: boolean;
  onClose: () => void;
  onConfirm: (stopRuns: boolean) => void;
  testID?: string;
  confirmTestID?: string;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const targets = () => props.activeTargets;
  const title = () =>
    targets().length === 1
      ? uiText("isRunningArchivingStopsItsRun", {
          number: targets()[0]!.number,
        })
      : targets().length > 1
        ? uiText("archivingStopsOngoingTaskRunsArchive")
        : uiText("archiveTask");
  const body = () =>
    targets().length === 1
      ? uiText("theRunStopsTheTaskStays", {
          status: taskStatusLabel(targets()[0]!.status),
        })
      : targets().length
        ? uiText("theRunsStopAndTheTasks")
        : uiText("thisWillPutTheTaskAnd");
  const confirmLabel = () =>
    targets().length ? uiText("stopAndArchive") : uiText("archive");
  return (
    <If when={props.open ? props.task : null}>
      {(task) => (
        <Modal
          testID={props.testID ?? "next-task-archive-modal"}
          title={`${title()} #${task().number}`}
          width={deleteModalWidth}
          onClose={props.onClose}
          footer={
            <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
              <View
                role="button"
                accessibilityLabel={uiText("keepIt")}
                onPress={props.onClose}
                hoverStyle={{ backgroundColor: el().cardHover }}
                activeStyle={{
                  backgroundColor: el().cardHover,
                  opacity: opacity.hover,
                }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  ...el().cardGhostStyle,
                  cursor: "pointer",
                }}
              >
                <NextText variant="small" tone="ink" weight={weight.medium}>
                  {uiText("keepIt")}
                </NextText>
              </View>
              <View
                testID={props.confirmTestID ?? "next-task-confirm-archive"}
                role="button"
                accessibilityLabel={confirmLabel()}
                accessibilityState={{ busy: props.busy }}
                onPress={() => props.onConfirm(targets().length > 0)}
                hoverStyle={props.busy ? undefined : { opacity: opacity.hover }}
                activeStyle={
                  props.busy ? undefined : { opacity: opacity.muted }
                }
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  opacity: props.busy ? opacity.disabled : 1,
                  cursor: props.busy ? "default" : "pointer",
                }}
              >
                <NextText
                  variant="small"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {confirmLabel()}
                </NextText>
              </View>
            </View>
          }
        >
          <NextText variant="body" tone="mutedInk">
            {body()}
          </NextText>
        </Modal>
      )}
    </If>
  );
}

/**
 * The dedicated cancel confirmation: cancelling stops the task's runs and blocks what waits for
 * it, said plainly before anything happens. Confirming moves the task to `cancelled` through the
 * caller's own move flow (which may ask one more question about the runs).
 */
export function NextTaskCancelModal(props: {
  task: ModalTaskRef | null | undefined;
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  testID?: string;
  confirmTestID?: string;
}) {
  const c = colors();
  const text = useText();
  const el = () => nextElevation(c());
  return (
    <If when={props.open ? props.task : null}>
      {(task) => (
        <Modal
          testID={props.testID ?? "next-task-cancel-modal"}
          title={`${uiText("cancelThisTask2")} #${task().number}`}
          width={deleteModalWidth}
          onClose={props.onClose}
          footer={
            <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
              <View
                role="button"
                accessibilityLabel={text("nextCancel")}
                onPress={props.onClose}
                hoverStyle={{ backgroundColor: el().cardHover }}
                activeStyle={{
                  backgroundColor: el().cardHover,
                  opacity: opacity.hover,
                }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  ...el().cardGhostStyle,
                  cursor: "pointer",
                }}
              >
                <NextText variant="small" tone="ink" weight={weight.medium}>
                  {text("nextCancel")}
                </NextText>
              </View>
              <View
                testID={props.confirmTestID ?? "next-task-confirm-cancel"}
                role="button"
                accessibilityLabel={uiText("cancelTask")}
                accessibilityState={{ busy: props.busy }}
                onPress={props.onConfirm}
                hoverStyle={props.busy ? undefined : { opacity: opacity.hover }}
                activeStyle={
                  props.busy ? undefined : { opacity: opacity.muted }
                }
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().red,
                  opacity: props.busy ? opacity.disabled : 1,
                  cursor: props.busy ? "default" : "pointer",
                }}
              >
                <NextText
                  variant="small"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {uiText("cancelTask")}
                </NextText>
              </View>
            </View>
          }
        >
          <NextText variant="body" tone="mutedInk">
            {uiText("thisWillCancelTheTaskAnd")}
          </NextText>
        </Modal>
      )}
    </If>
  );
}
