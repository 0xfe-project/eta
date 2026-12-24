import type { ArtifactView, BoardTaskView } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type {
  ArtifactFilters,
  ArtifactSort,
  DayGroup,
} from "../../../shared/artifact-filter";
import type { ArtifactPreviewTarget } from "../../../shared/artifact-preview";
import { platform, signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import {
  applyFilters,
  cleared,
  defaultFilters,
  NO_PUBLISHER,
  pageRows,
  pageWindow,
  publisherCounts,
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
  NextChromeText,
  NextEmptyState,
  NextListSkeleton,
  NextPopover,
  NextStatusBanner,
  NextText,
  SegControl,
} from "../../ui";

// design-value: concept v73 .rs-popover width is 236px, .rs-filter-dot is 5px, row line 2 indent 20px
const popoverWidth = 236;
const filterDotSize = 5;
const rowIndent = 20;
const searchFontSize = 12;

function PageButton(props: {
  label: string;
  accessibilityLabel: string;
  disabled?: boolean;
  selected?: boolean;
  onPress: () => void;
}) {
  const c = colors();
  return (
    <View
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{
        disabled: props.disabled,
        selected: props.selected,
      }}
      activeStyle={props.disabled ? undefined : { opacity: opacity.hover }}
      onPress={props.disabled ? undefined : props.onPress}
      hoverStyle={
        props.disabled ? undefined : { backgroundColor: c().selected }
      }
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        justifyContent: "center",
        minWidth: control.sm,
        height: control.sm,
        paddingHorizontal: space[4],
        borderRadius: radius.md,
        ...(props.selected ? { backgroundColor: c().selected } : {}),
        opacity: props.disabled ? opacity.disabled : 1,
        cursor: props.disabled ? "default" : "pointer",
      }}
    >
      <NextChromeText>
        <NextText
          variant="caption"
          tone={props.selected ? "ink" : "mutedInk"}
          tabular
        >
          {props.label}
        </NextText>
      </NextChromeText>
    </View>
  );
}

/**
 * Right-sidebar Artifacts tab matching concept v73:
 * - Search bar + real advanced filter popover (funnel icon with active blue dot: sort, task-linked, publisher)
 * - Active filter chips + 1-click reset
 * - Borderless 2-line rows grouped by day
 */
