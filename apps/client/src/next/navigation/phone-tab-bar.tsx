import type { Page } from "../../shared/routes";
import type { KubaiIconName } from "../ui/kubai-icon";
import { platform, View } from "nsh";
import {
  Icon,
  isAvailable as isNativeTabBarAvailable,
  TabBar,
} from "nsh/mobile";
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
import { KubaiIcon, NextChromeText, NextText } from "../ui";

// design-value: iOS-proportioned bottom tab bar height (56px), badge pill height (16px), and compact badge text (10px)
const tabBarHeight = 56;
const badgeHeight = 16;
const badgeFontSize = 10;
const badgeLineHeight = 12;

export type PhoneTabId = "chat" | "pending" | "tasks" | "more";

/**
 * Native `<TabBar>` (`UITabBar` / iOS 26 Liquid Glass) is enabled ONLY on iOS.
 * Android explicitly keeps the custom `NextPhoneTabBar`, and Desktop/Web keep
 * their existing behavior unchanged.
 */
export function useNativePhoneTabBar(): boolean {
  return platform.os === "ios" && isNativeTabBarAvailable;
}

const PHONE_TABS: readonly {
  id: PhoneTabId;
  icon: KubaiIconName;
  labelKey: "chat" | "pending" | "tasks" | "more";
  iosSymbol: string;
  iosSelectedSymbol: string;
}[] = [
  {
    id: "chat",
    icon: "chat",
    labelKey: "chat",
    iosSymbol: "bubble.left.and.bubble.right",
    iosSelectedSymbol: "bubble.left.and.bubble.right.fill",
  },
  {
    id: "pending",
    icon: "bell",
    labelKey: "pending",
    iosSymbol: "bell",
    iosSelectedSymbol: "bell.fill",
  },
  {
    id: "tasks",
    icon: "tasks",
    labelKey: "tasks",
    iosSymbol: "checklist",
    iosSelectedSymbol: "checklist",
  },
  {
    id: "more",
    icon: "more",
    labelKey: "more",
    iosSymbol: "ellipsis.circle",
    iosSelectedSymbol: "ellipsis.circle.fill",
  },
];

export function resolvePhoneTabId(page: Page): PhoneTabId {
  if (page === "pending") return "pending";
  if (page === "tasks") return "tasks";
  if (
    page === "more" ||
    page === "routines" ||
    page === "plugins" ||
    page === "market" ||
    page === "usage" ||
    page === "settings"
  ) {
    return "more";
  }
  return "chat";
}

export function resolvePhoneTabIndex(page: Page): number {
  const id = resolvePhoneTabId(page);
  const idx = PHONE_TABS.findIndex((tab) => tab.id === id);
  return idx >= 0 ? idx : 0;
}

export function formatPhoneTabBadge(pendingCount: number): string | undefined {
  if (pendingCount <= 0) return undefined;
  return pendingCount > 99 ? "99+" : String(pendingCount);
}

export function NextPhoneTabBar(props: {
  page: Page;
  pendingCount: number;
  hidden?: boolean;
  onSelect: (tab: PhoneTabId) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();

  const activeTab = (): PhoneTabId => resolvePhoneTabId(props.page);

  const pendingBadge = () => formatPhoneTabBadge(props.pendingCount);

  if (useNativePhoneTabBar()) {
    return (
      <TabBar
        testID="next-phone-tab-bar"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
        }}
        items={PHONE_TABS.map((tab) => ({
          title: text(tab.labelKey),
          icon: <Icon symbol={tab.iosSymbol} />,
          selectedIcon: <Icon symbol={tab.iosSelectedSymbol} />,
          badge: tab.id === "pending" ? pendingBadge() : undefined,
        }))}
        selectedIndex={resolvePhoneTabIndex(props.page)}
        hidden={props.hidden ?? false}
        onChange={({ index }) => {
          const tab = PHONE_TABS[index];
          if (tab) props.onSelect(tab.id);
        }}
      />
    );
  }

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
      <NextChromeText>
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
                activeStyle={{ backgroundColor: c().selectedSoft }}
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
                  }}
                >
                  <KubaiIcon name={tab().icon} size={icon.lg} />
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
      </NextChromeText>
    </View>
  );
}
