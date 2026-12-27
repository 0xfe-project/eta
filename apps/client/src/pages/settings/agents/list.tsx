import type { Layout } from "../../../components";
import { View } from "nsh";
import {
  Button,
  colors,
  grow,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { border, control, icon, space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { createAgentFilters } from "../../../shared/agent-filters";
import { LayoutSelect, SearchField } from "../../../ui";
import { AgentSetting } from "../setting-row";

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

export function AgentSettingsList(props: {
  layout: Layout;
  onEdit: (id: string) => void;
}) {
  const host = useHost();
  const filters = createAgentFilters(host.people);
  const phone = () => props.layout === "phone";
  return (
    <>
      <View style={{ gap: space[8], padding: space[12] }}>
        <View style={{ ...row, gap: space[8] }}>
          <SearchField
            label={uiText("agentSearchName")}
            value={filters.search()}
            onChange={filters.search.set}
            clearable={false}
            style={{ flex: 1, minWidth: 0 }}
            inputStyle={{ height: phone() ? control.touch : control.md }}
          />
          <Button
            label={uiText("clearFilters")}
            tone="ghost"
            size={phone() ? control.touch : control.md}
            disabled={!filters.active()}
            onPress={filters.clear}
          />
        </View>
        <View style={{ ...row, gap: space[8] }}>
          <FilterSelect
            label={uiText("agentFilterRuntime")}
            value={filters.runtime()}
            options={filters.runtimeOptions()}
            onChange={filters.runtime.set}
            phone={phone()}
          />
          <FilterSelect
            label={uiText("agentFilterModel")}
            value={filters.model()}
            options={filters.modelOptions()}
            onChange={filters.model.set}
            phone={phone()}
            wrapOptions
          />
        </View>
      </View>
      <SmoothScroll style={grow} scrollbar={false}>
        <If when={filters.matches().length === 0}>
          <EmptyState
            size="row"
            status="empty"
            loading={null}
            error={null}
            empty={{ title: uiText("agentFilterNoMatches") }}
            announce
          />
        </If>
        <Each of={filters.matches()} key={(item) => item.id}>
          {(item) => (
            <AgentSetting
              agent={item()}
              avatar={props.layout === "tablet" ? 28 : undefined}
              phone={phone()}
              onPress={() => props.onEdit(item().id)}
            />
          )}
        </Each>
      </SmoothScroll>
    </>
  );
}
