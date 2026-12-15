import { keymap, signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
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
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const el = () => nextElevation(c());

  const title = signal(props.task.title);
  const description = signal(props.task.description ?? "");
  const saving = signal(false);

  const canSave = () => !saving() && title().trim().length > 0;

  async function save() {
    const trimmed = title().trim();
    if (!trimmed || saving()) return;
    saving.set(true);
    try {
      await host.action(() =>
        host.call("tasks", "update", {
          taskId: props.task.id,
          title: trimmed,
          description: description(),
        }),
      );
      props.onSaved?.();
      props.onClose();
    } finally {
      saving.set(false);
    }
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
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: control.sm,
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
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[16],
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
  const host = useHost();
  const c = colors();
  const text = useText();
  const el = () => nextElevation(c());
  const deleting = signal(false);

  async function remove(task: ModalTaskRef) {
    if (deleting()) return;
    deleting.set(true);
    try {
      const ok = await host.action(() =>
        host.call("tasks", "delete", { taskId: task.id }),
      );
      if (ok !== undefined) {
        props.onClose();
        props.onDeleted?.();
      }
    } finally {
      deleting.set(false);
    }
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
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: control.sm,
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
                hoverStyle={{ opacity: opacity.hover }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[16],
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
