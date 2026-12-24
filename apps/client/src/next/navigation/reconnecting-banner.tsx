import { View } from "nsh";
import { uiText } from "../../i18n";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import {
  control,
  layer,
  opacity,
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
  topOffset?: number;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  return (
    <View
      testID="next-reconnecting-banner"
      accessibilityLiveRegion="polite"
      style={{
        ...row,
        position: "absolute",
        top: props.topOffset ?? space[8],
        left: space[16],
        right: space[16],
        zIndex: layer.toast,
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        gap: space[8],
        borderRadius: radius.lg,
        ...el().popoverStyle,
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
              hoverStyle={{ backgroundColor: el().cardHover }}
              activeStyle={{
                backgroundColor: el().cardHover,
                opacity: opacity.hover,
              }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                ...el().cardStyle,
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
          hoverStyle={{ backgroundColor: el().cardHover }}
          activeStyle={{
            backgroundColor: el().cardHover,
            opacity: opacity.hover,
          }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            height: control.sm,
            paddingHorizontal: space[12],
            borderRadius: radius.md,
            ...el().cardStyle,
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
