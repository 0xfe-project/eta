/** Sidebar conversation menu and confirmations. Only groups offer rename and archive. */
import type { ConversationSummary } from "@eta/client-contracts";
import type { Point } from "nsh";
import { View } from "nsh";
import { ActionItem, Button, Label, Modal, row } from "../components";
import { FieldDialog } from "../components/field-dialog";
import { MenuFrame } from "../components/menu";
import { colors } from "../components/theme";
import { control, shadow, space, weight } from "../components/tokens";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import {
  useArchiveGroup,
  useContextReset,
  useRenameGroup,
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
  const { name, error, valid, busy, edit, save } = useRenameGroup(props);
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
      onChange={edit}
      onSave={save}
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
  const { busy, running, archive } = useArchiveGroup(props);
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
                onPress={archive}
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
            onPress={archive}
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
        onPress={reset}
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
