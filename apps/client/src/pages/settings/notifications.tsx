import type { NotificationPermission } from "nsh";
import { cleanup, effect, signal, View } from "nsh";
import { Button, colors, Label, row } from "../../components";
import { ToggleSwitch } from "../../components/toggle-switch";
import { space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { onMac } from "../../services/mac-permissions";
import { askPermission, permission } from "../../services/system-notifications";
import { SectionHeader } from "./section";

export function NotificationSettings(props: {
  phone?: boolean;
  /** Whether the user wants to be told what waits. */
  enabled: () => boolean;
  /** Turns it on or off. */
  changeEnabled: (on: boolean) => void;
}) {
  const c = colors();
  /** What the system says now: it answers when it is asked, so read it after each request. */
  const allowed = signal<NotificationPermission>("unavailable");
  effect(() => {
    let current = true;
    void permission()
      .then((value) => {
        if (current) allowed.set(value);
      })
      .catch(() => {});
    cleanup(() => {
      current = false;
    });
  });
  const rowStyle = {
    ...row,
    minHeight: space[40],
    gap: space[16],
    paddingHorizontal: space[16],
    paddingVertical: space[8],
    borderBottomWidth: 1,
    borderColor: c().border,
  };
  async function ask() {
    try {
      allowed.set(await askPermission());
    } catch {
      allowed.set("unavailable");
    }
  }
  const hint = () => {
    const state = allowed();
    if (state === "unavailable") return uiText("notificationsUnavailable");
    if (state === "denied") return uiText("notificationsDenied");
    return uiText("notifyWhenWaitingHint");
  };
  return (
    <View style={{ flexShrink: 0 }}>
      {/* The macOS app lists its permissions under this, each with its own button. */}
      <If when={onMac}>
        <SectionHeader
          title={uiText("macPermissionNotifications")}
          phone={props.phone}
        />
      </If>
      <View style={rowStyle}>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label>{uiText("notifyWhenWaiting")}</Label>
          <Label variant="small" tone="muted">
            {hint()}
          </Label>
        </View>
        <ToggleSwitch
          label={uiText("notifyWhenWaiting")}
          checked={props.enabled()}
          onChange={(checked) => {
            props.changeEnabled(checked);
            // The system only asks on a user action, so request now while this switch is tapped.
            if (checked && allowed() === "default") void ask();
          }}
        />
      </View>
      <If when={!onMac && allowed() === "default"}>
        <View style={rowStyle}>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label>{uiText("allowNotifications")}</Label>
            <Label variant="small" tone="muted">
              {uiText("allowNotificationsHint")}
            </Label>
          </View>
          <Button
            label={uiText("allowNotifications")}
            icon="bell"
            onPress={() => void ask()}
          />
        </View>
      </If>
    </View>
  );
}
