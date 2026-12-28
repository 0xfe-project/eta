import type { createAgentFilters } from "../shared/agent-filters";
import { View, windowSize } from "nsh";
import { Button, colors, Icon, Label, row } from "../components";
import {
  border,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../components/tokens";
import { uiText } from "../i18n";
import { canHover } from "../shared/pointer";
import { SearchField } from "./search-field";
import { LayoutSelect } from "./select";

const searchMinWidth = 140;
const pillMaxWidth = 156;
const runtimeMenuWidth = 220;
const modelMenuWidth = 336;

function FilterSelect<T extends string>(props: {
  label: string;
  triggerLabel: string;
  value: T;
  active: boolean;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  phone: boolean;
  wrapOptions?: boolean;
}) {
  const c = colors();
  const barHeight = () => (props.phone ? control.lg : control.md);
  const modelPopupWidth = () =>
    Math.min(
      modelMenuWidth,
      Math.max(runtimeMenuWidth, windowSize().width - space[32]),
    );

  return (
    <View style={{ flexShrink: 1, minWidth: 0, maxWidth: "100%" }}>
      <LayoutSelect
        accessibilityLabel={props.label}
        value={props.value}
        items={props.options.map(({ value, label }) => ({
          value,
          title: label,
        }))}
        align="end"
        cover={false}
        wrapOptions={props.wrapOptions}
        offset={space[2]}
        menuWidth={props.wrapOptions ? modelPopupWidth() : runtimeMenuWidth}
        popupStyle={{
          ...(props.wrapOptions
            ? { width: modelPopupWidth() }
            : { minWidth: runtimeMenuWidth }),
          backgroundColor: c().canvas,
          borderWidth: border.hair,
          borderColor: c().strong,
        }}
        onChange={({ value }) => {
          const option = props.options.find((item) => item.value === value);
          if (option) props.onChange(option.value);
        }}
        trigger={
          <View
            hitSlop={props.phone ? (control.touch - control.lg) / 2 : undefined}
            hoverStyle={
              !canHover
                ? undefined
                : props.active
                  ? { opacity: opacity.hover }
                  : { backgroundColor: c().selected, borderColor: c().strong }
            }
            activeStyle={{
              opacity: props.active ? opacity.muted : opacity.hover,
            }}
            style={{
              ...row,
              gap: space[4],
              height: barHeight(),
              maxWidth: pillMaxWidth,
              paddingHorizontal: space[8],
              borderWidth: border.hair,
              borderColor: props.active ? c().button : c().border,
              backgroundColor: props.active ? c().button : c().canvas,
              cursor: "pointer",
            }}
          >
            <Label
              variant="small"
              tone={props.active ? "buttonInk" : "muted"}
              weight={props.active ? weight.strong : weight.regular}
              lines={1}
              style={{ flexShrink: 1, minWidth: 0 }}
            >
              {props.triggerLabel}
            </Label>
            <Icon
              name="down"
              size={icon.sm}
              tone={props.active ? "buttonInk" : "muted"}
            />
          </View>
        }
      />
    </View>
  );
}

export function AgentFilterBar(props: {
  filters: ReturnType<typeof createAgentFilters>;
  phone: boolean;
}) {
  const barHeight = () => (props.phone ? control.lg : control.md);
  return (
    <View
      testID="agent-filter-bar"
      style={{ ...row, flexWrap: "wrap", gap: space[8], flexShrink: 0 }}
    >
      <SearchField
        label={uiText("agentSearchName")}
        value={props.filters.search()}
        onChange={props.filters.search.set}
        compact
        clearable={false}
        style={{ flex: 1, minWidth: searchMinWidth }}
        inputStyle={{ height: barHeight() }}
      />
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          gap: space[4],
          flexShrink: 0,
          maxWidth: "100%",
        }}
      >
        <FilterSelect
          label={uiText("agentFilterRuntime")}
          triggerLabel={props.filters.runtimeTriggerLabel()}
          value={props.filters.runtime()}
          active={Boolean(props.filters.runtime())}
          options={props.filters.runtimeOptions()}
          onChange={props.filters.runtime.set}
          phone={props.phone}
        />
        <FilterSelect
          label={uiText("agentFilterModel")}
          triggerLabel={props.filters.modelTriggerLabel()}
          value={props.filters.model()}
          active={Boolean(props.filters.model())}
          options={props.filters.modelOptions()}
          onChange={props.filters.model.set}
          phone={props.phone}
          wrapOptions
        />
        <If when={props.filters.active()}>
          <Button
            label={uiText("clearFilters")}
            tooltip={uiText("clearFilters")}
            icon="close"
            iconOnly
            iconSize={icon.sm}
            tone="ghost"
            size={barHeight()}
            onPress={props.filters.clear}
          />
        </If>
      </View>
    </View>
  );
}
