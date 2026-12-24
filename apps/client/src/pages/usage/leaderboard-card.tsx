import type { RoutineSummary, UsageQueryResult } from "@eta/client-contracts";
import type { Layout } from "../../components";
import type { EstimatedUsageCosts } from "../../shared/usage-model";
import { signal, View } from "nsh";
import {
  Button,
  ChromeText,
  colors,
  focusRing,
  Label,
  row,
} from "../../components";
import { control, opacity, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { formatEstimatedCost } from "../../shared/usage-model";
import { SearchField, Segmented } from "../../ui";
import { formatInt, formatReportedTokens, pctWidth } from "./format";

type LeaderboardTab = "models" | "providers" | "agents" | "routines";
type SortKey = "total" | "requests" | "cost";

const searchWidth = 192;
const shareColWidth = 120;
const sharePctWidth = 36;
const numColWidth = 80;
const sortColWidth = 88;
const meterHeight = 4;

interface LeaderboardRow {
  key: string;
  label: string;
  sub?: string | undefined;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  requests: number;
  failed: number;
  cost: number | null;
}

export function LeaderboardCard(props: {
  layout: Layout;
  providerFilter: string;
  report: UsageQueryResult;
  estimatedCosts?: EstimatedUsageCosts;
  providerName: (id: string) => string;
}) {
  const host = useHost();
  const c = colors();
  const tab = signal<LeaderboardTab>("models");
  const sortKey = signal<SortKey>("total");
  const sortDir = signal<"desc" | "asc">("desc");
  const query = signal("");

  const routines = () => host.list<RoutineSummary>("routines");

  const unfilteredRows = (): LeaderboardRow[] => {
    const activeTab = tab();
    if (activeTab === "models") {
      return props.report.models.map((item) => ({
        key: `${item.provider}:${item.model}`,
        label: item.model,
        sub: props.providerName(item.provider),
        input: item.input,
        output: item.output,
        cacheRead: item.cacheRead,
        cacheWrite: item.cacheWrite,
        total: item.total,
        requests: item.requests,
        failed: item.failed,
        cost: props.estimatedCosts
          ? (props.estimatedCosts.modelCosts.get(
              `${item.provider}:${item.model}`,
            ) ?? null)
          : item.cost,
      }));
    }
    if (activeTab === "providers") {
      const list =
        props.providerFilter === "all"
          ? props.report.providers
          : props.report.providers.filter(
              (item) => item.provider === props.providerFilter,
            );
      return list.map((item) => {
        const display = props.providerName(item.provider);
        return {
          key: item.provider,
          label: display,
          sub: display !== item.provider ? item.provider : undefined,
          input: item.input,
          output: item.output,
          cacheRead: item.cacheRead,
          cacheWrite: item.cacheWrite,
          total: item.total,
          requests: item.requests,
          failed: item.failed,
          cost: props.estimatedCosts
            ? (props.estimatedCosts.providerCosts.get(item.provider) ?? null)
            : item.cost,
        };
      });
    }
    if (activeTab === "agents") {
      return props.report.agents.map((item) => {
        const agent = item.agentId ? host.agent(item.agentId) : undefined;
        return {
          key: item.agentId ?? "__unassigned__",
          label: item.agentId
            ? (agent?.name ?? item.agentId)
            : uiText("usageUnassignedSession"),
          sub: agent?.model ?? undefined,
          input: item.input,
          output: item.output,
          cacheRead: item.cacheRead,
          cacheWrite: item.cacheWrite,
          total: item.total,
          requests: item.requests,
          failed: item.failed,
          cost: props.estimatedCosts?.hasCatalog
            ? item.cost > 0
              ? item.cost
              : null
            : item.cost,
        };
      });
    }
    return props.report.routines.map((item) => {
      const routine = routines().find((entry) => entry.id === item.routineId);
      return {
        key: item.routineId,
        label: routine?.name ?? item.routineId,
        input: item.input,
        output: item.output,
        cacheRead: item.cacheRead,
        cacheWrite: item.cacheWrite,
        total: item.total,
        requests: item.requests,
        failed: item.failed,
        cost: props.estimatedCosts?.hasCatalog
          ? item.cost > 0
            ? item.cost
            : null
          : item.cost,
      };
    });
  };

  /**
   * Whether anything in the window has a price. Subscriptions and gateways report none, so the
   * cost column would be $0.00 on every row: it is left out then, and so is sorting by it.
   */
  const showCost = () =>
    props.estimatedCosts
      ? props.estimatedCosts.hasCatalog ||
        (props.estimatedCosts.totalCost ?? 0) > 0
      : props.report.totals.cost > 0;
  const activeSort = (): SortKey =>
    sortKey() === "cost" && !showCost() ? "total" : sortKey();

  const rows = () => {
    const q = query().trim().toLowerCase();
    const k = activeSort();
    const dir = sortDir();
    return unfilteredRows()
      .filter(
        (item) =>
          !q ||
          item.label.toLowerCase().includes(q) ||
          (item.sub && item.sub.toLowerCase().includes(q)),
      )
      .slice()
      .sort((a, b) => {
        if (k === "cost") {
          if (a.cost === null && b.cost === null) return b.total - a.total;
          if (a.cost === null) return 1;
          if (b.cost === null) return -1;
          return dir === "desc" ? b.cost - a.cost : a.cost - b.cost;
        }
        return dir === "desc" ? b[k] - a[k] : a[k] - b[k];
      });
  };

  /** A row's share is of the tokens, whatever the sort: costs are often all zero. */
  const shareDenom = () =>
    unfilteredRows().reduce((acc, item) => acc + item.total, 0);
  const sharePct = (item: LeaderboardRow) => {
    const denom = shareDenom();
    return denom > 0 ? Math.min(100, (item.total / denom) * 100) : 0;
  };

  const toggleSort = (next: SortKey) => {
    if (activeSort() === next) {
      sortDir.set(sortDir() === "desc" ? "asc" : "desc");
    } else {
      sortKey.set(next);
      sortDir.set("desc");
    }
  };

  const sortArrow = (k: SortKey) =>
    activeSort() === k ? (sortDir() === "desc" ? " ↓" : " ↑") : "";

  const tabOptions = () =>
    [
      { value: "models" as const, label: uiText("usageTabModels") },
      { value: "providers" as const, label: uiText("usageTabProviders") },
      { value: "agents" as const, label: uiText("usageTabAgents") },
      { value: "routines" as const, label: uiText("usageTabRoutines") },
    ] as const;

  const sortOptions = () => [
    { value: "total" as const, label: uiText("usageColTotalTokens") },
    { value: "requests" as const, label: uiText("usageColRequests") },
    ...(showCost()
      ? [{ value: "cost" as const, label: uiText("usageColCost") }]
      : []),
  ];

  const phone = () => props.layout === "phone";
  const desktop = () => props.layout === "desktop";

  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: c().border,
        backgroundColor: c().canvas,
      }}
    >
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          justifyContent: "space-between",
          gap: space[8],
          paddingHorizontal: space[12],
          paddingVertical: space[8],
          borderBottomWidth: 1,
          borderColor: c().border,
          backgroundColor: c().surface,
        }}
      >
        <Segmented
          options={tabOptions()}
          value={tab()}
          height={control.md}
          boldActive
          onChange={tab.set}
        />
        <View
          style={{ ...row, gap: space[8], width: phone() ? "100%" : undefined }}
        >
          <SearchField
            label={uiText("search")}
            placeholder={uiText("usageFilterPlaceholder")}
            value={query()}
            compact
            style={{ width: phone() ? "100%" : searchWidth }}
            onChange={query.set}
          />
        </View>
      </View>

      <If when={phone() && rows().length > 0}>
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            paddingHorizontal: space[12],
            paddingVertical: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
            backgroundColor: c().surface,
          }}
        >
          <Label variant="caption" tone="muted">
            {uiText("usageSortBy")}
          </Label>
          <Segmented
            options={sortOptions()}
            value={activeSort()}
            height={control.sm}
            boldActive
            onChange={(next) => toggleSort(next)}
          />
        </View>
      </If>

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
            <Label variant="small" tone="muted">
              {query().trim()
                ? uiText("usageEmptyFilter")
                : uiText("usageEmptyWindow")}
            </Label>
            <If when={query().trim().length > 0}>
              <Button
                label={uiText("clearFilters")}
                size={control.sm}
                onPress={() => query.set("")}
              />
            </If>
          </View>
        }
      >
        <If
          when={!phone()}
          else={
            <View>
              <Each of={rows()} key={(item) => item.key}>
                {(item, index) => {
                  const sPct = () => sharePct(item());
                  return (
                    <View
                      style={{
                        paddingHorizontal: space[12],
                        paddingVertical: space[12],
                        gap: space[4],
                        borderTopWidth: index() === 0 ? 0 : 1,
                        borderColor: c().border,
                      }}
                    >
                      <View
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          gap: space[8],
                        }}
                      >
                        <View
                          style={{
                            ...row,
                            gap: space[4],
                            flex: 1,
                            minWidth: 0,
                          }}
                        >
                          <Label
                            variant="small"
                            weight={weight.strong}
                            lines={1}
                          >
                            {item().label}
                          </Label>
                          <If when={item().sub}>
                            <Label variant="caption" tone="muted" lines={1}>
                              {item().sub}
                            </Label>
                          </If>
                        </View>
                        <Label variant="small" weight={weight.strong} mono>
                          {showCost()
                            ? formatEstimatedCost(item().cost)
                            : formatReportedTokens(item().total, item())}
                        </Label>
                      </View>
                      <View style={{ ...row, gap: space[8] }}>
                        <View
                          style={{
                            flex: 1,
                            height: meterHeight,
                            backgroundColor: c().selected,
                          }}
                        >
                          <View
                            style={{
                              height: "100%",
                              width: pctWidth(sPct()),
                              backgroundColor: c().ink,
                            }}
                          />
                        </View>
                        <Label variant="caption" tone="muted" mono>
                          {`${Math.round(sPct())}%`}
                        </Label>
                      </View>
                      <View
                        style={{
                          ...row,
                          flexWrap: "wrap",
                          columnGap: space[12],
                          rowGap: space[2],
                        }}
                      >
                        <Label variant="caption" tone="muted" mono>
                          {uiText("usageMobileTotal", {
                            value: formatReportedTokens(item().total, item()),
                          })}
                        </Label>
                        <Label variant="caption" tone="muted" mono>
                          {uiText("usageMobileIn", {
                            value: formatReportedTokens(item().input, item()),
                          })}
                        </Label>
                        <Label variant="caption" tone="muted" mono>
                          {uiText("usageMobileOut", {
                            value: formatReportedTokens(item().output, item()),
                          })}
                        </Label>
                        <Label variant="caption" tone="muted" mono>
                          {uiText("usageMobileReq", {
                            value: formatInt(item().requests),
                          })}
                        </Label>
                        <If when={item().failed > 0}>
                          <Label variant="caption" tone="red" mono>
                            {`(${formatInt(item().failed)})`}
                          </Label>
                        </If>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
          }
        >
          <View>
            <View
              style={{
                ...row,
                paddingHorizontal: space[12],
                paddingVertical: space[8],
                gap: space[12],
                borderBottomWidth: 1,
                borderColor: c().border,
                backgroundColor: c().surface,
              }}
            >
              <Label
                variant="caption"
                tone="muted"
                weight={weight.strong}
                style={{ flex: 1, minWidth: 0 }}
              >
                {uiText("usageColName")}
              </Label>
              <Label
                variant="caption"
                tone="muted"
                weight={weight.strong}
                style={{ width: shareColWidth, flexShrink: 0 }}
              >
                {uiText("usageColShare")}
              </Label>
              <If when={desktop()}>
                <Label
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
                </Label>
                <Label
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
                </Label>
                <Label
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
                </Label>
              </If>
              <SortHeader
                label={`${uiText("usageColTotalTokens")}${sortArrow("total")}`}
                active={activeSort() === "total"}
                onPress={() => toggleSort("total")}
              />
              <SortHeader
                label={`${uiText("usageColRequests")}${sortArrow("requests")}`}
                active={activeSort() === "requests"}
                onPress={() => toggleSort("requests")}
              />
              <If when={showCost()}>
                <SortHeader
                  label={`${uiText("usageColCost")}${sortArrow("cost")}`}
                  active={activeSort() === "cost"}
                  onPress={() => toggleSort("cost")}
                />
              </If>
            </View>
            <Each of={rows()} key={(item) => item.key}>
              {(item, index) => {
                const sPct = () => sharePct(item());
                return (
                  <View
                    hoverStyle={{ backgroundColor: c().selectedSoft }}
                    style={{
                      ...row,
                      paddingHorizontal: space[12],
                      paddingVertical: space[8],
                      gap: space[12],
                      borderTopWidth: index() === 0 ? 0 : 1,
                      borderColor: c().border,
                    }}
                  >
                    <View
                      style={{
                        ...row,
                        gap: space[4],
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      <Label variant="small" weight={weight.strong} lines={1}>
                        {item().label}
                      </Label>
                      <If when={item().sub}>
                        <Label variant="caption" tone="muted" lines={1}>
                          {item().sub}
                        </Label>
                      </If>
                    </View>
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
                          height: meterHeight,
                          backgroundColor: c().selected,
                        }}
                      >
                        <View
                          style={{
                            height: "100%",
                            width: pctWidth(sPct()),
                            backgroundColor: c().ink,
                          }}
                        />
                      </View>
                      <Label
                        variant="caption"
                        tone="mutedInk"
                        mono
                        style={{ width: sharePctWidth, textAlign: "right" }}
                      >
                        {`${Math.round(sPct())}%`}
                      </Label>
                    </View>
                    <If when={desktop()}>
                      <Label
                        variant="small"
                        mono
                        lines={1}
                        style={{
                          width: numColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {formatReportedTokens(item().input, item())}
                      </Label>
                      <Label
                        variant="small"
                        mono
                        lines={1}
                        style={{
                          width: numColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {formatReportedTokens(item().output, item())}
                      </Label>
                      <Label
                        variant="small"
                        mono
                        lines={1}
                        style={{
                          width: numColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {formatReportedTokens(item().cacheRead, item())}
                      </Label>
                    </If>
                    <Label
                      variant="small"
                      weight={weight.strong}
                      mono
                      lines={1}
                      style={{
                        width: sortColWidth,
                        textAlign: "right",
                        flexShrink: 0,
                      }}
                    >
                      {formatReportedTokens(item().total, item())}
                    </Label>
                    <View
                      style={{
                        ...row,
                        width: sortColWidth,
                        justifyContent: "flex-end",
                        gap: space[4],
                        flexShrink: 0,
                      }}
                    >
                      <Label variant="small" mono lines={1}>
                        {formatInt(item().requests)}
                      </Label>
                      <If when={item().failed > 0}>
                        <Label variant="small" tone="red" mono lines={1}>
                          {`(${formatInt(item().failed)})`}
                        </Label>
                      </If>
                    </View>
                    <If when={showCost()}>
                      <Label
                        variant="small"
                        weight={weight.strong}
                        mono
                        lines={1}
                        style={{
                          width: sortColWidth,
                          textAlign: "right",
                          flexShrink: 0,
                        }}
                      >
                        {formatEstimatedCost(item().cost)}
                      </Label>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </If>
    </View>
  );
}

function SortHeader(props: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const c = colors();
  return (
    <View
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
      <ChromeText>
        <Label
          variant="caption"
          tone={props.active ? "ink" : "muted"}
          weight={weight.strong}
          lines={1}
        >
          {props.label}
        </Label>
      </ChromeText>
    </View>
  );
}
