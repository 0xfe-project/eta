import type { Page } from "../../shared/routes";
import type { KubaiIconName } from "../ui/kubai-icon";
import { View } from "nsh";
import { useText } from "../../i18n";
import { canHover } from "../../shared/pointer";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../shared/theme";
import { border, control, space, weight } from "../../shared/tokens";
import { KubaiIcon, NextChromeText, NextScroll, NextText } from "../ui";

// design-value: iOS grouped list row height (52px) and continuous section corner radius (14px)
const phoneRowHeight = 52;
const phoneCardRadius = 14;

const MORE_ITEMS: readonly {
  page: Page;
  icon: KubaiIconName;
  labelKey: "routines" | "plugins" | "market" | "usage";
}[] = [
  { page: "routines", icon: "routines", labelKey: "routines" },
  { page: "plugins", icon: "plugins", labelKey: "plugins" },
  { page: "market", icon: "globe", labelKey: "market" },
  { page: "usage", icon: "usage", labelKey: "usage" },
];

export function NextPhoneMorePage(props: { onNavigate: (page: Page) => void }) {
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();

  return (
    <View
      testID="next-phone-more-page"
      style={{ ...grow, backgroundColor: c().canvas }}
    >
      <View
        style={{
          ...row,
          height: control.touch + space[4],
          paddingHorizontal: space[16],
          alignItems: "center",
          flexShrink: 0,
        }}
      >
        <NextText variant="title" weight={weight.bold} tracking="tight">
          {text("more")}
        </NextText>
      </View>

      <NextScroll style={grow} scrollbar={false}>
        <NextChromeText>
          <View
            style={{
              paddingHorizontal: space[16],
              paddingTop: space[8],
              paddingBottom: space[32],
              gap: space[16],
            }}
          >
            <View
              style={{
                ...el().cardStyle,
                borderRadius: phoneCardRadius,
                borderCurve: "continuous",
                overflow: "hidden",
              }}
            >
              <Each of={MORE_ITEMS} key={(item) => item.page}>
                {(item, idx) => (
                  <View
                    testID={`next-phone-more-${item().page}`}
                    role="button"
                    accessibilityLabel={text(item().labelKey)}
                    onPress={() => props.onNavigate(item().page)}
                    hoverStyle={
                      canHover ? { backgroundColor: el().cardHover } : undefined
                    }
                    activeStyle={{ backgroundColor: el().cardHover }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      height: phoneRowHeight,
                      paddingHorizontal: space[16],
                      borderTopWidth: idx() > 0 ? border.hair : 0,
                      borderColor: el().isDark
                        ? el().surfaceBorder
                        : c().border,
                      cursor: "pointer",
                    }}
                  >
                    <View style={{ ...row, gap: space[12] }}>
                      <KubaiIcon name={item().icon} />
                      <NextText variant="body" weight={weight.medium}>
                        {text(item().labelKey)}
                      </NextText>
                    </View>
                    <KubaiIcon name="right" sm tone="muted" />
                  </View>
                )}
              </Each>
            </View>

            <View
              style={{
                ...el().cardStyle,
                borderRadius: phoneCardRadius,
                borderCurve: "continuous",
                overflow: "hidden",
              }}
            >
              <View
                testID="next-phone-more-settings"
                role="button"
                accessibilityLabel={text("settings")}
                onPress={() => props.onNavigate("settings")}
                hoverStyle={
                  canHover ? { backgroundColor: el().cardHover } : undefined
                }
                activeStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  justifyContent: "space-between",
                  height: phoneRowHeight,
                  paddingHorizontal: space[16],
                  cursor: "pointer",
                }}
              >
                <View style={{ ...row, gap: space[12] }}>
                  <KubaiIcon name="settings" />
                  <NextText variant="body" weight={weight.medium}>
                    {text("settings")}
                  </NextText>
                </View>
                <KubaiIcon name="right" sm tone="muted" />
              </View>
            </View>
          </View>
        </NextChromeText>
      </NextScroll>
    </View>
  );
}
