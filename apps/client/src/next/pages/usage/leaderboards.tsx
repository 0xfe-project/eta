import type { RoutineSummary, UsageQueryResult } from "@eta/client-contracts";
import type {
  EstimatedUsageCosts,
  NextLeaderboardTab,
  UsageChartMetric,
  UsageSortKey,
} from "../../../shared/usage-model";
import { Image, signal, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  resolveSourceLogoSvg,
  tintedLogo,
  useSourceLogos,
} from "../../../shared/source-logos";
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
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  formatInt,
  formatReportedTokens,
  pctWidth,
} from "../../../shared/usage-format";
import {
  buildNextLeaderboardRows,
  formatEstimatedCost,
} from "../../../shared/usage-model";
import {
  KubaiIcon,
  NextChromeText,
  NextText,
  SegControl,
  WinkfoldAvatar,
} from "../../ui";

// design-value: concept v73 breakdown table columns aligned on 4px grid
const searchWidth = 188;
const shareColWidth = 112;
const sharePctWidth = 36;
const numColWidth = 76;
const sortColWidth = 88;
/** Room for a name of 128 beside the columns, without and with the token split. */
const fullTableMinWidth = 584;
const splitTableMinWidth = 848;
const lbTrackHeight = 4;
const logoTileSize = 20;
const logoImgSize = 12;

