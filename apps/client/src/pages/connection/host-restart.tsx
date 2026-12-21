import type { UpgradeStatusView } from "@eta/client-contracts";
import type { light } from "../../components/theme";
import type { HostRestartStepState } from "../../shared/host-restart-state";
import { View } from "nsh";
import {
  Button,
  colors,
  dialogWidth,
  fill,
  Label,
  NativeDialog,
  row,
} from "../../components";
import { overlaySafeInsets } from "../../components/safe-area";
import { dotSize, StatusDot } from "../../components/status-dot";
import { space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import {
  buildHostRestartSteps,
  formatUpgradeElapsed,
  useHostRestartController,
} from "../../shared/host-restart-state";

export function HostRestartScreen(props: { onConnect: () => void }) {
  const host = useHost();
  const c = colors();
  const insets = overlaySafeInsets();
  const ctrl = useHostRestartController(host);

  const mark = (state: HostRestartStepState) => {
    if (state === "done")
      return (
        <Label variant="small" tone="green">
          ✓
        </Label>
      );
    const tone: keyof typeof light =
      state === "failed" ? "red" : state === "restoring" ? "warning" : "blue";
    return state === "todo" ? (
      <View
        style={{
          width: dotSize,
          height: dotSize,
          borderWidth: 1,
          borderColor: c().strong,
        }}
      />
    ) : (
      <StatusDot color={c()[tone]} />
    );
  };

  const stepList = (shown: UpgradeStatusView) => (
    <View
      testID="update-screen-steps"
      style={{
        gap: space[4],
        paddingVertical: space[12],
        borderTopWidth: 1,
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <Each
        of={buildHostRestartSteps(shown, ctrl.downloaded())}
        key={(step) => step.text}
      >
        {(step) => (
          <View style={{ ...row, gap: space[8] }}>
            <View style={{ width: space[16], alignItems: "center" }}>
              {mark(step().state)}
            </View>
            <Label
              variant="small"
              tone={
                step().state === "current" || step().state === "restoring"
                  ? "ink"
                  : step().state === "todo"
                    ? "faint"
                    : "muted"
              }
            >
              {step().text}
            </Label>
          </View>
        )}
      </Each>
    </View>
  );

  return (
    <If when={ctrl.shown()}>
      {(current) => (
        // A dialog of its own: Settings (and any other focused dialog) is a native layer over the
        // window, and only a layer opened after it covers it.
        <NativeDialog
          accessibilityLabel={uiText("hostUpdateInProgress")}
          style={fill}
          animation="none"
          closeOnEscape={false}
          closeOnBackdropPress={false}
          onOpenChange={() => {}}
        >
          <View
            role="alert"
            testID="host-updating"
            accessibilityLabel={uiText("hostUpdateInProgress")}
            style={{
              ...fill,
              // design-value: the update screen covers an open dialog (layer.modal), under toasts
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
              <>
                <If when={ctrl.running()}>
                  <View style={{ gap: space[4] }}>
                    <Label variant="subtitle" weight={weight.regular}>
                      {current().to
                        ? uiText("updateScreenTitle", { version: current().to })
                        : uiText("updatingTheHost")}
                    </Label>
                    <Label tone="mutedInk">
                      {ctrl.slow()
                        ? uiText("updateScreenSlowSub")
                        : current().phase === "rolling-back"
                          ? uiText("updateScreenRollingBack", {
                              version: current().from,
                            })
                          : uiText("updateScreenSub")}
                    </Label>
                  </View>
                  {stepList(current())}
                  <If
                    when={ctrl.slow()}
                    else={
                      <Label variant="small" tone="muted" tabular>
                        {uiText("updateScreenFoot", {
                          elapsed: formatUpgradeElapsed(ctrl.elapsedMs()),
                        })}
                      </Label>
                    }
                  >
                    <View testID="update-slow" style={{ gap: space[12] }}>
                      <View
                        style={{
                          ...row,
                          alignItems: "flex-start",
                          gap: space[8],
                          paddingVertical: space[8],
                          paddingHorizontal: space[12],
                          borderWidth: 1,
                          borderColor: c().strong,
                        }}
                      >
                        <View style={{ paddingTop: space[4] }}>
                          <StatusDot color={c().warning} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                          <Label variant="small" weight={weight.regular}>
                            {uiText("updateSlowTitle")}
                          </Label>
                          <Label variant="small" tone="mutedInk">
                            {uiText("updateSlowBody")}
                          </Label>
                        </View>
                      </View>
                      <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                        <Button
                          label={uiText("changeHost")}
                          onPress={props.onConnect}
                        />
                        <Label variant="small" tone="muted" tabular>
                          {uiText("updateStillTrying", {
                            elapsed: formatUpgradeElapsed(ctrl.elapsedMs()),
                          })}
                        </Label>
                      </View>
                    </View>
                  </If>
                </If>
                <If when={current().state === "done"}>
                  <View style={{ gap: space[4] }}>
                    <Label variant="subtitle" weight={weight.regular}>
                      {uiText("updateDoneTitle", {
                        version: current().to ?? "",
                      })}
                    </Label>
                    <Label tone="mutedInk">
                      {uiText("updateScreenReconnecting")}
                    </Label>
                  </View>
                  {stepList(current())}
                  <Label variant="small" tone="muted">
                    {uiText("updateScreenBackSoon")}
                  </Label>
                </If>
                <If when={current().state === "rolled-back"}>
                  <View style={{ gap: space[4] }}>
                    <Label variant="subtitle" weight={weight.regular}>
                      {uiText("updateRolledBackScreenTitle", {
                        version: current().to ?? "",
                      })}
                    </Label>
                    <Label tone="mutedInk">
                      {uiText("updateRolledBackScreenBody", {
                        from: current().from,
                      })}
                    </Label>
                  </View>
                  <View
                    style={{
                      gap: space[12],
                      paddingTop: space[12],
                      borderTopWidth: 1,
                      borderColor: c().border,
                    }}
                  >
                    <If when={current().error}>
                      {(error) => (
                        <View
                          style={{
                            ...row,
                            alignItems: "flex-start",
                            gap: space[8],
                          }}
                        >
                          <View style={{ paddingTop: space[4] }}>
                            <StatusDot color={c().warning} />
                          </View>
                          <Label
                            variant="small"
                            tone="mutedInk"
                            style={{ flex: 1 }}
                          >
                            {error()}
                          </Label>
                        </View>
                      )}
                    </If>
                    <View style={row}>
                      <Button
                        label={uiText("backToEta")}
                        tone="primary"
                        onPress={() => ctrl.dismiss(current().id)}
                      />
                    </View>
                  </View>
                </If>
                <If when={current().state === "broken"}>
                  <View style={{ gap: space[4] }}>
                    <Label variant="subtitle" weight={weight.regular}>
                      {uiText("updateBrokenTitle")}
                    </Label>
                    <Label tone="mutedInk">
                      {uiText("updateBrokenBody", {
                        to: current().to ?? "",
                        from: current().from,
                      })}
                    </Label>
                  </View>
                  <View
                    style={{
                      gap: space[12],
                      paddingTop: space[12],
                      borderTopWidth: 1,
                      borderColor: c().border,
                    }}
                  >
                    <If when={current().error}>
                      {(error) => (
                        <View
                          style={{
                            ...row,
                            alignItems: "flex-start",
                            gap: space[8],
                          }}
                        >
                          <View style={{ paddingTop: space[4] }}>
                            <StatusDot color={c().red} />
                          </View>
                          <Label
                            variant="small"
                            tone="mutedInk"
                            style={{ flex: 1 }}
                          >
                            {error()}
                          </Label>
                        </View>
                      )}
                    </If>
                    <View style={{ gap: space[2] }}>
                      <Label variant="small">{uiText("updateWhatToDo")}</Label>
                      <Label variant="small" tone="mutedInk">
                        {uiText("updateBrokenNext")}
                      </Label>
                    </View>
                    <View style={{ ...row, gap: space[8] }}>
                      <Button
                        label={uiText("reconnect")}
                        tone="primary"
                        onPress={() => {
                          ctrl.dismiss(current().id);
                          host.retry();
                        }}
                      />
                      <Button
                        label={uiText("changeHost")}
                        onPress={props.onConnect}
                      />
                    </View>
                  </View>
                </If>
              </>
            </View>
          </View>
        </NativeDialog>
      )}
    </If>
  );
}
