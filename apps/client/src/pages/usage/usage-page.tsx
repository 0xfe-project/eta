import type { Layout } from "../../components";
import { USAGE_WINDOWS } from "@eta/client-contracts";
import { View } from "nsh";
import {
  Button,
  colors,
  focusRing,
  grow,
  Header,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { control, icon, space, weight } from "../../components/tokens";
import { uiText, useText } from "../../i18n";
import { registerBackLayer } from "../../shared/back-layer";
import { useUsageController } from "../../shared/usage-controller";
import { LayoutSelect, Segmented } from "../../ui";
import { KpiStrip } from "./kpi-strip";
import { LeaderboardCard } from "./leaderboard-card";
import { QuotaSection } from "./quota-section";
import { TrendCard } from "./trend-card";

const maxContentWidth = 1120;
const providerSelectWidth = 152;

export function UsagePage(props: {
  layout: Layout;
  onOpenModelServices: () => void;
  onBack?: () => void;
}) {
  const c = colors();
  const text = useText();
  const phone = () => props.layout === "phone";
  registerBackLayer({
    enabled: () => Boolean(props.onBack),
    onBack: () => props.onBack?.(),
  });

  const {
    activeWindow,
    providerFilter,
    activeReport,
    estimatedCosts,
    subscriptions,
    refreshing,
    providerName,
    knownProviders,
    refresh,
  } = useUsageController({ defaultWindow: "30d" });

  const providerItems = () => [
    { value: "all", title: uiText("usageAllProviders") },
    ...knownProviders().map((id) => ({
      value: id,
      title: providerName(id),
    })),
  ];

  const selectedProviderTitle = () =>
    providerFilter() === "all"
      ? uiText("usageAllProviders")
      : providerName(providerFilter());

  const windowOptions = () =>
    USAGE_WINDOWS.map((win) => ({ value: win, label: win }));

  return (
    <View style={grow}>
      <Header
        title={text("usage")}
        layout={props.layout}
        background="canvas"
        onBack={props.onBack}
      >
        <Button
          label={uiText("usageRefreshQuota")}
          tooltip={uiText("usageRefreshQuota")}
          icon="refresh"
          spinIcon
          busy={refreshing()}
          iconOnly
          iconSize={icon.md}
          tone="ghost"
          size={phone() ? control.touch : control.md}
          onPress={() => void refresh()}
        />
      </Header>

      <SmoothScroll style={grow} scrollbar={false}>
        <View
          style={{
            width: "100%",
            maxWidth: maxContentWidth,
            alignSelf: "center",
            paddingHorizontal: phone() ? space[16] : space[24],
            paddingTop: space[20],
            paddingBottom: space[32],
            gap: space[20],
          }}
        >
          <QuotaSection
            layout={props.layout}
            providerFilter={providerFilter()}
            knownProviders={knownProviders()}
            subscriptions={subscriptions()}
            onToggleProvider={(id) =>
              providerFilter.set(providerFilter() === id ? "all" : id)
            }
            onOpenModelServices={props.onOpenModelServices}
          />

          <View
            style={{
              gap: space[16],
              paddingTop: space[20],
              borderTopWidth: 1,
              borderColor: c().border,
            }}
          >
            <View
              style={{
                ...row,
                flexWrap: "wrap",
                justifyContent: "space-between",
                gap: space[12],
              }}
            >
              <Label variant="body" weight={weight.strong}>
                {uiText("usageModelUsageHeading")}
              </Label>
              <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                <Segmented
                  options={windowOptions()}
                  value={activeWindow()}
                  height={control.md}
                  boldActive
                  onChange={activeWindow.set}
                />
                <LayoutSelect
                  accessibilityLabel={uiText("usageFilterProvider")}
                  value={providerFilter()}
                  items={providerItems()}
                  align="end"
                  onChange={({ value }) => providerFilter.set(value ?? "all")}
                  trigger={
                    <View
                      role="button"
                      focusable
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[8],
                        height: control.md,
                        minWidth: providerSelectWidth,
                        paddingHorizontal: space[12],
                        borderWidth: 1,
                        borderColor: c().border,
                        backgroundColor: c().canvas,
                        cursor: "pointer",
                      }}
                    >
                      <Label variant="small" lines={1}>
                        {selectedProviderTitle()}
                      </Label>
                      <Icon name="down" size={icon.sm} tone="muted" />
                    </View>
                  }
                />
              </View>
            </View>

            <KpiStrip
              layout={props.layout}
              window={activeWindow()}
              totals={activeReport().totals}
              priorTotals={activeReport().priorTotals}
              estimatedCosts={estimatedCosts()}
            />

            <TrendCard
              layout={props.layout}
              window={activeWindow()}
              totals={activeReport().totals}
              days={activeReport().days}
              asOf={activeReport().asOf}
              estimatedCosts={estimatedCosts()}
              providerFilter={providerFilter()}
              providersOrder={knownProviders()}
              providerName={providerName}
            />

            <LeaderboardCard
              layout={props.layout}
              providerFilter={providerFilter()}
              report={activeReport()}
              estimatedCosts={estimatedCosts()}
              providerName={providerName}
            />
          </View>
        </View>
      </SmoothScroll>
    </View>
  );
}
