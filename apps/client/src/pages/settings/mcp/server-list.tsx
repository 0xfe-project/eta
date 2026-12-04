import type {
  MachineView,
  McpFileScope,
  McpFileServer,
  McpServerView,
  ProjectView,
} from "@eta/client-contracts";
import type { Layout } from "../../../components";
import { signal, View } from "nsh";
import {
  ActionItem,
  Button,
  colors,
  grow,
  Icon,
  SmoothScroll,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { ListSkeleton } from "../../../components/loading-skeleton";
import { control, icon } from "../../../components/tokens";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";

import { emptyStyle, EntityRow, SectionHeader } from "../section";
import { McpDetail } from "./server-detail";
import { McpServerForm } from "./server-form";
import {
  McpPhoneHeader,
  serverStatus,
  statusTone,
  toolsDescription,
  transportName,
} from "./server-presentation";
function key(item: McpServerView) {
  return JSON.stringify([item.agentId, item.source, item.server]);
}

/** What one open form holds: a scope to add into, or the entry being changed. */
interface FormState {
  scope?: McpFileScope;
  editing?: McpFileServer;
}

export function McpSettings(props: { layout: Layout; onBack: () => void }) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const selected = signal("");
  const form = signal<FormState | undefined>(undefined);
  const list = () => host.list<McpServerView>("mcp");
  const load = useLoadState({ targets: () => ["mcp"] });
  const server = () => list().find((item) => key(item) === selected());
  // The projects a server can be saved into: this host's machine's own, whose .mcp.json the
  // host writes. Another machine's is its daemon's file, not this one's to edit.
  const writableProjects = () => {
    const machines = host.list<MachineView>("machines");
    const primary = machines.find((item) => item.kind === "primary");
    if (primary === undefined) return [];
    return host
      .list<ProjectView>("projects")
      .filter((item) => item.machineId === primary.id && !item.archived)
      .sort((a, b) => a.display.localeCompare(b.display));
  };
  const canEdit = () =>
    host.can("mcp.saveServer") && host.can("mcp.deleteServer");
  const groups = () => {
    const agents = new Map<string, McpServerView[]>();
    for (const item of list()) {
      const items = agents.get(item.agentId) ?? [];
      items.push(item);
      agents.set(item.agentId, items);
    }
    return [...agents.entries()];
  };
  const meta = (item: McpServerView) =>
    item.overriddenBy
      ? uiText("mcpOverriddenRow", { source: item.overriddenBy.source })
      : [
          item.source === ".mcp.json"
            ? uiText("mcpProjectSource")
            : item.source,
          transportName(item),
          toolsDescription(item.toolCount),
          item.auth === "needs_login" ? uiText("mcpNotSignedIn") : "",
        ]
          .filter(Boolean)
          .join(" · ");
  const phone = () => props.layout === "phone";
  return (
    <View style={grow}>
      <If
        when={server()}
        else={
          <>
            <If when={phone()}>
              <McpPhoneHeader title={text("settings")} onBack={props.onBack} />
            </If>
            <SectionHeader
              title={text("mcpServers")}
              count={list().length || undefined}
              description={uiText("mcpServersHint")}
            >
              {/* One way to add at a time: the header's only over a list to sit
                  above — on an empty (or still loading) page the empty state's
                  own entry is the only one. */}
              <If when={canEdit() && list().length > 0}>
                <Button
                  label={uiText("mcpAddServer")}
                  size={control.sm}
                  icon="plus"
                  onPress={() => form.set({})}
                />
              </If>
            </SectionHeader>
            <If
              when={list().length}
              else={
                <EmptyState
                  size="page"
                  width="narrow"
                  style={emptyStyle}
                  status={load.shown()}
                  loading={<ListSkeleton label={uiText("loadingMcpServers")} />}
                  error={{
                    title: uiText("mcpDidNotLoad"),
                    description: load.why(),
                    retry: load.retry,
                    retrying: load.retrying(),
                  }}
                  empty={{
                    art: "servers",
                    title: uiText("mcpEmptyTitle"),
                    description: uiText("mcpEmptyHint"),
                    actions: canEdit()
                      ? [
                          {
                            label: uiText("mcpAddServer"),
                            icon: "plus",
                            onPress: () => form.set({}),
                          },
                        ]
                      : undefined,
                  }}
                />
              }
            >
              <SmoothScroll style={grow} scrollbar={false}>
                <Each of={groups()} key={([agentId]) => agentId}>
                  {(group) => (
                    <>
                      <SectionHeader
                        title={group()[1][0]?.agentName ?? ""}
                        count={group()[1].length}
                      />
                      <Each of={group()[1]} key={key}>
                        {(item) => (
                          <EntityRow
                            title={item().server}
                            titleTone={item().overriddenBy ? "muted" : "ink"}
                            strike={!!item().overriddenBy}
                            leading={
                              <Icon
                                name="plugins"
                                size={icon.md}
                                tone="muted"
                              />
                            }
                            meta={meta(item())}
                            status={
                              item().overriddenBy
                                ? undefined
                                : {
                                    label: serverStatus(item()),
                                    color: c()[statusTone(item())],
                                  }
                            }
                            menuLabel={item().server}
                            menu={
                              item().overriddenBy ? undefined : (
                                <ActionItem
                                  label={uiText("settingsDetails")}
                                  onSelect={() => selected.set(key(item()))}
                                />
                              )
                            }
                            onPress={() => selected.set(key(item()))}
                          />
                        )}
                      </Each>
                    </>
                  )}
                </Each>
              </SmoothScroll>
            </If>
          </>
        }
      >
        {(item) => (
          <McpDetail
            item={item}
            layout={props.layout}
            onBack={() => selected.set("")}
          />
        )}
      </If>
      <If when={form()}>
        {(state) => (
          <McpServerForm
            phone={phone()}
            projects={writableProjects()}
            scope={state().scope}
            editing={state().editing}
            onClose={() => form.set(undefined)}
          />
        )}
      </If>
    </View>
  );
}
