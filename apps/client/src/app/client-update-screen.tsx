import type { createClientUpdate } from "../services/client-update";
import { View } from "nsh";
import { colors, dialogWidth, fill, Label, NativeDialog } from "../components";
import { overlaySafeInsets } from "../components/safe-area";
import { space, weight } from "../components/tokens";
import { uiText } from "../i18n";
import { clientUpdate } from "../services/client-update";

/** The whole window while the desktop app replaces itself and opens the new version. The app is
 * about to quit, so nothing behind this is safe to touch; it stays until the process goes away or
 * the install fails and `restarting` clears. */
export function ClientUpdateScreen(
  props: { update?: ReturnType<typeof createClientUpdate> } = {},
) {
  const c = colors();
  const insets = overlaySafeInsets();
  const update = props.update ?? clientUpdate;
  const title = () => {
    const version = update.offer()?.version;
    return version === undefined
      ? uiText("appUpdateScreenTitle")
      : uiText("appUpdateScreenTitleVersion", { version });
  };
  return (
    <If when={update.restarting()}>
      <NativeDialog
        accessibilityLabel={uiText("appUpdateInProgress")}
        style={fill}
        animation="none"
        closeOnEscape={false}
        closeOnBackdropPress={false}
        onOpenChange={() => {}}
      >
        <View
          role="alert"
          testID="app-updating"
          accessibilityLabel={uiText("appUpdateInProgress")}
          style={{
            ...fill,
            // design-value: the app update screen covers every dialog, under toasts
            zIndex: 500,
            backgroundColor: c().canvas,
            justifyContent: "center",
            alignItems: "center",
            paddingTop: insets().top,
            paddingBottom: insets().bottom,
            paddingHorizontal: space[24],
          }}
        >
          <View
            style={{
              width: dialogWidth.md,
              maxWidth: "100%",
              gap: space[16],
            }}
          >
            <View style={{ gap: space[4] }}>
              <Label variant="subtitle" weight={weight.regular}>
                {title()}
              </Label>
              <Label tone="mutedInk">{uiText("appUpdateScreenSub")}</Label>
            </View>
            <Label variant="small" tone="muted">
              {uiText("appUpdateScreenFoot")}
            </Label>
          </View>
        </View>
      </NativeDialog>
    </If>
  );
}
