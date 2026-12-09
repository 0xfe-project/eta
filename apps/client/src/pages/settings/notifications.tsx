import type { NotificationPermission } from "nsh";
import { cleanup, effect, signal, View } from "nsh";
import {
  Button,
  colors,
  grow,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { ToggleSwitch } from "../../components/toggle-switch";
import { space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { createPermissionReading, onMac } from "../../services/mac-permissions";
import { askPermission, permission } from "../../services/system-notifications";
import { MacPermissionList } from "./permissions";
import { SectionHeader } from "./section";

type PermissionReading = ReturnType<typeof createPermissionReading>;

/** Settings › Notifications: the switch, and on the macOS app what macOS lets Eta do. The two read
 * macOS's answer for notifications from the same reading, so an answer given to one shows in the
 * other. */
export function NotificationsPage(props: {
  phone: boolean;
  enabled: () => boolean;
  changeEnabled: (on: boolean) => void;
}) {
  const permissions = onMac ? createPermissionReading() : undefined;
  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <NotificationSettings
        phone={props.phone}
        enabled={props.enabled}
        changeEnabled={props.changeEnabled}
        permissions={permissions}
      />
      <If when={permissions}>
        {(reading) => (
          <MacPermissionList phone={props.phone} permissions={reading()} />
        )}
      </If>
    </SmoothScroll>
  );
}

function NotificationSettings(props: {
  phone?: boolean;
  /** Whether the user wants to be told what waits. */
  enabled: () => boolean;
  /** Turns it on or off. */
  changeEnabled: (on: boolean) => void;
  /** The macOS permissions listed under it. */
  permissions?: PermissionReading;
}) {
  const c = colors();
  /** What the system says now: it answers when it is asked, so read it after each request, and
   * after each check of the permissions below. */
  const allowed = signal<NotificationPermission>("unavailable");
  effect(() => {
    void props.permissions?.reading("notifications");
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
    await props.permissions?.check();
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
