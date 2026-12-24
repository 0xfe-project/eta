import { View } from "nsh";
import { uiText } from "../i18n";
import { canHover } from "../shared/pointer";
import { toastMotion } from "../shared/toast-motion";
import {
  activeToasts,
  dismissToast,
  runToastAction,
} from "../shared/toast-store";
import { StatusDot } from "./status-dot";
import { ChromeText, Label } from "./text";
import { colors, focusRing, row, textFaces } from "./theme";
import { shadow, space, weight } from "./tokens";

export { hasToasts, showToast } from "../shared/toast-store";

const toastWidth = 356;

/** Pure presentational stack of active toasts, positioned by `NotificationHost`. */
export function ToastStack(props: { phone: () => boolean }) {
  const c = colors();
  const type = textFaces();
  return (
    <If when={activeToasts().length > 0}>
      <View
        accessibilityLiveRegion="polite"
        style={{
          alignItems: props.phone() ? "stretch" : "center",
          gap: space[8],
          pointerEvents: "box-none",
        }}
      >
        <Each of={activeToasts()} key={(toast) => toast.id}>
          {(toast) => {
            const presence = toastMotion(toast().id);
            return (
              <View
                role="alert"
                testID="toast"
                accessibilityLabel={[toast().title, toast().body]
                  .filter(Boolean)
                  .join(". ")}
                accessibilityHint={uiText("dismiss")}
                onPress={() => dismissToast(toast().id)}
                style={{
                  ...row,
                  alignItems: "flex-start",
                  width: props.phone() ? "100%" : toastWidth,
                  maxWidth: "100%",
                  gap: space[8],
                  paddingVertical: space[12],
                  paddingHorizontal: space[16],
                  borderWidth: 1,
                  borderColor: c().border,
                  backgroundColor: c().canvas,
                  boxShadow: [shadow.float],
                  cursor: "pointer",
                  pointerEvents: "auto",
                  ...presence,
                }}
              >
                <View
                  style={{
                    height: type("small").line,
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <StatusDot
                    testID="toast-dot"
                    color={c()[toast().tone ?? "green"]}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <Label variant="small" weight={weight.regular}>
                    {toast().title}
                  </Label>
                  <If when={toast().body}>
                    {(body) => (
                      <Label variant="small" tone="mutedInk">
                        {body()}
                      </Label>
                    )}
                  </If>
                </View>
                <If when={toast().action}>
                  {(action) => (
                    <View
                      role="button"
                      accessibilityLabel={action().label}
                      onPress={() => runToastAction(toast().id)}
                      hoverStyle={
                        canHover ? { backgroundColor: c().selected } : undefined
                      }
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        alignSelf: "center",
                        paddingHorizontal: space[8],
                        paddingVertical: space[4],
                        cursor: "pointer",
                      }}
                    >
                      <ChromeText>
                        <Label variant="small" weight={weight.strong}>
                          {action().label}
                        </Label>
                      </ChromeText>
                    </View>
                  )}
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    </If>
  );
}
