import { signal, View } from "nsh";
import { pluginsApi } from "../../api/domains/plugins";
import { useSubmit } from "../../api/use-submit";
import { Button, Label, Modal } from "../../components";
import { space } from "../../components/tokens";
import { uiText } from "../../i18n";

/**
 * Asks before a toolkit is disconnected on Composio, which cannot be undone there, and then does
 * it. The market's detail and the installed page's group both open this one dialog, so there is
 * one operation. When Composio cannot do it the dialog stays, with a line that says only that.
 */
export function ComposioDisconnect(props: {
  slug: string;
  name: string;
  phone: boolean;
  onDone: () => void;
  onClose: () => void;
}) {
  const disconnect = useSubmit(pluginsApi.mutations.composioDisconnect, {
    errorPolicy: "inline",
  });
  const failed = signal(false);
  function run() {
    if (disconnect.pending()) return;
    failed.set(false);
    void disconnect.run(
      { slug: props.slug },
      {
        onSuccess: (done) => {
          if (done.status === "ready") props.onDone();
          else failed.set(true);
        },
        onError: () => failed.set(true),
      },
    );
  }
  return (
    <Modal
      title={uiText("composioDisconnectTitle", { name: props.name })}
      // design-value: dialog width, as the other disconnect-style dialogs
      width={432}
      phone={props.phone}
      sheet={props.phone}
      overPhoneNavigation
      modalFocus
      dismissible={!disconnect.pending()}
      onClose={props.onClose}
    >
      {/* design-value: 10px between the dialog's lines, not on the space scale */}
      <View style={{ padding: space[16], gap: 10 }}>
        <Label>{uiText("composioDisconnectBody", { name: props.name })}</Label>
        <If when={failed()}>
          <Label tone="red">{uiText("composioDisconnectFailed")}</Label>
        </If>
        <Button
          label={uiText("composioDisconnectConfirm")}
          tone="danger"
          disabled={disconnect.pending()}
          onPress={run}
        />
        <Button
          label={uiText("cancel")}
          tone="ghost"
          disabled={disconnect.pending()}
          onPress={props.onClose}
        />
      </View>
    </Modal>
  );
}
