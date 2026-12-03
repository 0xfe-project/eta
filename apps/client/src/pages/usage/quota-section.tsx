import type {
  LlmAccounts,
  LlmQuota,
  LlmQuotaWindow,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import { LLM_PROVIDER_ID } from "@eta/client-contracts";
import { cleanup, signal, View } from "nsh";
import { Button, colors, focusRing, Label, row } from "../../components";
import {
  border,
  control,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import {
  chunkRows,
  elapsedTickPercent,
  formatResetCountdown,
  pctWidth,
  quotaProblemText,
  quotaTone,
  quotaWindowLabel,
} from "./format";

const meterHeight = 4;

const barColorKey = {
  ok: "green",
  default: "blue",
  warning: "warning",
  red: "red",
} as const;

const textColorKey = {
  ok: "green",
  default: "blue",
  warning: "warningInk",
  red: "red",
} as const;

export function QuotaSection(props: {
  layout: Layout;
  providerFilter: string;
  knownProviders: readonly string[];
  onToggleProvider: (providerId: string) => void;
  onOpenModelServices: () => void;
}) {
  const host = useHost();
  const c = colors();
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(timer));

  const accounts = () => host.section<LlmAccounts>("llm", "accounts");
  const quotas = () => host.section<LlmQuota[]>("llm", "quota") ?? [];
  const cols = () =>
    props.layout === "desktop" ? 4 : props.layout === "tablet" ? 2 : 1;
  const rows = () => chunkRows(quotas(), cols());

  const cardInfo = (quota: LlmQuota) => {
    const allConnections = accounts()?.connections ?? [];
    const allConnectors = accounts()?.connectors ?? [];
    const connection = allConnections.find(
      (item) => item.id === quota.connectionId,
    );
    const connector = connection
      ? allConnectors.find((item) => item.id === connection.connector)
      : undefined;
    const baseName =
      connector?.name ?? connection?.connector ?? quota.connectionId;
    const peers = connection
      ? allConnections.filter((item) => item.connector === connection.connector)
      : [];
    const ambiguous =
      connection &&
      peers.some(
        (item) => item.id !== connection.id && item.label === connection.label,
      );
    const title =
      connection && peers.length > 1
        ? `${baseName} · ${connection.label}${ambiguous ? ` (${connection.id})` : ""}`
        : baseName;
    const plan = quota.plan ?? connection?.plan;
    const connectorId = connection?.connector;
    const filterTarget =
      connectorId && props.knownProviders.includes(connectorId)
        ? connectorId
        : props.knownProviders.includes(LLM_PROVIDER_ID)
          ? LLM_PROVIDER_ID
          : (connectorId ?? quota.connectionId);
    return { title, plan, filterTarget };
  };

  return (
    <If when={quotas().length > 0}>
      <View style={{ gap: space[12] }}>
        <Label variant="small" weight={weight.strong}>
          {uiText("usageQuotasHeading")}
        </Label>
        <View style={{ gap: space[12] }}>
          <Each of={rows()}>
            {(rowItems) => (
              <View style={{ ...row, alignItems: "stretch", gap: space[12] }}>
                <Each of={rowItems()} key={(item) => item.connectionId}>
                  {(quota) => {
                    const info = () => cardInfo(quota());
                    const isError = () => quota().error !== undefined;
                    const isActive = () =>
                      !isError() &&
                      props.providerFilter === info().filterTarget;
                    return (
                      <If
                        when={isError()}
                        else={
                          <View
                            role="button"
                            focusable
                            accessibilityLabel={[info().title, info().plan]
                              .filter(Boolean)
                              .join(" · ")}
                            accessibilityState={{ selected: isActive() }}
                            hoverStyle={{
                              borderColor: c().strong,
                              backgroundColor: c().surface,
                            }}
                            focusVisibleStyle={focusRing(c(), "inset")}
                            onPress={() =>
                              props.onToggleProvider(info().filterTarget)
                            }
                            style={{
                              flex: 1,
                              minWidth: 0,
                              borderWidth: 1,
                              borderColor: isActive() ? c().ink : c().border,
                              backgroundColor: isActive()
                                ? c().surface
                                : c().canvas,
                              padding: space[12],
                              gap: space[8],
                              cursor: "pointer",
                            }}
                          >
                            <QuotaCardHeader
                              title={info().title}
                              plan={info().plan}
                            />
                            <View style={{ gap: space[8] }}>
                              <Each of={quota().windows}>
                                {(window) => (
                                  <QuotaWindowRow
                                    window={window()}
                                    observedAt={quota().observedAt}
                                    nowMs={now()}
                                  />
                                )}
                              </Each>
                            </View>
                          </View>
                        }
                      >
                        <View
                          style={{
                            flex: 1,
                            minWidth: 0,
                            borderWidth: 1,
                            borderColor: c().red,
                            backgroundColor: c().canvas,
                            padding: space[12],
                            gap: space[8],
                          }}
                        >
                          <QuotaCardHeader
                            title={info().title}
                            plan={info().plan}
                          />
                          <View
                            style={{
                              ...row,
                              flex: 1,
                              justifyContent: "space-between",
                              gap: space[8],
                              padding: space[8],
                              backgroundColor: c().redFill,
                            }}
                          >
                            <Label
                              variant="small"
                              tone="red"
                              lines={2}
                              style={{ flex: 1, minWidth: 0 }}
                            >
                              {quotaProblemText(quota().error!)}
                            </Label>
                            <Button
                              label={uiText("usageReconnect")}
                              size={control.sm}
                              tone="danger"
                              onPress={props.onOpenModelServices}
                            />
                          </View>
                        </View>
                      </If>
                    );
                  }}
                </Each>
                <Each
                  of={Array.from({
                    length: Math.max(0, cols() - rowItems().length),
                  })}
                >
                  {() => <View style={{ flex: 1, minWidth: 0 }} />}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </View>
    </If>
  );
}

function QuotaCardHeader(props: { title: string; plan?: string | undefined }) {
  return (
    <View
      style={{
        ...row,
        justifyContent: "space-between",
        gap: space[8],
        minWidth: 0,
      }}
    >
      <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
        <Label variant="small" weight={weight.strong} lines={1}>
          {props.title}
        </Label>
        <If when={props.plan}>
          <Label variant="caption" tone="muted" lines={1}>
            {props.plan}
          </Label>
        </If>
      </View>
    </View>
  );
}

function QuotaWindowRow(props: {
  window: LlmQuotaWindow;
  observedAt?: string | undefined;
  nowMs: number;
}) {
  const c = colors();
  const tone = () => quotaTone(props.window.used);
  const reset = () => formatResetCountdown(props.window.resetsAt, props.nowMs);
  const tick = () => elapsedTickPercent(props.window, props.observedAt);
  return (
    <View style={{ gap: space[4] }}>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <Label variant="small" tone="mutedInk">
          {quotaWindowLabel(props.window.kind)}
        </Label>
        <View style={{ ...row, gap: space[4] }}>
          <If when={reset()}>
            <Label variant="caption" tone="muted" mono>
              {reset()}
            </Label>
          </If>
          <Label
            variant="small"
            weight={weight.strong}
            mono
            tone={textColorKey[tone()]}
          >
            {`${Math.round(props.window.used)}%`}
          </Label>
        </View>
      </View>
      <View
        style={{
          position: "relative",
          height: meterHeight,
          width: "100%",
          backgroundColor: c().selected,
        }}
      >
        <View
          style={{
            height: "100%",
            width: pctWidth(props.window.used),
            backgroundColor: c()[barColorKey[tone()]],
          }}
        />
        <If when={tick() !== null}>
          <View
            style={{
              position: "absolute",
              top: -space[2],
              bottom: -space[2],
              left: pctWidth(tick()!),
              width: border.thick,
              backgroundColor: c().ink,
              opacity: opacity.muted,
            }}
          />
        </If>
      </View>
    </View>
  );
}
