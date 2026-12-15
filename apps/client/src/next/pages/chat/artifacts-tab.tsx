import type { ArtifactView, BoardTaskView } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type {
  ArtifactFilters,
  ArtifactSort,
  DayGroup,
} from "../../../shared/artifact-filter";
import { platform, signal, View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import {
  applyFilters,
  cleared,
  dayGroup,
  defaultFilters,
  NO_PUBLISHER,
  publisherCounts,
  timeOf,
  withFilter,
} from "../../../shared/artifact-filter";
import { isBrowserPickerModifier } from "../../../shared/browsers";
import { openArtifactInBrowser } from "../../../shared/preview-url";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextEmptyState,
  NextListSkeleton,
  NextPopover,
  NextText,
  SegControl,
} from "../../ui";

// design-value: concept v73 .rs-popover width is 236px, .rs-filter-dot is 5px, row line 2 indent 20px
const popoverWidth = 236;
const filterDotSize = 5;
const rowIndent = 20;
const searchFontSize = 12;

/**
 * Right-sidebar Artifacts tab matching concept v73:
 * - Search bar + real advanced filter popover (funnel icon with active blue dot: sort, task-linked, publisher)
 * - Active filter chips + 1-click reset
 * - Borderless 2-line rows grouped by day
 */
export function NextArtifactsTab(props: {
  artifacts: ArtifactView[];
  tasks: BoardTaskView[];
  onOpenArtifact: (artifact: ArtifactView, version?: number) => void;
  onOpenTask: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const filters = signal<ArtifactFilters>(defaultFilters);
  const filterOpen = signal(false);
  const artifactsLoad = useLoadState({ targets: () => ["artifacts"] });

  const el = () => nextElevation(c());

  const hasAdvancedFilter = () =>
    filters().withTask || filters().publisher !== null;

  const publishers = () => publisherCounts(props.artifacts, filters());
  const filtered = () => applyFilters(props.artifacts, filters());

  const dayGroupLabel = (group: DayGroup): string => {
    switch (group) {
      case "today":
        return text("nextToday");
      case "yesterday":
        return text("nextYesterday");
      default:
        return text("nextEarlier");
    }
  };

  const publisherName = (id: string) => {
    if (id === NO_PUBLISHER) return text("nextUnknown");
    return host.agent(id)?.name ?? id;
  };

  const activeFilterSummary = () => {
    const parts: string[] = [];
    if (filters().publisher !== null) {
      parts.push(
        `${text("nextPublisher")}: ${publisherName(filters().publisher!)}`,
      );
    }
    if (filters().withTask) {
      parts.push(text("nextTaskLinkedOnly"));
    }
    return parts.join(" · ");
  };

  const taskNumberFor = (taskId: string | null) => {
    if (!taskId) return undefined;
    const found = props.tasks.find((t) => t.id === taskId);
    return found ? `#${found.number}` : undefined;
  };

  const grouped = () => {
    const items = filtered();
    const f = filters();
    if (f.sort === "title") {
      return items.length ? [{ label: "", items }] : [];
    }
    const groups: { label: string; items: ArtifactView[] }[] = [];
    const byKey = new Map<DayGroup, ArtifactView[]>();
    for (const art of items) {
      const g = dayGroup(timeOf(art, f.sort));
      let list = byKey.get(g);
      if (!list) {
        list = [];
        byKey.set(g, list);
        groups.push({ label: dayGroupLabel(g), items: list });
      }
      list.push(art);
    }
    return groups;
  };

  function attachContextMenu(artifact: ArtifactView) {
    return (node: ViewRef | null) => {
      if (!node || platform.os !== "web") return;
      const el = node as unknown as {
        addEventListener?: (
          type: string,
          fn: (e: {
            ctrlKey?: boolean;
            metaKey?: boolean;
            preventDefault?: () => void;
          }) => void,
        ) => void;
      };
      el.addEventListener?.("contextmenu", (event) => {
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault?.();
          void host.action(() =>
            openArtifactInBrowser(
              host,
              artifact.id,
              artifact.versions[0]?.number,
            ),
          );
        }
      });
    };
  }

  return (
    <View
      testID="next-tab-artifacts"
      style={{ width: "100%", minWidth: 0, gap: space[8] }}
    >
      <View
        style={{
          ...row,
          gap: space[8],
          position: "relative",
          zIndex: layer.sticky,
        }}
      >
        <View
          style={{
            ...row,
            flex: 1,
            minWidth: 0,
            height: control.md,
            paddingHorizontal: space[8],
            borderRadius: radius.lg,
            ...el().cardStyle,
            gap: space[4],
          }}
        >
          <KubaiIcon name="search" sm />
          <Input
            testID="next-artifacts-search"
            accessibilityLabel={text("nextSearchArtifacts")}
            value={filters().query}
            onChange={({ value }) =>
              filters.set(withFilter(filters(), { query: value }))
            }
            placeholder={text("nextSearchArtifacts")}
            style={{
              flex: 1,
              minWidth: 0,
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              fontSize: searchFontSize,
              color: c().ink,
              placeholderColor: c().faint,
              backgroundColor: "transparent",
              padding: 0,
            }}
          />
        </View>

        <NextPopover
          open={filterOpen()}
          onOpenChange={filterOpen.set}
          align="end"
          popupStyle={{
            width: popoverWidth,
            borderRadius: radius.lg,
            padding: space[12],
            gap: space[12],
          }}
          trigger={
            <View
              testID="next-artifacts-filter-btn"
              role="button"
              accessibilityLabel={text("nextSortAndFilter")}
              accessibilityState={{ expanded: filterOpen() }}
              hoverStyle={{
                backgroundColor: hasAdvancedFilter()
                  ? c().blueFill
                  : el().cardHover,
              }}
              focusVisibleStyle={focusRing(c())}
              style={{
                width: control.md,
                height: control.md,
                borderRadius: radius.lg,
                ...(hasAdvancedFilter()
                  ? {
                      backgroundColor: c().blueFill,
                      borderWidth: border.hair,
                      borderColor: c().blue,
                    }
                  : filterOpen()
                    ? {
                        ...el().cardStyle,
                        backgroundColor: el().cardActive,
                      }
                    : el().cardStyle),
                alignItems: "center",
                justifyContent: "center",
                position: "relative",
                flexShrink: 0,
                cursor: "pointer",
              }}
            >
              <KubaiIcon
                name="funnel"
                sm
                tone={hasAdvancedFilter() ? "blue" : undefined}
              />
              <If when={hasAdvancedFilter()}>
                <View
                  testID="next-artifacts-filter-dot"
                  style={{
                    position: "absolute",
                    top: space[4],
                    right: space[4],
                    width: filterDotSize,
                    height: filterDotSize,
                    borderRadius: radius.pill,
                    backgroundColor: c().blue,
                  }}
                />
              </If>
            </View>
          }
        >
          <View
            testID="next-artifacts-filter-popover"
            style={{ gap: space[12] }}
          >
            <View style={{ gap: space[4] }}>
              <NextText variant="caption" tone="muted" weight={weight.strong}>
                {text("nextSortBy")}
              </NextText>
              <SegControl<ArtifactSort>
                testID="next-artifacts-sort"
                value={filters().sort === "title" ? "title" : "updated"}
                options={[
                  { value: "updated", label: text("nextSortUpdated") },
                  { value: "title", label: text("nextSortTitle") },
                ]}
                onChange={(sort) =>
                  filters.set(withFilter(filters(), { sort }))
                }
              />
            </View>

            <View style={{ height: space[1], backgroundColor: c().border }} />

            <View style={{ ...row, justifyContent: "space-between" }}>
              <NextText variant="caption" tone="ink">
                {text("nextTaskLinkedOnly")}
              </NextText>
              <View
                testID="next-artifacts-task-only-toggle"
                role="button"
                accessibilityState={{ checked: filters().withTask }}
                onPress={() =>
                  filters.set(
                    withFilter(filters(), { withTask: !filters().withTask }),
                  )
                }
                style={{
                  paddingVertical: space[2],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: filters().withTask
                    ? c().blueFill
                    : nextElevation(c()).recessed,
                  cursor: "pointer",
                }}
              >
                <NextText
                  variant="caption"
                  tone={filters().withTask ? "blue" : "mutedInk"}
                  weight={weight.medium}
                >
                  {filters().withTask ? text("nextOn") : text("nextOff")}
                </NextText>
              </View>
            </View>

            <View style={{ height: space[1], backgroundColor: c().border }} />

            <View style={{ gap: space[4] }}>
              <NextText variant="caption" tone="muted" weight={weight.strong}>
                {text("nextPublisher")}
              </NextText>
              <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
                <View
                  role="button"
                  onPress={() =>
                    filters.set(withFilter(filters(), { publisher: null }))
                  }
                  style={{
                    paddingVertical: space[2],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor:
                      filters().publisher === null
                        ? nextElevation(c()).cardActive
                        : nextElevation(c()).recessed,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone={filters().publisher === null ? "ink" : "mutedInk"}
                    weight={weight.medium}
                  >
                    {text("nextAll")}
                  </NextText>
                </View>

                <Each of={publishers().publishers} key={(p) => p.id}>
                  {(pub) => {
                    const active = () => filters().publisher === pub().id;
                    return (
                      <View
                        role="button"
                        onPress={() =>
                          filters.set(
                            withFilter(filters(), { publisher: pub().id }),
                          )
                        }
                        style={{
                          paddingVertical: space[2],
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          backgroundColor: active()
                            ? nextElevation(c()).cardActive
                            : nextElevation(c()).recessed,
                          cursor: "pointer",
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone={active() ? "ink" : "mutedInk"}
                          weight={weight.medium}
                        >
                          {publisherName(pub().id)}
                        </NextText>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </View>
          </View>
        </NextPopover>
      </View>

      <If when={hasAdvancedFilter()}>
        <View
          testID="next-artifacts-active-filters"
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            paddingVertical: space[4],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: c().blueFill,
          }}
        >
          <NextText
            variant="caption"
            tone="blue"
            weight={weight.medium}
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {activeFilterSummary()}
          </NextText>
          <View
            testID="next-artifacts-reset-btn"
            role="button"
            accessibilityLabel={text("nextReset")}
            onPress={() =>
              filters.set({ ...cleared(filters()), sort: "updated" })
            }
            hoverStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              paddingVertical: space[1],
              paddingHorizontal: space[4],
              borderRadius: radius.sm,
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <NextText variant="caption" tone="blue" weight={weight.medium}>
              {text("nextReset")}
            </NextText>
          </View>
        </View>
      </If>

      <If
        when={grouped().length > 0}
        else={
          <NextEmptyState
            testID="next-artifacts-tab-empty"
            size="card"
            load={artifactsLoad}
            status={
              props.artifacts.length > 0 ? "empty" : artifactsLoad.shown()
            }
            loading={
              <NextListSkeleton
                label={text("nextLoadingArtifacts")}
                compact
                rows={4}
              />
            }
            empty={{
              title: text("nextNoArtifacts"),
              actions:
                props.artifacts.length > 0
                  ? [
                      {
                        label: text("nextReset"),
                        onPress: () => filters.set(cleared(filters())),
                      },
                    ]
                  : undefined,
            }}
          />
        }
      >
        <View style={{ gap: space[4] }}>
          <Each of={grouped()} key={(g) => g.label || "all"}>
            {(grp) => (
              <View style={{ gap: space[1] }}>
                <If when={grp().label}>
                  {(lbl) => (
                    <View
                      style={{
                        paddingTop: space[8],
                        paddingHorizontal: space[8],
                        paddingBottom: space[2],
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="muted"
                        weight={weight.medium}
                      >
                        {lbl()}
                      </NextText>
                    </View>
                  )}
                </If>

                <Each of={grp().items} key={(a) => a.id}>
                  {(art) => {
                    const latestVer = () => art().versions[0]?.number;
                    const pub = () =>
                      art().publisherAgentId
                        ? (host.agent(art().publisherAgentId)?.name ?? "")
                        : "";
                    const tNum = () => taskNumberFor(art().taskId);
                    return (
                      <View
                        ref={attachContextMenu(art())}
                        testID={`next-artifact-row-${art().id}`}
                        role="button"
                        accessibilityLabel={art().title}
                        onPress={(event) => {
                          filterOpen.set(false);
                          if (isBrowserPickerModifier(event?.modifiers)) {
                            void host.action(() =>
                              openArtifactInBrowser(
                                host,
                                art().id,
                                latestVer(),
                                { modifiers: event.modifiers },
                              ),
                            );
                            return;
                          }
                          props.onOpenArtifact(art(), latestVer());
                        }}
                        onContextMenu={(event) => {
                          if (platform.os === "web") return;
                          if (
                            !event.modifiers.control &&
                            !event.modifiers.platform &&
                            !isBrowserPickerModifier(event.modifiers)
                          ) {
                            return;
                          }
                          void host.action(() =>
                            openArtifactInBrowser(host, art().id, latestVer(), {
                              modifiers: event.modifiers,
                            }),
                          );
                        }}
                        hoverStyle={el().cardStyle}
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          paddingVertical: space[8],
                          paddingHorizontal: space[8],
                          borderRadius: radius.lg,
                          ...el().cardGhostStyle,
                          gap: space[2],
                          cursor: "pointer",
                        }}
                      >
                        <View style={{ ...row, gap: space[8] }}>
                          <KubaiIcon name="artifact" sm />
                          <NextText
                            variant="small"
                            weight={weight.medium}
                            lines={1}
                            style={{ flex: 1 }}
                          >
                            {art().title}
                          </NextText>
                          <If when={latestVer() !== undefined}>
                            <View
                              style={{
                                paddingHorizontal: space[4],
                                paddingVertical: space[1],
                                borderRadius: radius.sm,
                                backgroundColor: c().blueFill,
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone="blue"
                                mono
                                weight={weight.strong}
                              >
                                {`v${latestVer()}`}
                              </NextText>
                            </View>
                          </If>
                        </View>

                        <View
                          style={{
                            ...row,
                            gap: space[4],
                            paddingLeft: rowIndent,
                          }}
                        >
                          <NextText variant="caption" tone="muted" lines={1}>
                            {pub()
                              ? `${pub()} · ${relativeTime(art().updatedAt)}`
                              : relativeTime(art().updatedAt)}
                          </NextText>
                          <If when={tNum() && art().taskId}>
                            <View
                              role="button"
                              onPress={() => props.onOpenTask(art().taskId!)}
                              style={{ cursor: "pointer" }}
                            >
                              <NextText variant="caption" tone="blue" mono>
                                {tNum()}
                              </NextText>
                            </View>
                          </If>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}
