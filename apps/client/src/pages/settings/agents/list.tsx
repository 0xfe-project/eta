import type { Layout } from "../../../components";
import { View } from "nsh";
import { colors, grow, SmoothScroll } from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { createAgentFilters } from "../../../shared/agent-filters";
import { AgentFilterBar } from "../../../ui/agent-filter-bar";
import { AgentSetting } from "../setting-row";

export function AgentSettingsList(props: {
  layout: Layout;
  onEdit: (id: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const filters = createAgentFilters(host.people);
  const phone = () => props.layout === "phone";
  return (
    <>
      <View
        style={{
          paddingHorizontal: space[16],
          paddingVertical: space[8],
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <AgentFilterBar filters={filters} phone={phone()} />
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
