import type {
  createPermissionReading,
  MacPermission,
  PermissionReading,
  PermissionState,
} from "../../services/mac-permissions";
import { signal, View } from "nsh";
import { colors, Icon, Label, row } from "../../components";
import { StatusDot } from "../../components/status-dot";
import { icon, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import {
  macPermissions,
  openPermissionSettings,
  openPrivacySettings,
  requestable,
  requestPermission,
} from "../../services/mac-permissions";
import { logProblem } from "../../services/problem-text";
import { Button } from "../../ui";
import { SectionHeader } from "./section";

type MessageKey = Parameters<typeof uiText>[0];

/** The state's slot, wide enough for its longest name, so the states line up down the list. */
const stateWidth = 72;
/** The button's slot, kept in every row so the states line up with or without it. */
const actionWidth = 168;

/** Its name, what in Eta needs it, the page of System Settings its button opens, and the way
 * from that page to its switch. */
const permissionText = {
  notifications: {
    name: "macPermissionNotifications",
    use: "macPermissionNotificationsUse",
    open: "macPermissionOpenNotifications",
    path: "macPermissionNotificationsPath",
  },
  desktop: {
    name: "macPermissionDesktop",
    use: "macPermissionDesktopUse",
    open: "macPermissionOpenFiles",
    path: "macPermissionDesktopPath",
  },
  documents: {
    name: "macPermissionDocuments",
    use: "macPermissionDocumentsUse",
    open: "macPermissionOpenFiles",
    path: "macPermissionDocumentsPath",
  },
  downloads: {
    name: "macPermissionDownloads",
    use: "macPermissionDownloadsUse",
    open: "macPermissionOpenFiles",
    path: "macPermissionDownloadsPath",
  },
  localNetwork: {
    name: "macPermissionLocalNetwork",
    use: "macPermissionLocalNetworkUse",
    open: "macPermissionOpenPrivacy",
    path: "macPermissionLocalNetworkPath",
  },
} as const satisfies Record<
  MacPermission,
  { name: MessageKey; use: MessageKey; open: MessageKey; path: MessageKey }
>;

/** What the row says of it. One macOS has not been asked about is not allowed, like one that was
 * never used; one macOS says nothing of has no word. */
const stateText = {
  granted: "macPermissionGranted",
  denied: "macPermissionDenied",
  notDetermined: "macPermissionNotAllowed",
  notUsed: "macPermissionNotAllowed",
  unknown: undefined,
} as const satisfies Record<PermissionState, MessageKey | undefined>;

/** What macOS lets Eta.app do on this Mac, each with what needs it. One macOS has not asked about
 * has an Allow button that raises its prompt, on the user's press; one turned down has a button
 * to its page of System Settings and the way from there to its switch; the local network, which
 * macOS reports nothing of until Eta reaches a host on it, says only what needs it. They are read
 * again when the app comes back to the front. A build macOS reports none of them to (a
 * development build) says so and points to Privacy & Security instead. */
export function MacPermissionList(props: {
  phone: boolean;
  /** What macOS says of each, read while the page is open. */
  permissions: ReturnType<typeof createPermissionReading>;
}) {
  const c = colors();
  const permissions = props.permissions;
  /** macOS reports nothing to this build: it does not report notifications, the one it is asked. */
  const unreported = () =>
    permissions.reading("notifications")?.state === "unknown";
  /** The last press did not open System Settings. */
  const failed = signal(false);
  async function openPrivacy() {
    failed.set(false);
    try {
      if (await openPrivacySettings()) return;
    } catch (error) {
      logProblem(error);
    }
    failed.set(true);
  }
  return (
    <>
      <SectionHeader title={uiText("macPermissions")} phone={props.phone} />
      <If
        when={unreported()}
        else={
          <Each of={[...macPermissions]} key={(name) => name}>
            {(name) => (
              <PermissionRow
                name={name()}
                reading={permissions.reading(name())}
                phone={props.phone}
                onRequest={async () => {
                  await requestPermission(name());
                  await permissions.check();
                }}
              />
            )}
          </Each>
        }
      >
        <View
          style={{
            ...row,
            gap: space[16],
            paddingHorizontal: space[16],
            paddingVertical: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <Label variant="small" tone="muted">
              {uiText("macPermissionUnreported")}
            </Label>
            <If when={failed()}>
              <Label variant="small" tone="red">
                {uiText("macPermissionSettingsDidNotOpen")}
              </Label>
            </If>
          </View>
          <Button
            label={uiText("macPermissionOpenSettings")}
            end="external"
            onPress={() => void openPrivacy()}
          />
        </View>
      </If>
    </>
  );
}

function PermissionRow(props: {
  name: MacPermission;
  reading: PermissionReading | undefined;
  phone: boolean;
  /** Raises macOS's prompt for it and reads what it answered. */
  onRequest: () => Promise<void>;
}) {
  const c = colors();
  const text = () => permissionText[props.name];
  const title = () => uiText(text().name);
  const state = () => props.reading?.state;
  /** macOS has not asked yet, and the app can ask on the user's press. */
  const askable = () =>
    (state() === "notDetermined" || state() === "notUsed") &&
    requestable(props.name);
  const asking = signal(false);
  async function request() {
    asking.set(true);
    try {
      await props.onRequest();
    } catch (error) {
      logProblem(error);
    } finally {
      asking.set(false);
    }
  }
  /** The last press did not open System Settings. */
  const failed = signal(false);
  async function openSettings() {
    failed.set(false);
    try {
      if (await openPermissionSettings(props.name)) return;
    } catch (error) {
      logProblem(error);
    }
    failed.set(true);
  }
  const word = () => {
    const current = state();
    return current && stateText[current];
  };
  /** macOS said no and will not ask again: the switch is in System Settings. One macOS says
   * nothing of gets no button: before macOS has asked, Eta is not in its list. */
  const inSettings = () => state() === "denied";
  const mark = () => (
    <View
      style={{
        ...row,
        gap: space[4],
        width: props.phone ? undefined : stateWidth,
        flexShrink: 0,
      }}
    >
      <If when={word()}>
        {(key) => (
          <>
            <If when={state() === "granted"}>
              <Icon name="check" size={icon.sm} tone="muted" />
            </If>
            <If when={state() === "denied"}>
              <StatusDot color={c().red} />
            </If>
            <Label
              variant="small"
              tone={
                state() === "granted"
                  ? "muted"
                  : state() === "denied"
                    ? "red"
                    : "ink"
              }
              lines={1}
            >
              {uiText(key())}
            </Label>
          </>
        )}
      </If>
    </View>
  );
  return (
    <View
      style={{
        flexShrink: 0,
        justifyContent: "center",
        minHeight: props.phone ? space[48] : space[40],
        gap: space[2],
        paddingHorizontal: space[16],
        paddingVertical: space[8],
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <View style={{ ...row, gap: space[16] }}>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label>{title()}</Label>
          <Label variant="small" tone="muted">
            {uiText(text().use)}
          </Label>
          <If when={props.phone}>{mark()}</If>
        </View>
        <If when={!props.phone}>{mark()}</If>
        <View
          style={{
            width: props.phone ? undefined : actionWidth,
            flexShrink: 0,
            alignItems: "flex-start",
          }}
        >
          <If when={askable()}>
            <Button
              label={uiText("macPermissionRequest")}
              accessibilityLabel={uiText("macPermissionRequestFor", {
                name: title(),
              })}
              tone="primary"
              busy={asking()}
              onPress={() => void request()}
            />
          </If>
          <If when={inSettings()}>
            <Button
              label={uiText(text().open)}
              accessibilityLabel={uiText("macPermissionOpenSettingsFor", {
                name: title(),
              })}
              icon={props.phone ? "external" : undefined}
              end={props.phone ? undefined : "external"}
              iconOnly={props.phone}
              tooltip={props.phone ? uiText(text().open) : undefined}
              onPress={() => void openSettings()}
            />
          </If>
        </View>
      </View>
      <If when={inSettings()}>
        <Label variant="small" tone="muted">
          {uiText(text().path)}
        </Label>
      </If>
      <If when={failed()}>
        <Label variant="small" tone="red">
          {uiText("macPermissionSettingsDidNotOpen")}
        </Label>
      </If>
    </View>
  );
}