export function NextArtifactsTab(props: {
  artifacts: ArtifactView[];
  tasks: BoardTaskView[];
  onOpenArtifact: (artifact: ArtifactPreviewTarget, version?: number) => void;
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
    return host.agent(id)?.name ?? uiText("taskDeletedAgent");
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

  const view = () => pageRows(filtered(), filters());
  const updatePage = (page: number) =>
    filters.set(withFilter(filters(), { page }));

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
              caretColor: c().ink,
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
                accessibilityLabel={text("nextTaskLinkedOnly")}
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
                <NextChromeText>
                  <NextText
                    variant="caption"
                    tone={filters().withTask ? "blue" : "mutedInk"}
                    weight={weight.medium}
                  >
                    {filters().withTask ? text("nextOn") : text("nextOff")}
                  </NextText>
                </NextChromeText>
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
                  <NextChromeText>
                    <NextText
                      variant="caption"
                      tone={filters().publisher === null ? "ink" : "mutedInk"}
                      weight={weight.medium}
                    >
                      {text("nextAll")}
                    </NextText>
                  </NextChromeText>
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
                          maxWidth: "100%",
                          backgroundColor: active()
                            ? nextElevation(c()).cardActive
                            : nextElevation(c()).recessed,
                          cursor: "pointer",
                        }}
                      >
                        <NextChromeText>
                          <NextText
                            variant="caption"
                            tone={active() ? "ink" : "mutedInk"}
                            weight={weight.medium}
                            lines={1}
                          >
                            {publisherName(pub().id)}
                          </NextText>
                        </NextChromeText>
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
        <NextStatusBanner
          testID="next-artifacts-active-filters"
          tone="info"
          compact
          indicator="dot"
          lines={1}
          message={activeFilterSummary()}
          style={{ paddingVertical: space[4], paddingHorizontal: space[8] }}
          trailing={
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
              <NextChromeText>
                <NextText variant="caption" tone="blue" weight={weight.medium}>
                  {text("nextReset")}
                </NextText>
              </NextChromeText>
            </View>
          }
        />
      </If>

      <If
        when={view().rows.length > 0}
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
        <View style={{ gap: space[1] }}>
          <Each of={view().rows} key={(entry) => entry.artifact.id}>
            {(entry) => (
              <View style={{ gap: space[1] }}>
                <If when={entry().heading}>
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
                      {entry().group ? dayGroupLabel(entry().group!) : ""}
                    </NextText>
                  </View>
                </If>

                {(() => {
                  const art = () => entry().artifact;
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
                            openArtifactInBrowser(host, art().id, latestVer(), {
                              modifiers: event.modifiers,
                            }),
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
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        paddingVertical: space[8],
                        paddingHorizontal: space[8],
                        borderRadius: radius.lg,
                        gap: space[2],
                        cursor: "pointer",
                      }}
                    >
                      <NextChromeText>
                        <View style={{ ...row, gap: space[8] }}>
                          <KubaiIcon name="artifact" sm />
                          <NextText
                            variant="small"
                            weight={weight.medium}
                            lines={1}
                            style={{ flex: 1, minWidth: 0 }}
                          >
                            {art().title}
                          </NextText>
                          <If when={latestVer() !== undefined}>
                            <View
                              testID={`next-artifact-version-${art().id}`}
                              style={{
                                paddingHorizontal: space[4],
                                paddingVertical: space[1],
                                borderRadius: radius.sm,
                                backgroundColor: c().blueFill,
                                flexShrink: 0,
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
                          testID={`next-artifact-meta-${art().id}`}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingLeft: rowIndent,
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone="muted"
                            lines={1}
                            style={{ flexShrink: 1, minWidth: 0 }}
                          >
                            {pub()
                              ? `${pub()} · ${relativeTime(art().updatedAt)}`
                              : relativeTime(art().updatedAt)}
                          </NextText>
                          <If when={tNum() && art().taskId}>
                            <View
                              testID={`next-artifact-task-${art().id}`}
                              role="button"
                              onPress={() => props.onOpenTask(art().taskId!)}
                              style={{ cursor: "pointer", flexShrink: 0 }}
                            >
                              <NextText variant="caption" tone="blue" mono>
                                {tNum()}
                              </NextText>
                            </View>
                          </If>
                        </View>
                      </NextChromeText>
                    </View>
                  );
                })()}
              </View>
            )}
          </Each>
        </View>

        <View
          testID="next-artifacts-pagination"
          style={{
            ...row,
            justifyContent: "space-between",
            alignItems: "center",
            gap: space[8],
            paddingTop: space[4],
            paddingHorizontal: space[8],
          }}
        >
          <NextText variant="caption" tone="muted" tabular>
            {uiText("artifactsRange", {
              first: view().first,
              last: view().last,
              total: filtered().length,
            })}
          </NextText>
          <If when={view().pages > 1}>
            <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
              <PageButton
                label="‹"
                accessibilityLabel={uiText("artifactsPreviousPage")}
                disabled={view().page === 1}
                onPress={() => updatePage(view().page - 1)}
              />
              <Each of={pageWindow(view().page, view().pages)}>
                {(number) => (
                  <If
                    when={number() !== null}
                    else={
                      <NextText variant="caption" tone="muted">
                        …
                      </NextText>
                    }
                  >
                    <PageButton
                      label={String(number())}
                      accessibilityLabel={uiText("artifactsPage", {
                        page: number(),
                      })}
                      selected={number() === view().page}
                      onPress={() => updatePage(number()!)}
                    />
                  </If>
                )}
              </Each>
              <PageButton
                label="›"
                accessibilityLabel={uiText("artifactsNextPage")}
                disabled={view().page === view().pages}
                onPress={() => updatePage(view().page + 1)}
              />
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
