import type { ConversationSummary } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import {
  archiveGroupAhead,
  runningReplies,
} from "../../shared/conversation-actions";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { Modal, NextText } from "../ui";

const confirmModalWidth = 440;

/** Modal for renaming a group conversation in Next UI (`SHELL-02`). */
export function NextRenameGroupModal(props: {
  group: ConversationSummary;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const el = () => nextElevation(c());

  const name = signal(props.group.name);
  const busy = signal(false);
  const error = signal("");
  const valid = () => !!name().trim() && name().trim() !== props.group.name;

  async function save() {
    if (busy() || !valid()) return;
    busy.set(true);
    try {
      await host.call("conversations", "update", {
        conversationId: props.group.id,
        name: name().trim(),
      });
      props.onClose();
    } catch (problem) {
      const message =
        problem instanceof Error ? problem.message : String(problem);
      error.set(
        /already exists/.test(message)
          ? uiText("groupNameTaken")
          : problemText(problem),
      );
    } finally {
      busy.set(false);
    }
  }

  return (
    <Modal
      testID="next-rename-group-modal"
      title={uiText("renameGroupTitle")}
      width={confirmModalWidth}
      dismissible={!busy()}
      onClose={props.onClose}
      footer={
        <>
          <View />
          <View style={{ ...row, gap: space[8] }}>
            <View
              testID="next-rename-group-cancel"
              role="button"
              accessibilityLabel={uiText("cancel")}
              onPress={busy() ? undefined : props.onClose}
              hoverStyle={
                busy() ? undefined : { backgroundColor: el().cardHover }
              }
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                opacity: busy() ? opacity.disabled : undefined,
                cursor: busy() ? "default" : "pointer",
              }}
            >
              <NextText variant="small" tone="mutedInk">
                {uiText("cancel")}
              </NextText>
            </View>
            <View
              testID="next-rename-group-save"
              role="button"
              accessibilityLabel={uiText("save")}
              disabled={busy() || !valid()}
              onPress={() => void save()}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().button,
                opacity: busy() || !valid() ? opacity.disabled : undefined,
                cursor: busy() || !valid() ? "default" : "pointer",
              }}
            >
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {uiText("save")}
              </NextText>
            </View>
          </View>
        </>
      }
    >
      <View style={{ gap: space[8] }}>
        <NextText variant="caption" tone="muted" weight={weight.medium}>
          {uiText("groupName")}
        </NextText>
        <Input
          testID="next-rename-group-input"
          accessibilityLabel={uiText("groupName")}
          value={name()}
          onChange={({ value }) => {
            name.set(value);
            error.set("");
          }}
          onSubmit={() => void save()}
          ref={(node) => {
            if (!node) return;
            setTimeout(() => {
              node.focus();
              node.setSelection(0, name().length);
            }, 50);
          }}
          focusStyle={{ borderColor: error() ? c().red : c().strong }}
          style={{
            ...textStyle(type("small")),
            height: control.lg,
            paddingHorizontal: space[12],
            borderRadius: radius.md,
            backgroundColor: el().input,
            borderWidth: border.hair,
            borderColor: error() ? c().red : el().cardBorder,
            fontFamily: fontFamily(fonts().interface, nextSansFont),
            color: c().ink,
            placeholderColor: c().faint,
          }}
        />
        <If when={error()}>
          {(msg) => (
            <NextText variant="small" tone="red">
              {msg()}
            </NextText>
          )}
        </If>
      </View>
    </Modal>
  );
}

