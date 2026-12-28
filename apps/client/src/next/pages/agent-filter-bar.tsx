import type { createAgentFilters } from "../../shared/agent-filters";
import { View } from "nsh";
import { uiText } from "../../i18n";
import { row } from "../../shared/theme";
import { control, space } from "../../shared/tokens";
import { SetButton, SetInput, SetSelect } from "./settings/settings-primitives";

export function NextAgentFilterBar(props: {
  filters: ReturnType<typeof createAgentFilters>;
}) {
  return (
    <View style={{ gap: space[8], flexShrink: 0 }}>
      <View style={{ ...row, gap: space[8] }}>
        <SetInput
          testID="next-agent-filter-search"
          label={uiText("agentSearchName")}
          placeholder={uiText("agentSearchName")}
          value={props.filters.search()}
          onChange={props.filters.search.set}
          style={{ height: control.md, flex: 1, minWidth: 0 }}
        />
        <SetButton
          testID="next-agent-filter-clear"
          label={uiText("clearFilters")}
          tone="quiet"
          disabled={!props.filters.active()}
          onPress={props.filters.clear}
        />
      </View>
      <View style={{ ...row, gap: space[8] }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <SetSelect
            testID="next-agent-filter-runtime"
            label={uiText("agentFilterRuntime")}
            value={props.filters.runtime()}
            options={props.filters.runtimeOptions()}
            onChange={props.filters.runtime.set}
            fullWidth
          />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <SetSelect
            testID="next-agent-filter-model"
            label={uiText("agentFilterModel")}
            value={props.filters.model()}
            options={props.filters.modelOptions()}
            onChange={props.filters.model.set}
            fullWidth
            wrapOptions
          />
        </View>
      </View>
    </View>
  );
}
