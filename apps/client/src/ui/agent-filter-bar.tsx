import type { createAgentFilters } from "../shared/agent-filters";
import { View } from "nsh";
import { Button, colors, Icon, Label, row } from "../components";
import { border, control, icon, space } from "../components/tokens";
import { uiText } from "../i18n";
import { SearchField } from "./search-field";
import { LayoutSelect } from "./select";

function FilterSelect<T extends string>(props: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  phone: boolean;
  wrapOptions?: boolean;
}) {
  const c = colors();
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <LayoutSelect
        accessibilityLabel={props.label}
        value={props.value}
        items={props.options.map(({ value, label }) => ({
          value,
          title: label,
        }))}
        cover={false}
        wrapOptions={props.wrapOptions}
        offset={space[2]}
        popupStyle={{
          backgroundColor: c().canvas,
          borderWidth: border.hair,
          borderColor: c().border,
        }}
        onChange={({ value }) => {
          const option = props.options.find((item) => item.value === value);
          if (option) props.onChange(option.value);
        }}
        trigger={
          <View
            style={{
              ...row,
              gap: space[8],
              height: props.phone ? control.touch : control.md,
              paddingHorizontal: space[8],
              borderWidth: border.hair,
              borderColor: c().border,
              cursor: "pointer",
            }}
          >
            <Label variant="small" lines={1} style={{ flex: 1, minWidth: 0 }}>
              {
                props.options.find((option) => option.value === props.value)
                  ?.label
              }
            </Label>
            <Icon name="down" size={icon.sm} tone="muted" />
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
  return (
    <View style={{ gap: space[8], flexShrink: 0 }}>
      <View style={{ ...row, gap: space[8] }}>
        <SearchField
          label={uiText("agentSearchName")}
          value={props.filters.search()}
          onChange={props.filters.search.set}
          clearable={false}
          style={{ flex: 1, minWidth: 0 }}
          inputStyle={{ height: props.phone ? control.touch : control.md }}
        />
        <Button
          label={uiText("clearFilters")}
          tone="ghost"
          size={props.phone ? control.touch : control.md}
          disabled={!props.filters.active()}
          onPress={props.filters.clear}
        />
      </View>
      <View style={{ ...row, gap: space[8] }}>
        <FilterSelect
          label={uiText("agentFilterRuntime")}
          value={props.filters.runtime()}
          options={props.filters.runtimeOptions()}
          onChange={props.filters.runtime.set}
          phone={props.phone}
        />
        <FilterSelect
          label={uiText("agentFilterModel")}
          value={props.filters.model()}
          options={props.filters.modelOptions()}
          onChange={props.filters.model.set}
          phone={props.phone}
          wrapOptions
        />
      </View>
    </View>
  );
}