export function UsageLeaderboards(props: {
  report: UsageQueryResult;
  estimatedCosts?: EstimatedUsageCosts;
  metric: UsageChartMetric;
  loading?: boolean;
  providerFilter: string;
  providerName: (id: string) => string;
  onToggleProvider: (providerId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const el = () => nextElevation(c());
  const logo = useSourceLogos();

  const tab = signal<NextLeaderboardTab>("models");
  const sortKey = signal<UsageSortKey>("total");
  const sortDir = signal<"desc" | "asc">("desc");
  const query = signal("");

  const routines = () => host.list<RoutineSummary>("routines");
  const agentName = (id: string) => host.agent(id)?.name;
  const agentModel = (id: string) => host.agent(id)?.model ?? undefined;
  const routineName = (id: string) =>
    routines().find((entry) => entry.id === id)?.name;

  const showCost = () =>
    props.estimatedCosts
      ? props.estimatedCosts.hasCatalog ||
        (props.estimatedCosts.totalCost ?? 0) > 0
      : props.report.totals.cost > 0;
  const activeSort = (): UsageSortKey =>
    sortKey() === "cost" && !showCost() ? "total" : sortKey();

  const rows = () =>
    buildNextLeaderboardRows({
      report: props.report,
      estimatedCosts: props.estimatedCosts,
      tab: tab(),
      metric: props.metric,
      agentName,
      agentModel,
      routineName,
      providerName: props.providerName,
      providerFilter: props.providerFilter,
      query: query(),
      sortKey: activeSort(),
      sortDir: sortDir(),
    });

  const toggleSort = (next: UsageSortKey) => {
    if (activeSort() === next) {
      sortDir.set(sortDir() === "desc" ? "asc" : "desc");
    } else {
      sortKey.set(next);
      sortDir.set("desc");
    }
  };

  const sortArrow = (k: UsageSortKey) =>
    activeSort() === k ? (sortDir() === "desc" ? " ↓" : " ↑") : "";

  const tabOptions = () =>
    [
      { value: "models" as const, label: uiText("usageTabModels") },
      { value: "providers" as const, label: uiText("usageTabProviders") },
      { value: "agents" as const, label: uiText("usageTabAgents") },
      { value: "routines" as const, label: uiText("usageRoutinesShort") },
    ] as const;

  /** The table's own width: beside the sidebar it is far narrower than the window. */
  const width = signal(windowSize().width);
  const showTokenSplit = () => width() >= splitTableMinWidth;
  const compactRows = () => width() < fullTableMinWidth;

  const emptyMessage = () =>
    query().trim()
      ? uiText("usageEmptyFilter")
      : props.loading
        ? uiText("usageLoading")
        : uiText("usageEmptyWindow");

  return (
    <View
      testID="next-usage-leaderboards"
      onLayout={({ bounds }) => width.set(bounds.size.width)}
      style={{
        ...el().surfaceStyle,
        borderRadius: radius.lg,
        borderCurve: "continuous",
        overflow: "hidden",
      }}
    >
      {/* Toolbar: 4-dimension tabs + search */}
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          flexWrap: "wrap",
          paddingHorizontal: compactRows() ? space[12] : space[16],
          paddingVertical: space[12],
          borderBottomWidth: border.hair,
          borderColor: c().border,
        }}
      >
        <SegControl
          testID="next-usage-lb-seg"
          value={tab()}
          options={tabOptions()}
          onChange={tab.set}
        />

        <View
          style={{
            ...row,
            gap: space[8],
            width: compactRows() ? "100%" : searchWidth,
            height: control.md,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: c().canvas,
            borderWidth: border.hair,
            borderColor: c().border,
          }}
        >
          <KubaiIcon name="search" sm />
          <Input
            testID="next-usage-lb-search"
            accessibilityLabel={uiText("search")}
            value={query()}
            placeholder={uiText("usageFilterPlaceholder")}
            onChange={({ value }) => query.set(value)}
            style={{
              flex: 1,
              minWidth: 0,
              height: control.sm,
              color: c().ink,
              placeholderColor: c().faint,
              caretColor: c().ink,
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              ...textStyle(type("small")),
            }}
          />
          <If when={query().length > 0}>
            <View
              testID="next-usage-lb-search-clear"
              role="button"
              accessibilityLabel={uiText("close")}
              onPress={() => query.set("")}
              focusVisibleStyle={focusRing(c())}
              style={{
                width: control.sm,
                height: control.sm,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="close" sm />
            </View>
          </If>
        </View>
      </View>

      <If
        when={rows().length > 0}
        else={
          <View
            style={{
              padding: space[24],
              alignItems: "center",
              gap: space[8],
            }}
          >
            <NextText variant="small" tone="muted">
              {emptyMessage()}
            </NextText>
            <If when={query().trim().length > 0}>
              <View
                testID="next-usage-lb-clear-filter"
                role="button"
                focusable
                accessibilityLabel={uiText("clearFilters")}
                onPress={() => query.set("")}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  paddingVertical: space[4],
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  ...el().cardStyle,
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <NextText variant="caption" weight={weight.medium}>
                    {uiText("clearFilters")}
                  </NextText>
                </NextChromeText>
              </View>
            </If>
          </View>
        }
      >
        <View>
          {/* Table Header */}
          <If when={!compactRows()}>
            <View
              style={{
                ...row,
                paddingHorizontal: space[16],
                paddingVertical: space[8],
                gap: space[12],
                backgroundColor: el().recessed,
                borderBottomWidth: border.hair,
                borderColor: c().border,
              }}
            >
              <NextText
                variant="caption"
                tone="muted"
                weight={weight.strong}
                style={{ flex: 1, minWidth: 0 }}
              >
                {uiText("usageColName")}
              </NextText>
              <NextText
                variant="caption"
                tone="muted"
                weight={weight.strong}
                style={{ width: shareColWidth, flexShrink: 0 }}
              >
                {uiText("usageColShare")}
              </NextText>
              <If when={showTokenSplit()}>
                <NextText
                  variant="caption"
                  tone="muted"
                  weight={weight.strong}
                  style={{
                    width: numColWidth,
                    textAlign: "right",
                    flexShrink: 0,
                  }}
                >
                  {uiText("usageInput")}
                </NextText>
                <NextText
                  variant="caption"
                  tone="muted"
                  weight={weight.strong}
                  style={{
                    width: numColWidth,
                    textAlign: "right",
                    flexShrink: 0,
                  }}
                >
                  {uiText("usageOutput")}
                </NextText>
                <NextText
                  variant="caption"
                  tone="muted"
                  weight={weight.strong}
                  style={{
                    width: numColWidth,
                    textAlign: "right",
                    flexShrink: 0,
                  }}
                >
                  {uiText("usageLegendCacheRead")}
                </NextText>
              </If>
              <SortHeader
                testID="next-usage-sort-total"
                label={`${uiText("usageColTotalTokens")}${sortArrow("total")}`}
                active={activeSort() === "total"}
                onPress={() => toggleSort("total")}
              />
              <SortHeader
                testID="next-usage-sort-requests"
                label={`${uiText("usageColRequests")}${sortArrow("requests")}`}
                active={activeSort() === "requests"}
                onPress={() => toggleSort("requests")}
              />
              <If when={showCost()}>
                <SortHeader
                  testID="next-usage-sort-cost"
                  label={`${uiText("usageColCost")}${sortArrow("cost")}`}
                  active={activeSort() === "cost"}
                  onPress={() => toggleSort("cost")}
                />
              </If>
            </View>
          </If>

          {/* Table Rows */}
          <Each of={rows()} key={(item) => `${tab()}:${item.key}`}>
            {(item, index) => {
              const isProviderTab = () => tab() === "providers";
              const isSelectedProvider = () =>
                isProviderTab() && props.providerFilter === item().key;
              const providerSvg = () =>
                isProviderTab()
                  ? resolveSourceLogoSvg(logo, item().key)
                  : undefined;

              return (
                <View
                  testID={
                    isProviderTab()
                      ? `next-usage-provider-row-${item().key}`
                      : undefined
                  }
                  role={isProviderTab() ? "button" : undefined}
                  focusable={isProviderTab() ? true : undefined}
                  accessibilityLabel={
                    isProviderTab() ? item().label : undefined
                  }
                  accessibilityState={
                    isProviderTab()
                      ? { selected: isSelectedProvider() }
                      : undefined
                  }
                  onPress={
                    isProviderTab()
                      ? () => props.onToggleProvider(item().key)
                      : undefined
                  }
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={
                    isProviderTab() ? focusRing(c(), "inset") : undefined
                  }
                  style={{
                    ...row,
                    paddingHorizontal: space[16],
                    paddingVertical: space[12],
                    gap: space[12],
                    borderTopWidth: index() === 0 ? 0 : border.hair,
                    borderColor: c().border,
                    backgroundColor: isSelectedProvider()
                      ? c().selectedSoft
                      : undefined,
                    cursor: isProviderTab() ? "pointer" : undefined,
                  }}
                >
                  {/* Name cell */}
                  <View
                    style={{
                      ...row,
                      gap: space[8],
                      flex: 1,
                      minWidth: 0,
                    }}
                  >
                    <If when={tab() === "agents"}>
                      <WinkfoldAvatar
                        id={
                          item().key !== "__unassigned__"
                            ? item().key
                            : undefined
                        }
                        seed={item().seed}
                        size={avatar.sm}
                      />
                    </If>
                    <If when={isProviderTab()}>
                      <View
                        style={{
                          width: logoTileSize,
                          height: logoTileSize,
                          borderRadius: radius.md,
                          backgroundColor: isSelectedProvider()
                            ? c().blueFill
                            : c().selected,
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <If
                          when={providerSvg()}
                          else={
                            <NextText
                              variant="caption"
                              tone={isSelectedProvider() ? "blue" : "mutedInk"}
                              weight={weight.bold}
                            >
                              {item().label.slice(0, 1).toUpperCase()}
                            </NextText>
                          }
                        >
                          {(mark) => (
                            <Image
                              src={tintedLogo(
                                mark(),
                                isSelectedProvider() ? c().blue : c().ink,
                              )}
                              fadeDuration={0}
                              accessibilityLabel={item().label}
                              style={{
                                width: logoImgSize,
                                height: logoImgSize,
                              }}
                            />
                          )}
                        </If>
                      </View>
                    </If>
                    <View
                      style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}
                    >
                      <NextText
                        variant="small"
                        weight={weight.medium}
                        mono={tab() === "models"}
                        lines={1}
                        style={{ flexShrink: 1, minWidth: 0 }}
                      >
                        {item().label}
                      </NextText>
                      <If when={item().sub}>
                        {(sub) => (
                          <NextText variant="caption" tone="muted" lines={1}>
                            {sub()}
                          </NextText>
                        )}
                      </If>
                    </View>
                  </View>

                  <If
                    when={!compactRows()}
                    else={
                      <NextText
                        variant="small"
                        weight={weight.strong}
                        mono
                        tabular
                      >
                        {showCost()
                          ? formatEstimatedCost(item().cost)
                          : formatReportedTokens(item().total, item())}
                      </NextText>
                    }
                  >
                    {/* Share column */}
                    <View
                      style={{
                        ...row,
                        width: shareColWidth,
                        gap: space[8],
                        flexShrink: 0,
                      }}
                    >
                      <View
                        style={{
                          flex: 1,
                          height: lbTrackHeight,
                          borderRadius: radius.sm,
                          backgroundColor: c().selected,
                          overflow: "hidden",
                        }}
                      >
                        <View
                          style={{
                            height: "100%",
                            width: pctWidth(item().sharePct),
                            borderRadius: radius.sm,
                            backgroundColor:
                              tab() === "models" ? c().blue : c().ink,
                            opacity: opacity.muted,
                          }}
                        />
                      </View>
                      <NextText
                        variant="caption"
                        tone="mutedInk"
                        mono
                        tabular
                        style={{ width: sharePctWidth, textAlign: "right" }}
                      >
                        {`${Math.round(item().sharePct)}%`}
                      </NextText>
                    </View>

                    <If when={showTokenSplit()}>
                      <NextText
                        variant="small"
                        tone="mutedInk"
                        mono
                        tabular
                        lines={1}
                        style={{
                          width: numColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {formatReportedTokens(item().input, item())}
                      </NextText>
                      <NextText
                        variant="small"
                        tone="mutedInk"
                        mono
                        tabular
                        lines={1}
                        style={{
                          width: numColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {formatReportedTokens(item().output, item())}
                      </NextText>
                      <NextText
                        variant="small"
                        tone="mutedInk"
                        mono
                        tabular
                        lines={1}
                        style={{
                          width: numColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {formatReportedTokens(item().cacheRead, item())}
                      </NextText>
                    </If>

                    <NextText
                      variant="small"
                      weight={weight.strong}
                      mono
                      tabular
                      lines={1}
                      style={{
                        width: sortColWidth,
                        textAlign: "right",
                        flexShrink: 0,
                      }}
                    >
                      {formatReportedTokens(item().total, item())}
                    </NextText>

                    <View
                      style={{
                        ...row,
                        width: sortColWidth,
                        justifyContent: "flex-end",
                        gap: space[4],
                        flexShrink: 0,
                      }}
                    >
                      <NextText variant="small" mono tabular lines={1}>
                        {formatInt(item().requests)}
                      </NextText>
                      <If when={item().failed > 0}>
                        <NextText
                          variant="small"
                          tone="red"
                          mono
                          tabular
                          lines={1}
                        >
                          {`(${formatInt(item().failed)})`}
                        </NextText>
                      </If>
                    </View>

                    <If when={showCost()}>
                      <NextText
                        variant="small"
                        weight={weight.strong}
                        mono
                        tabular
                        lines={1}
                        style={{
                          width: sortColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {formatEstimatedCost(item().cost)}
                      </NextText>
                    </If>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </View>
  );
}

function SortHeader(props: {
  label: string;
  active: boolean;
  testID?: string;
  onPress: () => void;
}) {
  const c = colors();
  return (
    <View
      testID={props.testID}
      role="button"
      focusable
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.active }}
      focusVisibleStyle={focusRing(c(), "inset")}
      activeStyle={{ opacity: opacity.hover }}
      onPress={props.onPress}
      style={{
        width: sortColWidth,
        flexShrink: 0,
        alignItems: "flex-end",
        cursor: "pointer",
      }}
    >
      <NextChromeText>
        <NextText
          variant="caption"
          tone={props.active ? "ink" : "muted"}
          weight={weight.strong}
          lines={1}
        >
          {props.label}
        </NextText>
      </NextChromeText>
    </View>
  );
}
