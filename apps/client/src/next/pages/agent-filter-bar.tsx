import type { createAgentFilters } from "../../shared/agent-filters";
import { signal, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../i18n";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import { canHover } from "../../shared/pointer";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../shared/theme";
import { control, opacity, radius, space } from "../../shared/tokens";
import { KubaiIcon, nextHintTooltip, NextSelect } from "../ui";

const searchMinWidth = 140;
const pillMaxWidth = 156;
const filterPopupMinWidth = 208;

export function NextAgentFilterBar(props: {
  filters: ReturnType<typeof createAgentFilters>;
}) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const searchFocused = signal(false);
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const barHeight = () => (isPhone() ? control.lg : control.md);
  const phoneHitSlop = () =>
    isPhone() ? (control.touch - control.lg) / 2 : undefined;

  return (
    <View
      testID="next-agent-filter-bar"
      style={{
        ...row,
        flexWrap: "wrap",
        gap: space[8],
        flexShrink: 0,
        // Keep the card shadow's hairline inside scrolling dialogs.
        margin: space[1],
      }}
    >
      <View
        style={{
          ...row,
          flex: 1,
          minWidth: searchMinWidth,
          height: barHeight(),
          paddingHorizontal: space[8],
          gap: space[8],
          borderRadius: radius.md,
          ...nextElevation(c()).cardStyle,
          ...(searchFocused() ? focusRing(c()) : {}),
        }}
      >
        <KubaiIcon name="search" sm tone="faint" />
        <Input
          testID="next-agent-filter-search"
          accessibilityLabel={uiText("agentSearchName")}
          placeholder={uiText("agentSearchName")}
          value={props.filters.search()}
          onChange={({ value }) => props.filters.search.set(value)}
          onFocus={() => searchFocused.set(true)}
          onBlur={() => searchFocused.set(false)}
          style={{
            flex: 1,
            minWidth: 0,
            height: isPhone() ? control.md : control.sm,
            color: c().ink,
            placeholderColor: c().faint,
            caretColor: c().ink,
            backgroundColor: "transparent",
            fontFamily: fontFamily(fonts().interface, nextSansFont),
            ...textStyle(type("small")),
          }}
        />
      </View>
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          gap: space[4],
          flexShrink: 0,
          maxWidth: "100%",
        }}
      >
        <NextSelect
          testID="next-agent-filter-runtime"
          label={uiText("agentFilterRuntime")}
          value={props.filters.runtime()}
          triggerLabel={props.filters.runtimeTriggerLabel()}
          active={Boolean(props.filters.runtime())}
          compact
          maxWidth={pillMaxWidth}
          popupMinWidth={filterPopupMinWidth}
          align="end"
          options={props.filters.runtimeOptions()}
          onChange={props.filters.runtime.set}
        />
        <NextSelect
          testID="next-agent-filter-model"
          label={uiText("agentFilterModel")}
          value={props.filters.model()}
          triggerLabel={props.filters.modelTriggerLabel()}
          active={Boolean(props.filters.model())}
          compact
          maxWidth={pillMaxWidth}
          align="end"
          wrapOptions
          options={props.filters.modelOptions()}
          onChange={props.filters.model.set}
        />
        <If when={props.filters.active()}>
          <View
            testID="next-agent-filter-clear"
            role="button"
            focusable
            accessibilityLabel={uiText("clearFilters")}
            tooltip={nextHintTooltip(uiText("clearFilters"))}
            hitSlop={phoneHitSlop()}
            onPress={props.filters.clear}
            hoverStyle={
              canHover ? { backgroundColor: c().selected } : undefined
            }
            activeStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: barHeight(),
              height: barHeight(),
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="close" sm tone="mutedInk" />
          </View>
        </If>
      </View>
    </View>
  );
}
