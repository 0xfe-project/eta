import { signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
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
  const host = useHost();
  const picker = ElementPicking();
  const clearing = signal(false);
  const busy = signal(false);
  const clearError = signal<string | undefined>(undefined);

  const confirmClear = async () => {
    busy.set(true);
    clearError.set(undefined);
    try {
      await host.call("diagnostics", "clear", {});
      clearing.set(false);
      props.onCleared();
    } catch (err) {
      clearError.set(problemText(err));
    } finally {
      busy.set(false);
    }
  };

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
                clearError.set(undefined);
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
                busy={busy()}
                onPress={() => void confirmClear()}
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
