import type {
  MacPermission,
  PermissionReading,
  PermissionState,
} from "../../services/mac-permissions";
import { signal, View } from "nsh";
import { colors, Label, row } from "../../components";
import { StatusDot } from "../../components/status-dot";
import { space } from "../../components/tokens";
import { uiText } from "../../i18n";
import {
  createPermissionReading,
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

/** The state's slot, wide enough for its longest name, so the dots line up down the list. */
const stateWidth = 144;
/** The System Settings button's slot, kept in every row so the states line up with or without
 * it. */
const actionWidth = 136;

/** Its name, and what in Eta needs it. */
const permissionText = {
  notifications: {
    name: "macPermissionNotifications",
    use: "macPermissionNotificationsUse",
  },
  desktop: {
    name: "macPermissionDesktop",
    use: "macPermissionDesktopUse",
  },
  documents: {
    name: "macPermissionDocuments",
    use: "macPermissionDocumentsUse",
  },
  downloads: {
    name: "macPermissionDownloads",
    use: "macPermissionDownloadsUse",
  },
  localNetwork: {
    name: "macPermissionLocalNetwork",
    use: "macPermissionLocalNetworkUse",
  },
} as const satisfies Record<
  MacPermission,
  { name: MessageKey; use: MessageKey }
>;

const stateText = {
  granted: "macPermissionGranted",
  denied: "macPermissionDenied",
  notDetermined: "macPermissionNotDetermined",
  notUsed: "macPermissionNotDetermined",
  unknown: "macPermissionUnknown",
} as const satisfies Record<PermissionState, MessageKey>;

const stateTone = {
  granted: "green",
  denied: "warning",
  notDetermined: "strong",
  notUsed: "strong",
  unknown: "strong",
} as const satisfies Record<PermissionState, string>;

/** What macOS lets Eta.app do on this Mac, each with what needs it. Checking it never raises a
 * system prompt: one macOS has not asked about has a Request button that does, on the user's
 * press, and one turned down points to its page of System Settings. A build macOS reports none of them to (a development build) says so and points
 * to Privacy & Security instead. */
export function MacPermissionList(props: { phone: boolean }) {
  const c = colors();
  const permissions = createPermissionReading();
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
      <SectionHeader title={uiText("macPermissions")} phone={props.phone}>
        <If when={!unreported()}>
          <Button
            label={uiText("macPermissionCheckAgain")}
            icon="refresh"
            spinIcon
            busy={permissions.checking()}
            onPress={() => void permissions.check({ readFolders: true })}
          />
        </If>
      </SectionHeader>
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
  const mark = () => (
    <If when={state()}>
      {(current) => (
        <View
          style={{
            ...row,
            gap: space[8],
            width: props.phone ? undefined : stateWidth,
            flexShrink: 0,
          }}
        >
          <StatusDot color={c()[stateTone[current()]]} />
          <Label variant="small" tone="muted" lines={1}>
            {uiText(stateText[current()])}
          </Label>
        </View>
      )}
    </If>
  );
  return (
    <View
      style={{
        ...row,
        flexShrink: 0,
        minHeight: props.phone ? space[48] : space[40],
        gap: space[16],
        paddingHorizontal: space[16],
        paddingVertical: space[8],
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
        <Label>{title()}</Label>
        <Label variant="small" tone="muted">
          {uiText(text().use)}
        </Label>
        <If when={failed()}>
          <Label variant="small" tone="red">
            {uiText("macPermissionSettingsDidNotOpen")}
          </Label>
        </If>
        <If when={props.phone}>{mark()}</If>
      </View>
      <If when={!props.phone}>{mark()}</If>
      <View
        style={{
          width: props.phone ? undefined : actionWidth,
          flexShrink: 0,
          alignItems: "flex-end",
        }}
      >
        <If when={askable()}>
          <Button
            label={uiText("macPermissionRequest")}
            accessibilityLabel={uiText("macPermissionRequestFor", {
              name: title(),
            })}
            busy={asking()}
            onPress={() => void request()}
          />
        </If>
        <If when={state() === "denied" || state() === "unknown"}>
          <Button
            label={uiText("macPermissionOpenSettings")}
            accessibilityLabel={uiText("macPermissionOpenSettingsFor", {
              name: title(),
            })}
            icon={props.phone ? "external" : undefined}
            end={props.phone ? undefined : "external"}
            iconOnly={props.phone}
            tooltip={
              props.phone ? uiText("macPermissionOpenSettings") : undefined
            }
            onPress={() => void openSettings()}
          />
        </If>
      </View>
    </View>
  );
}
