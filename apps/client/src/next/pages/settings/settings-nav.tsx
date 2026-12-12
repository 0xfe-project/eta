import type { SettingsSectionId } from "../../../shared/settings-sections";
import { View } from "nsh";
import { Input } from "nsh/base";
import { formatLocale, useText } from "../../../i18n";
import { filterSettingsGroups } from "../../../shared/settings-sections";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import { border, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextScroll, NextText } from "../../ui";

// design-value: concept v73 .set-nav width is 236px
const settingsNavWidth = 236;
const searchBoxHeight = 32;

export interface SettingsBadge {
  text: string;
  tone?: "warning" | "red";
}

export function SettingsNav(props: {
  active: SettingsSectionId;
  query: string;
  onQuery: (next: string) => void;
  onSelect: (section: SettingsSectionId) => void;
  onBack: () => void;
  badgeOf: (section: SettingsSectionId) => SettingsBadge | undefined;
}) {
  const c = colors();
  const text = useText();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const type = textFaces();

  const groups = () =>
    filterSettingsGroups(props.query, (section) => text(section.message));

  return (
    <View
      testID="next-settings-nav"
      style={{
        width: settingsNavWidth,
        flexShrink: 0,
        backgroundColor: nextElevation(c()).recessed,
        borderRightWidth: nextElevation(c()).isDark ? border.hair : 0,
        borderColor: nextElevation(c()).railBorder,
        paddingVertical: space[12],
        paddingHorizontal: space[8],
        gap: space[12],
      }}
    >
      {/* Back button: ← 设置 */}
      <View
        testID="next-settings-back-btn"
        role="button"
        accessibilityLabel={text("back")}
        onPress={props.onBack}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          gap: space[8],
          paddingVertical: space[4],
          paddingHorizontal: space[8],
          borderRadius: radius.md,
          alignSelf: "flex-start",
          cursor: "pointer",
        }}
      >
        <KubaiIcon name="back" sm />
        <NextText variant="small" tone="mutedInk" weight={weight.medium}>
          {text("settings")}
        </NextText>
      </View>

      {/* Live search box */}
      <View
        style={{
          ...row,
          gap: space[8],
          height: searchBoxHeight,
          paddingHorizontal: space[8],
          borderRadius: radius.lg,
          ...nextElevation(c()).cardStyle,
        }}
      >
        <KubaiIcon name="search" sm />
        <Input
          testID="next-settings-search-input"
          accessibilityLabel={lang() === "zh" ? "搜索设置" : "Search settings"}
          value={props.query}
          placeholder={lang() === "zh" ? "搜索设置…" : "Search settings…"}
          onChange={({ value }) => props.onQuery(value)}
          style={{
            ...textStyle(type("small")),
            color: c().ink,
            backgroundColor: "transparent",
            borderWidth: 0,
            flex: 1,
            minWidth: 0,
            paddingHorizontal: 0,
          }}
        />
      </View>

      {/* 3 groups × 17 real sections */}
      <NextScroll
        style={{ ...grow, marginHorizontal: -space[8] }}
        scrollbar={false}
      >
        <View
          style={{
            gap: space[2],
            paddingHorizontal: space[8],
            paddingTop: space[2],
            paddingBottom: space[16],
          }}
        >
          <Each of={groups()} key={(grp) => grp.id}>
            {(grp) => (
              <View style={{ gap: space[2] }}>
                <View
                  style={{
                    paddingTop: space[8],
                    paddingBottom: space[4],
                    paddingHorizontal: space[8],
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="faint"
                    weight={weight.strong}
                  >
                    {lang() === "zh" ? grp().labelZh : grp().labelEn}
                  </NextText>
                </View>
                <Each of={[...grp().items]} key={(item) => item.id}>
                  {(item) => {
                    const isActive = () => props.active === item().id;
                    const badge = () => props.badgeOf(item().id);
                    return (
                      <View
                        testID={`next-settings-nav-${item().id}`}
                        role="button"
                        accessibilityLabel={text(item().message)}
                        accessibilityState={{ selected: isActive() }}
                        onPress={() => props.onSelect(item().id)}
                        hoverStyle={
                          isActive()
                            ? undefined
                            : { backgroundColor: nextElevation(c()).cardHover }
                        }
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          gap: space[8],
                          paddingVertical: space[8],
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          ...(isActive()
                            ? nextElevation(c()).cardStyle
                            : nextElevation(c()).cardGhostStyle),
                          cursor: "pointer",
                        }}
                      >
                        <View
                          style={{
                            ...row,
                            gap: space[8],
                            flex: 1,
                            minWidth: 0,
                          }}
                        >
                          <KubaiIcon name={item().icon} sm />
                          <NextText
                            variant="small"
                            tone={isActive() ? "ink" : "mutedInk"}
                            weight={weight.medium}
                            lines={1}
                          >
                            {text(item().message)}
                          </NextText>
                        </View>
                        <If when={badge()?.text}>
                          {(badgeText) => (
                            <NextText
                              variant="caption"
                              tone={
                                badge()?.tone === "red"
                                  ? "red"
                                  : badge()?.tone === "warning"
                                    ? "warning"
                                    : "faint"
                              }
                              mono
                              tabular
                            >
                              {badgeText()}
                            </NextText>
                          )}
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </NextScroll>
    </View>
  );
}
