import type {
  LlmAccounts,
  LlmQuota,
  UsageSubscription,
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
  subscriptionProblemText,
  subscriptionTickPercent,
  subscriptionWindowLabel,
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

/** One card, whichever source it came from: a gateway account or a CLI's own sign-in. */
interface QuotaCard {
  key: string;
  title: string;
  plan?: string | undefined;
  filterTarget: string;
  windows: QuotaRow[];
  /** Why it has no windows; the card is drawn as a problem. */
  problem?:
    | {
        text: string;
        /** Red with a reconnect button (a gateway account), else a quiet note. */
        tone: "red" | "red-reconnect" | "muted";
      }
    | undefined;
}

interface QuotaRow {
  key: string;
  label: string;
  used: number;
  reset: string;
  tick: number | null;
}

export function QuotaSection(props: {
  layout: Layout;
  providerFilter: string;
  knownProviders: readonly string[];
  /** The CLIs' subscriptions on every machine; undefined while the first read is under way. */
  subscriptions: readonly UsageSubscription[] | undefined;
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

  const gatewayCard = (quota: LlmQuota): QuotaCard => {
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
    const connectorId = connection?.connector;
    const filterTarget =
      connectorId && props.knownProviders.includes(connectorId)
        ? connectorId
        : props.knownProviders.includes(LLM_PROVIDER_ID)
          ? LLM_PROVIDER_ID
          : (connectorId ?? quota.connectionId);
    return {
      key: `gateway:${quota.connectionId}`,
      title,
      plan: quota.plan ?? connection?.plan,
      filterTarget,
      windows: quota.windows.map((window, index) => ({
        key: `${window.kind}:${index}`,
        label: quotaWindowLabel(window.kind),
        used: window.used,
        reset: formatResetCountdown(window.resetsAt, now()),
        tick: elapsedTickPercent(window, quota.observedAt),
      })),
      problem:
        quota.error === undefined
          ? undefined
          : { text: quotaProblemText(quota.error), tone: "red-reconnect" },
    };
  };

  const subscriptionCard = (
    sub: UsageSubscription,
    manyMachines: boolean,
  ): QuotaCard => {
    const problem = subscriptionProblemText(sub);
    return {
      key: sub.id,
      title: manyMachines ? `${sub.label} · ${sub.machineName}` : sub.label,
      plan: planLabel(sub.plan),
      filterTarget: sub.runtime,
      windows: sub.windows.map((window) => ({
        key: window.id,
        label: subscriptionWindowLabel(window),
        used: window.used,
        reset: formatResetCountdown(window.resetsAt, now()),
        tick: subscriptionTickPercent(window, now()),
      })),
      problem:
        problem === undefined
          ? undefined
          : {
              text: problem,
              tone:
                sub.state === "expired" || sub.state === "error"
                  ? "red"
                  : "muted",
            },
    };
  };

  const cards = (): QuotaCard[] => {
    const subs = props.subscriptions ?? [];
    const manyMachines = new Set(subs.map((sub) => sub.machineId)).size > 1;
    return [
      ...subs.map((sub) => subscriptionCard(sub, manyMachines)),
      ...quotas().map(gatewayCard),
    ];
  };
  const rows = () => chunkRows(cards(), cols());
  const reading = () => props.subscriptions === undefined;

  return (
    <View style={{ gap: space[12] }}>
      <Label variant="small" weight={weight.strong}>
        {uiText("usageQuotasHeading")}
      </Label>
      <If
        when={cards().length > 0}
        else={
          <View
            style={{
              borderWidth: 1,
              borderColor: c().border,
              backgroundColor: c().surface,
              padding: space[12],
              gap: space[8],
            }}
          >
            <If
              when={!reading()}
              else={
                <Label variant="small" tone="muted">
                  {uiText("usageQuotaReading")}
                </Label>
              }
            >
              <Label variant="small" weight={weight.strong}>
                {uiText("usageQuotaEmptyTitle")}
              </Label>
              <Label variant="small" tone="mutedInk">
                {uiText("usageQuotaEmptyBody")}
              </Label>
              <View style={row}>
                <Button
                  label={uiText("usageQuotaEmptyAction")}
                  size={control.sm}
                  onPress={props.onOpenModelServices}
                />
              </View>
            </If>
          </View>
        }
      >
        <View style={{ gap: space[12] }}>
          <Each of={rows()}>
            {(rowItems) => (
              <View style={{ ...row, alignItems: "stretch", gap: space[12] }}>
                <Each of={rowItems()} key={(item) => item.key}>
                  {(card) => {
                    const isActive = () =>
                      card().problem === undefined &&
                      props.providerFilter === card().filterTarget;
                    return (
                      <If
                        when={card().problem !== undefined}
                        else={
                          <View
                            role="button"
                            focusable
                            accessibilityLabel={[card().title, card().plan]
                              .filter(Boolean)
                              .join(" · ")}
                            accessibilityState={{ selected: isActive() }}
                            hoverStyle={{
                              borderColor: c().strong,
                              backgroundColor: c().surface,
                            }}
                            focusVisibleStyle={focusRing(c(), "inset")}
                            onPress={() =>
                              props.onToggleProvider(card().filterTarget)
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
                              title={card().title}
                              plan={card().plan}
                            />
                            <View style={{ gap: space[8] }}>
                              <Each of={card().windows} key={(w) => w.key}>
                                {(window) => <QuotaWindowRow row={window()} />}
                              </Each>
                            </View>
                          </View>
                        }
                      >
                        <ProblemCard
                          card={card()}
                          onReconnect={props.onOpenModelServices}
                        />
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
      </If>
    </View>
  );
}

/** A runtime's plan code as a name: `max` → `Max`; a name it already gave stays as it is. */
function planLabel(plan: string | undefined): string | undefined {
  if (plan === undefined || plan === "") return undefined;
  return plan === plan.toLowerCase()
    ? plan.charAt(0).toUpperCase() + plan.slice(1)
    : plan;
}

function ProblemCard(props: { card: QuotaCard; onReconnect: () => void }) {
  const c = colors();
  const tone = () => props.card.problem!.tone;
  const red = () => tone() !== "muted";
  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        borderWidth: 1,
        borderColor: red() ? c().red : c().border,
        backgroundColor: c().canvas,
        padding: space[12],
        gap: space[8],
      }}
    >
      <QuotaCardHeader title={props.card.title} plan={props.card.plan} />
      <View
        style={{
          ...row,
          flex: 1,
          justifyContent: "space-between",
          gap: space[8],
          padding: space[8],
          backgroundColor: red() ? c().redFill : c().surface,
        }}
      >
        <Label
          variant="small"
          tone={red() ? "red" : "mutedInk"}
          lines={3}
          style={{ flex: 1, minWidth: 0 }}
        >
          {props.card.problem!.text}
        </Label>
        <If when={tone() === "red-reconnect"}>
          <Button
            label={uiText("usageReconnect")}
            size={control.sm}
            tone="danger"
            onPress={props.onReconnect}
          />
        </If>
      </View>
    </View>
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
      <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
        <Label
          variant="small"
          weight={weight.strong}
          lines={1}
          style={{ flexShrink: 1 }}
        >
          {props.title}
        </Label>
        <If when={props.plan}>
          <Label
            variant="caption"
            tone="muted"
            lines={1}
            style={{ flexShrink: 0, marginLeft: space[4] }}
          >
            {props.plan}
          </Label>
        </If>
      </View>
    </View>
  );
}

function QuotaWindowRow(props: { row: QuotaRow }) {
  const c = colors();
  const tone = () => quotaTone(props.row.used);
  return (
    <View style={{ gap: space[4] }}>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <Label variant="small" tone="mutedInk" lines={1}>
          {props.row.label}
        </Label>
        <View style={{ ...row, gap: space[8] }}>
          <If when={props.row.reset}>
            <Label variant="caption" tone="muted" mono>
              {props.row.reset}
            </Label>
          </If>
          <Label
            variant="small"
            weight={weight.strong}
            mono
            tone={textColorKey[tone()]}
          >
            {`${Math.round(props.row.used)}%`}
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
            width: pctWidth(props.row.used),
            backgroundColor: c()[barColorKey[tone()]],
          }}
        />
        <If when={props.row.tick !== null}>
          <View
            style={{
              position: "absolute",
              top: -space[2],
              bottom: -space[2],
              left: pctWidth(props.row.tick!),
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
