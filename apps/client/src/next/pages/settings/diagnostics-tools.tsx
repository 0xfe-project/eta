import { signal, View } from "nsh";
import { diagnosticsApi } from "../../../api/domains/diagnostics";
import { queryErrorText } from "../../../api/eta-query";
import { useSubmit } from "../../../api/use-submit";
import { uiText } from "../../../i18n";
import { ElementPicking } from "../../../shared/element-picker-context";
import { space } from "../../../shared/tokens";
import { Modal, NextText } from "../../ui";
import {
  SetButton,
  SetRow,
  SetSection,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

const clearModalWidth = 440;

/**
 * Diagnostics Tools tab: Element Picker toggle and host log/run cleanup.
 */
export function ToolsTab(props: { onCleared: () => void }) {
  const picker = ElementPicking();
  const clearing = signal(false);
  const clear = useSubmit(diagnosticsApi.mutations.clear, {
    errorPolicy: "inline",
  });
  const clearError = () => queryErrorText(clear.error());

  const confirmClear = () =>
    void clear.run(
      {},
      {
        onSuccess: () => {
          clearing.set(false);
          props.onCleared();
        },
      },
    );

  return (
    <View testID="next-diagnostics-tab-tools" style={{ gap: space[20] }}>
      <SetSection
        searchRowId="diagnostics-element-picker"
        title={uiText("toolsInterface")}
      >
        <SetRow
          title={uiText("elementPicker")}
          description={
            picker
              ? uiText("elementPickerHint", { keys: picker.keys })
              : uiText("diagnosticsUnsupported")
          }
          trailing={
            <SetToggle
              testID="next-diagnostics-picker-toggle"
              checked={Boolean(picker?.enabled())}
              disabled={!picker}
              label={uiText("elementPicker")}
              onChange={(on) => picker?.set(on)}
            />
          }
        />
      </SetSection>

      <SetSection
        searchRowId="diagnostics-tools"
        title={uiText("toolsCleanup")}
      >
        <SetRow
          title={uiText("toolsClear")}
          description={uiText("diagnosticsClearBody")}
          trailing={
            <SetButton
              testID="next-diagnostics-clear-btn"
              label={uiText("diagnosticsClear")}
              tone="danger"
              onPress={() => {
                clear.clearError();
                clearing.set(true);
              }}
            />
          }
        />
      </SetSection>

      <If when={clearing()}>
        <Modal
          testID="next-diagnostics-clear-modal"
          title={uiText("diagnosticsClearTitle")}
          width={clearModalWidth}
          onClose={() => clearing.set(false)}
          footer={
            <>
              <SetButton
                label={uiText("cancel")}
                onPress={() => clearing.set(false)}
              />
              <SetButton
                testID="next-diagnostics-clear-confirm-btn"
                label={uiText("diagnosticsClearConfirm")}
                tone="danger"
                busy={clear.pending()}
                onPress={confirmClear}
              />
            </>
          }
        >
          <View style={{ gap: space[12] }}>
            <NextText variant="small" tone="mutedInk">
              {uiText("diagnosticsClearBody")}
            </NextText>
            <If when={clearError()}>
              {(err) => <SetStatusBanner tone="red" text={err()} />}
            </If>
          </View>
        </Modal>
      </If>
    </View>
  );
}
