import type { Page } from "../../shared/routes";
import type { KubaiIconName } from "../ui/kubai-icon";
import { reduceMotion, View } from "nsh";
import { useText } from "../../i18n";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import {
  border,
  control,
  icon,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon, NextText } from "../ui";

// design-value: iOS-proportioned bottom tab bar height (56px), badge pill height (16px), and compact badge text (10px)
const tabBarHeight = 56;
const badgeHeight = 16;
const badgeFontSize = 10;
const badgeLineHeight = 12;
const tabSpring = "spring(500, 34)" as const;

export type PhoneTabId = "chat" | "pending" | "tasks" | "more";

const PHONE_TABS: readonly {
  id: PhoneTabId;
  icon: KubaiIconName;
  labelKey: "chat" | "pending" | "tasks" | "more";
}[] = [
  { id: "chat", icon: "chat", labelKey: "chat" },
  { id: "pending", icon: "bell", labelKey: "pending" },
  { id: "tasks", icon: "tasks", labelKey: "tasks" },
  { id: "more", icon: "more", labelKey: "more" },
];

export function NextPhoneTabBar(props: {
  page: Page;
  pendingCount: number;
  onSelect: (tab: PhoneTabId) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();

  const activeTab = (): PhoneTabId => {
    if (props.page === "pending") return "pending";
    if (props.page === "tasks") return "tasks";
    if (
      props.page === "more" ||
      props.page === "routines" ||
      props.page === "plugins" ||
      props.page === "market" ||
      props.page === "usage" ||
      props.page === "settings"
    ) {
      return "more";
    }
    return "chat";
  };

  return (
    <View
      testID="next-phone-tab-bar"
      role="tablist"
      style={{
        ...row,
        height: tabBarHeight,
        paddingHorizontal: space[8],
        backgroundColor: el().recessed,
        borderTopWidth: border.hair,
        borderColor: el().isDark ? el().railBorder : c().border,
        flexShrink: 0,
      }}
    >
      <Each of={PHONE_TABS} key={(tab) => tab.id}>
        {(tab) => {
          const active = () => activeTab() === tab().id;
          const showBadge = () =>
            tab().id === "pending" && props.pendingCount > 0;
          return (
            <View
              testID={`next-phone-tab-${tab().id}`}
              role="tab"
              accessibilityLabel={text(tab().labelKey)}
              accessibilityState={{ selected: active() }}
              onPress={() => props.onSelect(tab().id)}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                flex: 1,
                minHeight: control.touch,
                alignItems: "center",
                justifyContent: "center",
                gap: space[2],
                borderRadius: radius.lg,
                borderCurve: "continuous",
                cursor: "pointer",
              }}
            >
              <View
                style={{
                  position: "relative",
                  paddingHorizontal: space[16],
                  paddingVertical: space[4],
                  borderRadius: radius.pill,
                  backgroundColor: active()
                    ? el().isDark
                      ? el().card
                      : c().selected
                    : "transparent",
                  transform: [{ scale: active() ? 1 : 0.96 }],
                  ...(reduceMotion()
                    ? {}
                    : {
                        transitionProperty: "transform, backgroundColor",
                        transitionTimingFunction: tabSpring,
                      }),
                }}
              >
                <KubaiIcon
                  name={tab().icon}
                  size={icon.lg}
                  hovered={active()}
                />
                <If when={showBadge()}>
                  <View
                    style={{
                      position: "absolute",
                      top: -space[2],
                      right: space[4],
                      minWidth: badgeHeight,
                      height: badgeHeight,
                      paddingHorizontal: space[4],
                      borderRadius: radius.pill,
                      backgroundColor: c().red,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="buttonInk"
                      weight={weight.strong}
                      tabular
                      style={{
                        fontSize: badgeFontSize,
                        lineHeight: badgeLineHeight,
                      }}
                    >
                      {props.pendingCount > 99
                        ? "99+"
                        : String(props.pendingCount)}
                    </NextText>
                  </View>
                </If>
              </View>
              <NextText
                variant="caption"
                tone={active() ? "ink" : "muted"}
                weight={active() ? weight.strong : weight.medium}
                lines={1}
              >
                {text(tab().labelKey)}
              </NextText>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
