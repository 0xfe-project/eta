/** Sidebar conversation menu and confirmations. Only groups offer rename and archive. */
import type { ConversationSummary } from "@eta/client-contracts";
import type { Point } from "nsh";
import { signal, View } from "nsh";
import { ActionItem, Button, Label, Modal, row } from "../components";
import { FieldDialog } from "../components/field-dialog";
import { MenuFrame } from "../components/menu";
import { colors } from "../components/theme";
import { control, shadow, space, weight } from "../components/tokens";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { problemText } from "../services/problem-text";
import {
  archiveGroupAhead,
  runningReplies,
  useContextReset,
} from "../shared/conversation-actions";

const menuWidth = 188;
/** The group's name atop the phone's action sheet. */
const sheetHeaderHeight = 36;

export function ConversationMenu(props: {
  conversation: ConversationSummary;
  at: Point;
  onClose: () => void;
  onRename?: () => void;
  onArchive?: () => void;
  onResetContext: () => void;
}) {
  const host = useHost();
  const c = colors();
  const editable = () => host.can("conversations.update");
  return (
    <View
      style={{
        position: "absolute",
        left: props.at.x,
        top: props.at.y,
        width: 1,
        height: 1,
      }}
    >
      <MenuFrame
        open
        offset={0}
        onOpenChange={(open) => {
          if (!open) props.onClose();
        }}
        popupStyle={{
          width: menuWidth,
          paddingVertical: space[4],
          borderWidth: 1,
          borderColor: c().strong,
          backgroundColor: c().canvas,
          boxShadow: [shadow.popover],
        }}
        sheetHeader={
          <View
            style={{
              ...row,
              height: sheetHeaderHeight,
              paddingHorizontal: space[16],
            }}
          >
            <Label variant="small" tone="muted" lines={1} style={{ flex: 1 }}>
              {props.conversation.name}
            </Label>
          </View>
        }
        trigger={<View style={{ width: 1, height: 1 }} />}
      >
        <If when={props.onRename}>
          {(rename) => (
            <ActionItem
              label={uiText("renameGroupMenu")}
              disabled={!editable()}
              onSelect={rename()}
            />
          )}
        </If>
        <ActionItem
          label={uiText("resetContextMenu")}
          disabled={!host.can("conversations.resetContext")}
          onSelect={props.onResetContext}
        />
        <If when={props.onArchive}>
          {(archive) => (
            <ActionItem
              label={uiText("archiveGroupMenu")}
              tone="red"
              disabled={!editable()}
              onSelect={archive()}
            />
          )}
        </If>
        <If when={props.conversation.kind === "group" && !editable()}>
          <Label
            variant="caption"
            tone="muted"
            style={{ paddingHorizontal: space[8], paddingVertical: space[8] }}
          >
            {uiText("groupsReadOnly")}
          </Label>
        </If>
      </MenuFrame>
    </View>
  );
}

export function RenameGroup(props: {
  group: ConversationSummary;
  phone: boolean;
  onClose: () => void;
}) {
  const host = useHost();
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
      // The host refuses a live group's name in the same project.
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
    <FieldDialog
      title={uiText("renameGroupTitle")}
      label={uiText("groupName")}
      value={name()}
      phone={props.phone}
      busy={busy()}
      valid={valid()}
      error={error()}
      selectAll
      onChange={(next) => {
        name.set(next);
        error.set("");
      }}
      onSave={() => void save()}
      onClose={props.onClose}
    />
  );
}

export function ArchiveGroup(props: {
  group: ConversationSummary;
  phone: boolean;
  onClose: () => void;
  onArchived: (id: string) => void;
}) {
  const host = useHost();
  const busy = signal(false);
  // Closing ends the dialog's group: hold on to which one it was.
  const id = props.group.id;
  const running = () => runningReplies(props.group);
  async function archive() {
    if (busy()) return;
    // A group with no reply running is archived ahead of the host (#380), with a toast to take it
    // back; stopping replies cannot be taken back quietly, so that one waits for the host.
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
  const title = () => uiText("archiveGroupTitle", { name: props.group.name });
  const body = () => (
    <>
      <Label variant="small" tone="muted">
        {uiText("archiveGroupBody")}
      </Label>
      <If when={running() > 0}>
        <Label variant="small" tone="warning">
          {running() === 1
            ? uiText("archiveGroupOneRunning")
            : uiText("archiveGroupRunning", { count: running() })}
        </Label>
      </If>
    </>
  );
  return (
    <Modal
      title={title()}
      phone={props.phone}
      sheet={props.phone}
      plainSheetHeader={props.phone}
      overPhoneNavigation
      hideHeader={props.phone}
      compact={!props.phone}
      titleWeight={weight.regular}
      dismissible={!busy()}
      onClose={props.onClose}
    >
      <If
        when={props.phone}
        else={
          <View style={{ paddingTop: space[8], gap: space[8] }}>
            {body()}
            <View
              style={{
                ...row,
                gap: space[8],
                justifyContent: "flex-end",
                paddingTop: space[12],
              }}
            >
              <Button
                label={uiText("cancel")}
                size={control.md}
                disabled={busy()}
                onPress={props.onClose}
              />
              <Button
                label={uiText("archive")}
                tone="danger"
                size={control.md}
                busy={busy()}
                onPress={() => void archive()}
              />
            </View>
          </View>
        }
      >
        <View
          style={{
            ...row,
            height: control.touch,
            paddingLeft: space[16],
            paddingRight: space[8],
          }}
        >
          <Label weight={weight.strong} style={{ flex: 1 }}>
            {title()}
          </Label>
        </View>
        <View style={{ paddingHorizontal: space[16], gap: space[8] }}>
          {body()}
        </View>
        <View style={{ padding: space[16], gap: space[8] }}>
          <Button
            label={uiText("archive")}
            tone="danger"
            size={control.touch}
            busy={busy()}
            onPress={() => void archive()}
          />
          <Button
            label={uiText("cancel")}
            size={control.touch}
            disabled={busy()}
            onPress={props.onClose}
          />
        </View>
      </If>
    </Modal>
  );
}

export function ResetConversationContext(props: {
  conversation: ConversationSummary;
  phone?: boolean;
  onClose: () => void;
}) {
  const {
    busy,
    running,
    disabled,
    body: description,
    reset,
  } = useContextReset(props);
  const body = () => (
    <>
      <Label variant="small" tone="muted">
        {description()}
      </Label>
      <If when={running()}>
        <Label variant="small" tone="warning">
          {uiText("resetContextRunning")}
        </Label>
      </If>
    </>
  );
  const actions = (size: number) => (
    <>
      <Button
        label={uiText("cancel")}
        size={size}
        disabled={busy()}
        onPress={props.onClose}
      />
      <Button
        label={uiText("resetContextConfirm")}
        tone="danger"
        size={size}
        busy={busy()}
        disabled={disabled()}
        onPress={() => void reset()}
      />
    </>
  );
  return (
    <Modal
      title={uiText("resetContextTitle", { name: props.conversation.name })}
      phone={props.phone}
      sheet={props.phone}
      plainSheetHeader={props.phone}
      overPhoneNavigation
      hideHeader={props.phone}
      compact={!props.phone}
      titleWeight={weight.regular}
      dismissible={!busy()}
      onClose={props.onClose}
    >
      <View style={{ paddingTop: space[8], gap: space[8] }}>
        {body()}
        <View
          style={{
            ...row,
            gap: space[8],
            justifyContent: "flex-end",
            paddingTop: space[12],
          }}
        >
          {actions(props.phone ? control.touch : control.md)}
        </View>
      </View>
    </Modal>
  );
}
