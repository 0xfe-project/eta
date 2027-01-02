import type { ViewStyle } from "nsh";
import type { SettingsSectionId } from "../../shared/settings-sections";
import type { light } from "../../shared/theme";
import type { SettingsSection, useSettingsOverview } from "./overview";
import { signal, View } from "nsh";
import { StatusBarBackground } from "../../app/status-bar-background";
import {
  Caption,
  colors,
  grow,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { pickerTarget } from "../../components/element-picker";
import { StatusDot } from "../../components/status-dot";
import { icon, sizes, space, weight } from "../../components/tokens";
import { desktopWindow, navigationFill } from "../../desktop/material";
import { formatLocale, useText } from "../../i18n";
import {
  filterSettingsGroups,
  findSettingsSection,
  searchSettingsRows,
} from "../../shared/settings-sections";
import { Button, SearchField } from "../../ui";
import { sections } from "./overview";

/** Settings' section list: its column off phones and a page on a phone. */
// design-value: the Colorful settings column's width, so both skins lay Settings out alike
const navWidth = 236;
const navRow = 32;
const phoneNavRow = 48;

/** The section list's column beside a section, as the workspace's sidebar looks. */
export const settingsColumn = (c: typeof light): ViewStyle => ({
  width: navWidth,
  flexShrink: 0,
  borderRightWidth: 1,
  borderColor: c.border,
  backgroundColor: navigationFill(c.surface),
});

const sectionOf = (id: SettingsSectionId) =>
  sections.find(([key]) => key === findSettingsSection(id).legacyKey)!;

export function SettingsNavigation(props: {
  current?: SettingsSection;
  phone: boolean;
  tablet?: boolean;
  summary: ReturnType<typeof useSettingsOverview>["summary"];
  onSelect: (section: SettingsSection) => void;
  /** Leaves Settings from the column's top row; the phone page has its own header. */
  onBack?: () => void;
}) {
  const c = colors();
  const text = useText();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const query = signal("");
  const searching = () => query().trim().length > 0;
  const groups = () =>
    filterSettingsGroups(query(), (item) => text(sectionOf(item.id)[2]));
  const rowMatches = () => searchSettingsRows(query(), lang());
  // The design writes warnings in the warning ink and errors in muted ink
  // next to a red square: red is only for the mark.
  const summaryTone = (section: SettingsSection) => {
    const tone = props.summary(section).tone;
    return tone === "red" ? "mutedInk" : (tone ?? "muted");
  };
  const inset = () => (props.phone ? space[16] : space[12]);
  // Beside a section on a computer it is the page's column in the page's sizes (regular: a 16
  // icon, body text); on a phone it is the page.
  return (
    <View
      testID="settings-navigation"
      style={
        props.phone
          ? grow
          : props.tablet
            ? { ...settingsColumn(c()), backgroundColor: c().surface }
            : settingsColumn(c())
      }
    >
      <If when={!props.phone}>
        <StatusBarBackground
          testID="settings-status-bar"
          color={c().surface}
          divider={c().border}
          left={!props.tablet}
        />
      </If>
      <If when={!props.phone && props.onBack !== undefined}>
        <View
          desktop={{ windowDrag: desktopWindow ? true : undefined }}
          style={{
            ...row,
            height: sizes.header,
            paddingHorizontal: space[8],
            flexShrink: 0,
          }}
        >
          <Button
            label={text("settings")}
            accessibilityLabel={text("back")}
            icon="arrowLeft"
            tone="ghost"
            iconSize={icon.md}
            labelVariant="body"
            labelWeight={weight.strong}
            onPress={() => props.onBack?.()}
          />
        </View>
      </If>
      <View
        style={{
          paddingHorizontal: props.phone ? space[16] : space[8],
          paddingTop: props.phone ? space[8] : 0,
          paddingBottom: space[8],
          flexShrink: 0,
        }}
      >
        <SearchField
          label={lang() === "zh" ? "搜索设置" : "Search settings"}
          placeholder={lang() === "zh" ? "搜索设置…" : "Search settings…"}
          value={query()}
          compact={!props.phone}
          onChange={query.set}
          onSubmit={() => {
            const first = rowMatches()[0];
            if (first) props.onSelect(sectionOf(first.row.sectionId)[0]);
          }}
        />
      </View>
      <SmoothScroll style={grow} scrollbar={false}>
        <View
          style={{
            paddingHorizontal: props.phone ? 0 : space[8],
            paddingBottom: space[16],
            gap: props.phone ? 0 : space[2],
          }}
        >
          <If when={searching() && rowMatches().length > 0}>
            <View testID="settings-search-results" style={{ gap: space[2] }}>
              <Caption
                text={
                  lang() === "zh"
                    ? `匹配设置项 (${rowMatches().length})`
                    : `Matching settings (${rowMatches().length})`
                }
                style={{
                  paddingHorizontal: inset(),
                  paddingTop: space[8],
                  paddingBottom: space[4],
                }}
              />
              <Each of={rowMatches()} key={(match) => match.row.id}>
                {(match) => (
                  <View
                    role="button"
                    accessibilityLabel={match().row.title[lang()]}
                    onPress={() =>
                      props.onSelect(sectionOf(match().row.sectionId)[0])
                    }
                    hoverStyle={{ backgroundColor: c().selected }}
                    style={{
                      gap: space[2],
                      paddingVertical: space[8],
                      paddingHorizontal: inset(),
                      cursor: "pointer",
                    }}
                  >
                    <Label lines={1}>{match().row.title[lang()]}</Label>
                    <Label variant="small" tone="muted" lines={2}>
                      {`${text(sectionOf(match().row.sectionId)[2])} · ${match().row.description[lang()]}`}
                    </Label>
                  </View>
                )}
              </Each>
            </View>
          </If>
          <If
            when={
              searching() && rowMatches().length === 0 && groups().length === 0
            }
          >
            <Label
              tone="muted"
              style={{
                paddingHorizontal: inset(),
                paddingVertical: space[12],
              }}
            >
              {lang() === "zh" ? "未找到匹配的设置项" : "No matching settings"}
            </Label>
          </If>
          <Each of={groups()} key={(group) => group.id}>
            {(group) => (
              <View style={{ gap: props.phone ? 0 : space[2] }}>
                <Caption
                  text={lang() === "zh" ? group().labelZh : group().labelEn}
                  style={{
                    paddingHorizontal: inset(),
                    paddingTop: props.phone ? space[16] : space[12],
                    paddingBottom: space[4],
                  }}
                />
                <Each of={[...group().items]} key={(item) => item.id}>
                  {(meta) => {
                    const item = () => sectionOf(meta().id);
                    const current = () => props.current === item()[0];
                    const badge = () => props.summary(item()[0]).badge;
                    return (
                      <View
                        {...pickerTarget(
                          "SettingsNavigation",
                          "apps/client/src/pages/settings/navigation.tsx",
                          { touch: false },
                        )}
                        role="button"
                        accessibilityLabel={text(item()[2])}
                        accessibilityState={{ selected: current() }}
                        onPress={() => props.onSelect(item()[0])}
                        hoverStyle={{ backgroundColor: c().selected }}
                        style={{
                          ...row,
                          height: props.phone ? phoneNavRow : navRow,
                          paddingHorizontal: props.phone
                            ? space[16]
                            : space[12],
                          gap: props.phone ? space[12] : space[8],
                          borderBottomWidth: props.phone ? 1 : 0,
                          borderColor: c().border,
                          backgroundColor: current()
                            ? c().selected
                            : props.phone
                              ? c().canvas
                              : undefined,
                          cursor: "pointer",
                        }}
                      >
                        <Icon
                          name={item()[1]}
                          tone={!props.phone && current() ? "ink" : "muted"}
                        />
                        <Label
                          lines={1}
                          tone={props.phone || current() ? "ink" : "mutedInk"}
                          style={{ flexShrink: props.phone ? 0 : 1 }}
                        >
                          {text(item()[2])}
                        </Label>
                        <If when={!props.phone}>
                          <View style={{ flex: 1, minWidth: space[8] }} />
                          <If when={badge()}>
                            {(value) => (
                              <Label
                                variant="small"
                                tone={summaryTone(item()[0])}
                                mono
                                tabular
                                lines={1}
                              >
                                {value()}
                              </Label>
                            )}
                          </If>
                        </If>
                        <If when={props.phone}>
                          <View style={{ flex: 1, minWidth: space[8] }} />
                          <View
                            style={{
                              ...row,
                              gap: space[4],
                              flexShrink: 1,
                              minWidth: 0,
                            }}
                          >
                            <If when={props.summary(item()[0]).tone}>
                              <StatusDot
                                color={c()[props.summary(item()[0]).tone!]}
                              />
                            </If>
                            <Label
                              variant="small"
                              tone={summaryTone(item()[0])}
                              lines={1}
                              style={{ flexShrink: 1, minWidth: 0 }}
                            >
                              {props.summary(item()[0]).text}
                            </Label>
                          </View>
                          <Icon name="right" tone="muted" size={icon.md} />
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </SmoothScroll>
    </View>
  );
}
