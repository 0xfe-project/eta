import { View } from "nsh";
import { uiText } from "../../i18n";
import { colors, focusRing, isDarkCanvas, row } from "../../shared/theme";
import {
  control,
  nextShadow,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { NextText } from "../ui";

// design-value: calm status dot diameter in reconnecting banner
const dotSize = 7;

/**
 * Calm, non-intrusive top banner shown in `NextWorkspace` when the host
 * connection drops. Keeps layout steady and offers direct Retry / Change host actions.
 */
export function NextReconnectingBanner(props: {
  onReconnect?: () => void;
  onConnect: () => void;
}) {
  const c = colors();
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  return (
    <View
      testID="next-reconnecting-banner"
      accessibilityLiveRegion="polite"
      style={{
        ...row,
        flexShrink: 0,
        paddingVertical: space[8],
        paddingHorizontal: space[16],
        gap: space[8],
        backgroundColor: c().selected,
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <View
        style={{
          width: dotSize,
          height: dotSize,
          borderRadius: radius.pill,
          backgroundColor: c().warning,
          flexShrink: 0,
        }}
      />
      <NextText variant="small" tone="ink" style={{ flex: 1 }}>
        {uiText("connectionLostReconnecting")}
      </NextText>
      <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
        <If when={props.onReconnect}>
          {(retry) => (
            <View
              testID="next-reconnecting-retry-btn"
              role="button"
              accessibilityLabel={uiText("retry")}
              onPress={() => retry()()}
              hoverStyle={{ backgroundColor: c().surface }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().canvas,
                boxShadow: [...shadowSet().btn],
                cursor: "pointer",
              }}
            >
              <NextText variant="caption" tone="ink" weight={weight.medium}>
                {uiText("retry")}
              </NextText>
            </View>
          )}
        </If>
        <View
          testID="next-reconnecting-change-host-btn"
          role="button"
          accessibilityLabel={uiText("changeHost")}
          onPress={props.onConnect}
          hoverStyle={{ backgroundColor: c().surface }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            height: control.sm,
            paddingHorizontal: space[12],
            borderRadius: radius.md,
            backgroundColor: c().canvas,
            boxShadow: [...shadowSet().btn],
            cursor: "pointer",
          }}
        >
          <NextText variant="caption" tone="ink" weight={weight.medium}>
            {uiText("changeHost")}
          </NextText>
        </View>
      </View>
    </View>
  );
}