/** Confirmation modal before resetting every member's context in a group (`SHELL-02`). */
export function NextResetGroupContextModal(props: {
  group: ConversationSummary;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());

  const busy = signal(false);
  const running = () => runningReplies(props.group);
  const disabled = () => busy() || running() > 0;

  async function reset() {
    if (disabled()) return;
    busy.set(true);
    const result = await host.action(() =>
      host.call("conversations", "resetContext", {
        conversationId: props.group.id,
      }),
    );
    busy.set(false);
    if (result !== undefined) props.onClose();
  }

  return (
    <Modal
      testID="next-reset-context-modal"
      title={uiText("resetContextTitle", { name: props.group.name })}
      width={confirmModalWidth}
      dismissible={!busy()}
      onClose={props.onClose}
      footer={
        <>
          <View />
          <View style={{ ...row, gap: space[8] }}>
            <View
              testID="next-reset-context-cancel"
              role="button"
              accessibilityLabel={uiText("cancel")}
              onPress={busy() ? undefined : props.onClose}
              hoverStyle={
                busy() ? undefined : { backgroundColor: el().cardHover }
              }
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                opacity: busy() ? opacity.disabled : undefined,
                cursor: busy() ? "default" : "pointer",
              }}
            >
              <NextText variant="small" tone="mutedInk">
                {uiText("cancel")}
              </NextText>
            </View>
            <View
              testID="next-reset-context-confirm"
              role="button"
              accessibilityLabel={uiText("resetContextConfirm")}
              disabled={disabled()}
              onPress={() => void reset()}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().red,
                opacity: disabled() ? opacity.disabled : undefined,
                cursor: disabled() ? "default" : "pointer",
              }}
            >
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {uiText("resetContextConfirm")}
              </NextText>
            </View>
          </View>
        </>
      }
    >
      <View style={{ gap: space[8] }}>
        <NextText variant="small" tone="mutedInk">
          {uiText("resetContextBody")}
        </NextText>
        <If when={running() > 0}>
          <NextText variant="small" tone="warningInk">
            {uiText("resetContextRunning")}
          </NextText>
        </If>
      </View>
    </Modal>
  );
}

/** Confirmation modal for archiving a group (optimistic + Undo toast when idle) (`SHELL-02`). */
export function NextArchiveGroupModal(props: {
  group: ConversationSummary;
  onClose: () => void;
  onArchived: (id: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());

  const busy = signal(false);
  const id = props.group.id;
  const running = () => runningReplies(props.group);

  async function archive() {
    if (busy()) return;
    if (!running()) {
      archiveGroupAhead(host, id);
      props.onArchived(id);
      props.onClose();
      return;
    }
    busy.set(true);
    const result = await host.action(() =>
      host.call("conversations", "update", {
        conversationId: id,
        archived: true,
      }),
    );
    busy.set(false);
    if (result === undefined) return;
    props.onArchived(id);
    props.onClose();
  }

  return (
    <Modal
      testID="next-archive-group-modal"
      title={uiText("archiveGroupTitle", { name: props.group.name })}
      width={confirmModalWidth}
      dismissible={!busy()}
      onClose={props.onClose}
      footer={
        <>
          <View />
          <View style={{ ...row, gap: space[8] }}>
            <View
              testID="next-archive-group-cancel"
              role="button"
              accessibilityLabel={uiText("cancel")}
              onPress={busy() ? undefined : props.onClose}
              hoverStyle={
                busy() ? undefined : { backgroundColor: el().cardHover }
              }
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                opacity: busy() ? opacity.disabled : undefined,
                cursor: busy() ? "default" : "pointer",
              }}
            >
              <NextText variant="small" tone="mutedInk">
                {uiText("cancel")}
              </NextText>
            </View>
            <View
              testID="next-archive-group-confirm"
              role="button"
              accessibilityLabel={uiText("archive")}
              disabled={busy()}
              onPress={() => void archive()}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().red,
                opacity: busy() ? opacity.disabled : undefined,
                cursor: busy() ? "default" : "pointer",
              }}
            >
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {uiText("archive")}
              </NextText>
            </View>
          </View>
        </>
      }
    >
      <View style={{ gap: space[8] }}>
        <NextText variant="small" tone="mutedInk">
          {uiText("archiveGroupBody")}
        </NextText>
        <If when={running() > 0}>
          <NextText variant="small" tone="warningInk">
            {running() === 1
              ? uiText("archiveGroupOneRunning")
              : uiText("archiveGroupRunning", { count: running() })}
          </NextText>
        </If>
      </View>
    </Modal>
  );
}
