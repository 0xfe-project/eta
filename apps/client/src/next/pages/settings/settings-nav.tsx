import type { InputStyle, ViewStyle } from "nsh";
import type {
  SettingsSearchMatch,
  SettingsSectionId,
} from "../../../shared/settings-sections";
import type { light, TextFace } from "../../../shared/theme";
import { View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { PaneHandle } from "../../../app/split-pane";
import { StatusBarBackground } from "../../../app/status-bar-background";
import { navigationFill } from "../../../desktop/material";
import { formatLocale, useText } from "../../../i18n";
import {
  nextOuterSidebarLimits,
  nextOuterSidebarWidth,
} from "../../../shared/next-sidebar-width";
import {
  filterSettingsGroups,
  findSettingsSection,
} from "../../../shared/settings-sections";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  nextElevation,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import { border, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextScroll, NextText } from "../../ui";
import { SetPill } from "./settings-primitives";

/** The section list's column beside a section, as the workspace's sidebar looks. */
export function nextSettingsColumn(
  c: typeof light,
  viewportWidth = windowSize().width,
): ViewStyle {
  const el = nextElevation(c);
  return {
    position: "relative",
    width: nextOuterSidebarWidth(viewportWidth),
    flexShrink: 0,
    borderRightWidth: el.isDark ? border.hair : 0,
    borderColor: el.railBorder,
    backgroundColor: navigationFill(el.recessed),
  };
}
const searchBoxHeight = 32;

export interface SettingsBadge {
  text: string;
  tone?: "warning" | "red";
}

export function settingsSearchInputStyle(
  c: typeof light,
  face: TextFace,
  interfaceFont = "",
): InputStyle {
  return {
    ...textStyle(face),
    fontFamily: fontFamily(interfaceFont, nextSansFont),
    color: c.ink,
    placeholderColor: c.faint,
    caretColor: c.ink,
    backgroundColor: "transparent",
    borderWidth: 0,
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 0,
  };
}

export function SettingsNav(props: {
  active: SettingsSectionId;
  query: string;
  onQuery: (next: string) => void;
  onSelect: (section: SettingsSectionId) => void;
  onBack: () => void;
  badgeOf: (section: SettingsSectionId) => SettingsBadge | undefined;
  matches?: readonly SettingsSearchMatch[];
  onJumpRow?: (match: SettingsSearchMatch) => void;
  phone?: boolean;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const fonts = Fonts();
  const text = useText();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const type = textFaces();

  const groups = () =>
    filterSettingsGroups(props.query, (section) => text(section.message));
  const rowMatches = () => props.matches ?? [];
  const searching = () => props.query.trim().length > 0;

  return (
    <View
      testID="next-settings-nav"
      style={{
        ...(props.phone
          ? { flex: 1, backgroundColor: c().canvas }
          : nextSettingsColumn(c())),
        paddingVertical: space[12],
        paddingHorizontal: props.phone ? space[16] : space[8],
        gap: space[12],
      }}
    >
      <If when={!props.phone}>
        <StatusBarBackground
          testID="next-settings-status-bar"
          color={el().recessed}
          divider={el().isDark ? el().railBorder : undefined}
          left
        />
      </If>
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
          onSubmit={() => {
            const first = rowMatches()[0];
            if (first && props.onJumpRow) props.onJumpRow(first);
          }}
          style={settingsSearchInputStyle(
            c(),
            type("small"),
            fonts().interface,
          )}
        />
        <If when={searching()}>
          <View
            testID="next-settings-search-clear"
            role="button"
            accessibilityLabel={text("close")}
            onPress={() => props.onQuery("")}
            focusVisibleStyle={focusRing(c())}
            style={{
              cursor: "pointer",
              padding: space[2],
              borderRadius: radius.sm,
            }}
          >
            <KubaiIcon name="close" sm />
          </View>
        </If>
      </View>

      {/* Row-level matches + section navigation */}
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
          <If when={searching() && rowMatches().length > 0}>
            <View
              testID="next-settings-search-results"
              style={{ gap: space[2], paddingBottom: space[8] }}
            >
              <View
                style={{
                  paddingTop: space[4],
                  paddingBottom: space[4],
                  paddingHorizontal: space[8],
                }}
              >
                <NextText
                  variant="caption"
                  tone="faint"
                  weight={weight.strong}
                  tabular
                >
                  {lang() === "zh"
                    ? `匹配设置项 (${rowMatches().length})`
                    : `Matching Settings (${rowMatches().length})`}
                </NextText>
              </View>
              <Each of={rowMatches()} key={(m) => m.row.id}>
                {(m) => {
                  const rowMeta = () => m().row;
                  const sectionMeta = () =>
                    findSettingsSection(rowMeta().sectionId);
                  return (
                    <View
                      testID={`next-settings-search-row-${rowMeta().id}`}
                      role="button"
                      accessibilityLabel={rowMeta().title[lang()]}
                      onPress={() => {
                        if (props.onJumpRow) props.onJumpRow(m());
                        else props.onSelect(rowMeta().sectionId);
                      }}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        gap: space[4],
                        paddingVertical: space[8],
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        cursor: "pointer",
                      }}
                    >
                      <View
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: space[4],
                        }}
                      >
                        <NextText
                          variant="small"
                          tone="ink"
                          weight={weight.medium}
                          lines={1}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {rowMeta().title[lang()]}
                        </NextText>
                        <SetPill label={text(sectionMeta().message)} />
                      </View>
                      <NextText variant="caption" tone="muted" lines={2}>
                        {rowMeta().description[lang()]}
                      </NextText>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>

          <If
            when={
              searching() && rowMatches().length === 0 && groups().length === 0
            }
          >
            <View
              testID="next-settings-search-empty"
              style={{
                paddingHorizontal: space[8],
                paddingVertical: space[12],
              }}
            >
              <NextText variant="small" tone="muted">
                {lang() === "zh"
                  ? "未找到匹配的设置项"
                  : "No matching settings"}
              </NextText>
            </View>
          </If>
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
      <If when={!props.phone}>
        <PaneHandle
          pane="sidebar"
          testID="pane-handle-settings"
          max={nextOuterSidebarLimits(windowSize().width).max}
        />
      </If>
    </View>
  );
}
