import type { DiagnosticsStatus } from "@eta/client-contracts";
import { Button, grow, SmoothScroll } from "../../../components";
import { ElementPicking } from "../../../components/element-picker";
import { ToggleSwitch } from "../../../components/toggle-switch";
import { control } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { ListRow } from "../../../ui";
import { formatFileSize } from "../../chat/files/format";
import { Group } from "./group";

/** The element picker's switch, with the keys that copy what the pointer is over. */
export function ElementPickerRow() {
  const picker = ElementPicking();
  return (
    <If when={picker}>
      {(setting) => (
        <Group title={uiText("toolsInterface")}>
          <ListRow
            title={uiText("elementPicker")}
            detail={uiText("elementPickerHint", { keys: setting().keys })}
            trailing={
              <ToggleSwitch
                label={uiText("elementPicker")}
                checked={setting().enabled()}
                onChange={(on) => setting().set(on)}
              />
            }
          />
        </Group>
      )}
    </If>
  );
}

/** Settings › Logs & debugging › Tools: the element picker, and clearing what the host kept. */
export function ToolsPage(props: {
  status: DiagnosticsStatus | undefined;
  phone: boolean;
  /** Asks first; the confirmation is the panel's. */
  onClear: () => void;
}) {
  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <ElementPickerRow />
      <Group title={uiText("toolsCleanup")}>
        <ListRow
          title={uiText("toolsClear")}
          detail={
            props.status
              ? uiText("diagnosticsKept", {
                  size: formatFileSize(props.status.bytes),
                  days: props.status.keepDays,
                })
              : undefined
          }
          trailing={
            <Button
              label={uiText("diagnosticsClear")}
              size={props.phone ? control.md : control.sm}
              onPress={props.onClear}
            />
          }
        />
      </Group>
    </SmoothScroll>
  );
}
