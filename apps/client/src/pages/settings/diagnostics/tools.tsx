import { ElementPicking } from "../../../components/element-picker";
import { ToggleSwitch } from "../../../components/toggle-switch";
import { uiText } from "../../../i18n";
import { ListRow } from "../../../ui";

/** What looks at the app itself, on this device and whatever the host. */
export function ToolsPage(_props: { phone: boolean }) {
  const picker = ElementPicking();
  return (
    <If when={picker}>
      {(setting) => (
        <ListRow
          title={uiText("elementPicker")}
          detail={uiText("elementPickerHint", { keys: setting().keys })}
          trailing={
            <ToggleSwitch
              label={uiText("elementPicker")}
              checked={setting().enabled()}
              onChange={setting().set}
            />
          }
        />
      )}
    </If>
  );
}
