import type { MessageView } from "@eta/client-contracts";
import { View } from "nsh";
import {
  createInsertInput,
  InsertInputField,
  openInsertDraft,
} from "../../app/insert-input";
import { Button, colors, Label, row } from "../../components";
import { control, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";

/**
 * The words to add to a turn that is still running, in the popover under the
 * message or card it answers: the chat's text (`chatText`: formatted, long pastes
 * folded; no `@` and no files, a steer carries text to the agents already
 * replying), who it goes to and the Insert button. Its draft is kept per
 * target row, so closing the popover loses nothing.
 */
/** The insert popover: its width, the room it keeps while its draft loads, its editor's bounds. */
const popoverWidth = 288;
const placeholderHeight = 120;
const editorHeight = { min: 72, max: 200 } as const;

export function InsertMessage(props: {
  message: MessageView;
  recipients: () => string[];
  initialRecipients: string[];
  phone: boolean;
  onClose: () => void;
  onLate: () => void;
}) {
  const host = useHost();
  const store = openInsertDraft(
    host.address()?.origin,
    props.message.conversationId,
    props.message.id,
  );
  return (
    <If
      when={store.ready()}
      else={<View style={{ width: popoverWidth, height: placeholderHeight }} />}
    >
      {() => <InsertBody {...props} store={store} />}
    </If>
  );
}

function InsertBody(props: {
  message: MessageView;
  recipients: () => string[];
  initialRecipients: string[];
  phone: boolean;
  onClose: () => void;
  onLate: () => void;
  store: ReturnType<typeof openInsertDraft>;
}) {
  const c = colors();
  const input = createInsertInput({
    message: props.message,
    recipients: props.recipients,
    initialRecipients: props.initialRecipients,
    store: props.store,
    onClose: props.onClose,
    onLate: props.onLate,
  });

  return (
    <View testID="insert-popover" style={{ width: popoverWidth }}>
      <View style={{ padding: space[8], gap: space[4] }}>
        <If when={input.tooLong()}>
          <Label variant="caption" tone="warning">
            {uiText("composerTooLong")}
          </Label>
        </If>
        <InsertInputField
          controller={input}
          label={uiText("insertMessage")}
          placeholder={uiText("addToThisTurn")}
          autoFocus
          variant="small"
          minHeight={editorHeight.min}
          maxHeight={editorHeight.max}
          padding={{
            top: space[8],
            bottom: space[8],
            left: space[8],
            right: space[8],
          }}
          style={{ borderWidth: 1, borderColor: c().border }}
        />
      </View>
      <If when={input.error()}>
        <Label
          variant="caption"
          tone="red"
          style={{ paddingHorizontal: space[8], paddingBottom: space[8] }}
        >
          {input.error()}
        </Label>
      </If>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          paddingHorizontal: space[8],
          paddingBottom: space[8],
        }}
      >
        <Label variant="caption" tone="faint" lines={1} style={{ flex: 1 }}>
          {props.phone || !input.enterSends
            ? uiText("to", { join: input.names() })
            : uiText("insertHint", { names: input.names() })}
        </Label>
        <Button
          label={uiText("insert")}
          size={control.sm}
          labelTone={input.canSend() ? "ink" : "faint"}
          dimDisabled={false}
          disabled={!input.canSend()}
          busy={input.sending()}
          onPress={() => void input.send()}
        />
      </View>
    </View>
  );
}
