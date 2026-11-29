import type {
  MachineView,
  ProjectResults,
  ProjectView,
} from "@eta/client-contracts";
import { computed, effect, resource, signal, View } from "nsh";
import {
  Button,
  colors,
  focusRing,
  grow,
  Icon,
  Label,
  ListSkeleton,
  row,
  SmoothScroll,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import {
  control,
  icon,
  opacity,
  sizes,
  space,
} from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { SearchField } from "../../../ui/search-field";

/** Read-only workspace browser for one project, on the primary or a remote daemon machine. */
export function ConversationFiles(props: {
  project: ProjectView;
  phone: boolean;
  onOpenFile: (path: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const currentPath = signal("");
  const query = signal("");
  // Another project starts at its root, unfiltered.
  effect(() => {
    void props.project.id;
    currentPath.set("");
    query.set("");
  });
  const listing = resource(
    () => ({ projectId: props.project.id, path: currentPath() }),
    (source) =>
      host.call<ProjectResults["directory"]>("projects", "directory", source),
  );
  /** Where the project is, with its machine's name when that is not this host's. */
  const place = () => {
    const machine = host
      .list<MachineView>("machines")
      .find((entry) => entry.id === props.project.machineId);
    return machine === undefined || machine.kind === "primary"
      ? props.project.display
      : `${machine.name} · ${props.project.display}`;
  };

  function openDirectory(path: string) {
    query.set("");
    currentPath.set(path);
  }

  const needle = () => query().trim().toLowerCase();
  const filteredEntries = computed(() => {
    const entries = listing()?.entries ?? [];
    return needle()
      ? entries.filter((entry) => entry.name.toLowerCase().includes(needle()))
      : entries;
  });
  /** Each folder down to the current one: `src`, `src/app`. */
  const crumbs = computed(() =>
    currentPath() === ""
      ? []
      : currentPath()
          .split("/")
          .map((label, index, parts) => ({
            label,
            path: parts.slice(0, index + 1).join("/"),
          })),
  );
  const rowHeight = () => (props.phone ? control.touch : space[32]);

  return (
    <View style={grow}>
      <View
        style={{
          ...row,
          height: sizes.sectionHeader,
          gap: space[8],
          paddingLeft: space[12],
          paddingRight: space[8],
          flexShrink: 0,
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Label variant="caption" tone="muted" lines={1}>
            {place()}
          </Label>
        </View>
        <Button
          label={uiText("filesRefresh")}
          tooltip={uiText("filesRefresh")}
          icon="refresh"
          iconOnly
          tone="ghost"
          labelTone="muted"
          hoverTone="ink"
          size={control.sm}
          onPress={listing.refetch}
        />
      </View>
      <View
        style={{
          ...row,
          height: sizes.sectionHeader,
          gap: space[8],
          paddingHorizontal: space[12],
          flexShrink: 0,
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <SearchField
          label={uiText("filesSearch")}
          placeholder={uiText("filesSearchPlaceholder")}
          clearLabel={uiText("filesClearSearch")}
          compact
          value={query()}
          onChange={query.set}
          style={{ flex: 1 }}
        />
      </View>
      <If when={currentPath()}>
        <View
          style={{
            ...row,
            minHeight: space[32],
            gap: space[4],
            paddingHorizontal: space[8],
            paddingVertical: space[4],
            flexShrink: 0,
            flexWrap: "wrap",
            borderBottomWidth: 1,
            borderColor: c().border,
            backgroundColor: c().canvas,
          }}
        >
          <Button
            label={uiText("filesUp")}
            icon="back"
            iconOnly
            tone="ghost"
            labelTone="muted"
            hoverTone="ink"
            size={control.sm}
            onPress={() => openDirectory(crumbs().at(-2)?.path ?? "")}
          />
          <View
            role="button"
            accessibilityLabel={uiText("filesRoot")}
            onPress={() => openDirectory("")}
            hoverStyle={{ opacity: opacity.muted }}
            focusVisibleStyle={focusRing(c())}
            style={{ cursor: "pointer", paddingHorizontal: space[4] }}
          >
            <Label variant="caption" tone="muted">
              {props.project.name}
            </Label>
          </View>
          <Each of={crumbs()} key={(crumb) => crumb.path}>
            {(crumb) => (
              <View style={{ ...row, gap: space[4] }}>
                <Label variant="caption" tone="faint">
                  /
                </Label>
                <View
                  role="button"
                  accessibilityLabel={crumb().label}
                  onPress={() => openDirectory(crumb().path)}
                  hoverStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{ cursor: "pointer", paddingHorizontal: space[4] }}
                >
                  <Label
                    variant="caption"
                    tone={crumb().path === currentPath() ? "ink" : "muted"}
                    lines={1}
                  >
                    {crumb().label}
                  </Label>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If
        when={
          !listing.loading() && !listing.error() && filteredEntries().length > 0
        }
        else={
          <EmptyState
            size="page"
            width="narrow"
            status={
              listing.loading()
                ? "loading"
                : listing.error()
                  ? "error"
                  : "empty"
            }
            loading={<ListSkeleton label={uiText("filesLoading")} />}
            error={{
              title: uiText("filesLoadError"),
              description: listing.error()
                ? problemText(listing.error())
                : undefined,
              retry: listing.refetch,
            }}
            empty={
              needle()
                ? {
                    title: uiText("filesNoMatch", { query: query().trim() }),
                    actions: [
                      {
                        label: uiText("filesClearSearch"),
                        onPress: () => query.set(""),
                      },
                    ],
                  }
                : { title: uiText("filesEmpty") }
            }
            style={{
              paddingHorizontal: space[16],
              paddingVertical: space[24],
            }}
          />
        }
      >
        <SmoothScroll style={grow} scrollbar={false}>
          <View style={{ paddingVertical: space[4] }}>
            <Each of={filteredEntries()} key={(entry) => entry.path}>
              {(entry) => (
                <View
                  role="button"
                  accessibilityLabel={entry().name}
                  onPress={() => {
                    if (entry().kind === "directory")
                      openDirectory(entry().path);
                    else props.onOpenFile(entry().path);
                  }}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: rowHeight(),
                    paddingHorizontal: space[12],
                    gap: space[8],
                    cursor: "pointer",
                  }}
                >
                  <Icon
                    name={entry().kind === "directory" ? "folder" : "file"}
                    size={icon.sm}
                    tone="muted"
                  />
                  <Label
                    variant="small"
                    lines={1}
                    style={{
                      flex: 1,
                      opacity: entry().hidden ? opacity.muted : 1,
                    }}
                  >
                    {entry().name}
                  </Label>
                  <If when={entry().kind === "directory"}>
                    <Icon name="right" size={icon.sm} tone="muted" />
                  </If>
                </View>
              )}
            </Each>
            <If when={listing()?.truncated}>
              <View
                style={{
                  paddingHorizontal: space[12],
                  paddingVertical: space[8],
                }}
              >
                <Label variant="caption" tone="faint">
                  {uiText("filesTruncated", {
                    count: listing()?.entries.length ?? 0,
                  })}
                </Label>
              </View>
            </If>
          </View>
        </SmoothScroll>
      </If>
    </View>
  );
}
