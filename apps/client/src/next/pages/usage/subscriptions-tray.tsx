import type {
  LlmAccounts,
  LlmQuota,
  UsageSubscription,
} from "@eta/client-contracts";
import { cleanup, signal, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { colors, focusRing, row } from "../../../shared/theme";
import { border, opacity, radius, space, weight } from "../../../shared/tokens";
import {
  chunkRows,
  elapsedTickPercent,
  formatResetCountdown,
  isSubscriptionCard,
  pctWidth,
  planLabel,
  quotaProblemText,
  quotaTone,
  quotaWindowLabel,
  subscriptionMachines,
  subscriptionProblemHint,
  subscriptionStateText,
  subscriptionTickPercent,
  subscriptionWindowLabel,
} from "../../../shared/usage-format";
import { NextText, TonalCard } from "../../ui";

const subTrackHeight = 4;
const subColumns = 3;

const barColorKey = {
  ok: "green",
  default: "blue",
  warning: "warning",
  red: "red",
} as const;

const pillToneMap = {
  ok: { bg: "greenFill", fg: "green" },
  default: { bg: "blueFill", fg: "blue" },
  warning: { bg: "warningFill", fg: "warning" },
  red: { bg: "redFill", fg: "red" },
} as const;

interface QuotaRow {
  key: string;
  label: string;
  used: number;
  reset: string;
  tick: number | null;
}

interface QuotaCard {
  key: string;
  title: string;
  plan?: string | undefined;
  machines?: string | undefined;
  windows: QuotaRow[];
  problem?:
    | {
        state: string;
        hint?: string | undefined;
        reconnect: boolean;
      }
    | undefined;
}

interface QuotaNote {
  key: string;
  title: string;
  state: string;
  machines: string;
}

export function SubscriptionsTray(props: {
  subscriptions: readonly UsageSubscription[] | undefined;
  onOpenModelServices: () => void;
}) {
  const host = useHost();
  const c = colors();
  const isZh = () => formatLocale().startsWith("zh");
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(timer));

  const accounts = () => host.section<LlmAccounts>("llm", "accounts");
  const quotas = () => host.section<LlmQuota[]>("llm", "quota") ?? [];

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
    const title =
      connection && peers.length > 1
        ? `${baseName} · ${connection.label}`
        : baseName;
    return {
      key: `gateway:${quota.connectionId}`,
      title,
      plan: quota.plan ?? connection?.plan,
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
          : { state: quotaProblemText(quota.error), reconnect: true },
    };
  };

  const subscriptionCard = (
    sub: UsageSubscription,
    manyMachines: boolean,
  ): QuotaCard => {
    const state = subscriptionStateText(sub);
    return {
      key: sub.id,
      title: sub.label,
      plan: planLabel(sub.plan),
      machines: manyMachines ? subscriptionMachines(sub) : undefined,
      windows: sub.windows.map((window) => ({
        key: window.id,
        label: subscriptionWindowLabel(window),
        used: window.used,
        reset: formatResetCountdown(window.resetsAt, now()),
        tick: subscriptionTickPercent(window, now()),
      })),
      problem:
        state === undefined
          ? undefined
          : {
              state: manyMachines
                ? `${state} · ${subscriptionMachines(sub)}`
                : state,
              hint: subscriptionProblemHint(sub),
              reconnect: false,
            },
    };
  };

  const subs = () => props.subscriptions ?? [];
  const manyMachines = () =>
    new Set(subs().flatMap((sub) => sub.machines.map((m) => m.id))).size > 1;
  const cards = (): QuotaCard[] => [
    ...subs()
      .filter(isSubscriptionCard)
      .map((sub) => subscriptionCard(sub, manyMachines())),
    ...quotas().map(gatewayCard),
  ];
  const notes = (): QuotaNote[] =>
    subs()
      .filter((sub) => !isSubscriptionCard(sub))
      .map((sub) => ({
        key: sub.id,
        title: sub.label,
        state: subscriptionStateText(sub) ?? "",
        machines: subscriptionMachines(sub),
      }));
  const rows = () => chunkRows(cards(), subColumns);
  const reading = () => props.subscriptions === undefined;

  return (
    <View testID="next-usage-subscriptions" style={{ gap: space[8] }}>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          paddingHorizontal: space[2],
        }}
      >
        <NextText variant="small" tone="mutedInk" weight={weight.strong}>
          {isZh() ? "订阅额度" : uiText("usageQuotasHeading")}
        </NextText>
        <NextText variant="caption" tone="faint" mono>
          {isZh() ? "实时窗口" : "Live windows"}
        </NextText>
      </View>

      <If
        when={cards().length > 0}
        else={
          <TonalCard
            variant="surface"
            style={{ padding: space[12], gap: space[8] }}
          >
            <If
              when={!reading()}
              else={
                <NextText variant="small" tone="muted">
                  {uiText("usageQuotaReading")}
                </NextText>
              }
            >
              <NextText variant="small" weight={weight.strong}>
                {uiText("usageQuotaEmptyTitle")}
              </NextText>
              <NextText variant="small" tone="mutedInk">
                {uiText("usageQuotaEmptyBody")}
              </NextText>
              <View style={row}>
                <View
                  role="button"
                  focusable
                  accessibilityLabel={uiText("usageQuotaEmptyAction")}
                  onPress={props.onOpenModelServices}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().canvas,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="small" weight={weight.medium}>
                    {uiText("usageQuotaEmptyAction")}
                  </NextText>
                </View>
              </View>
            </If>
          </TonalCard>
        }
      >
        <View
          style={{
            backgroundColor: c().surface,
            borderRadius: radius.lg,
            padding: space[8],
            gap: space[8],
          }}
        >
          <Each of={rows()}>
            {(rowItems) => (
              <View style={{ ...row, alignItems: "stretch", gap: space[8] }}>
                <Each of={rowItems()} key={(item) => item.key}>
                  {(card) => (
                    <SubQuotaCard
                      card={card()}
                      onReconnect={props.onOpenModelServices}
                    />
                  )}
                </Each>
                <Each
                  of={Array.from(
                    { length: Math.max(0, subColumns - rowItems().length) },
                    (_, index) => index,
                  )}
                  key={(index) => `filler:${index}`}
                >
                  {() => (
                    <View style={{ flex: 1, flexBasis: 0, minWidth: 0 }} />
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={notes().length > 0}>
        <View style={{ gap: space[4], paddingHorizontal: space[2] }}>
          <Each of={notes()} key={(note) => note.key}>
            {(note) => (
              <View style={{ ...row, gap: space[8], minWidth: 0 }}>
                <NextText
                  variant="caption"
                  weight={weight.strong}
                  tone="mutedInk"
                  lines={1}
                  style={{ flexShrink: 0 }}
                >
                  {note().title}
                </NextText>
                <NextText
                  variant="caption"
                  tone="muted"
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {`${note().state} · ${note().machines}`}
                </NextText>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

function SubQuotaCard(props: { card: QuotaCard; onReconnect: () => void }) {
  const c = colors();
  const maxUsed = () =>
    props.card.windows.reduce((acc, w) => Math.max(acc, w.used), 0);
  const badgeTone = () => (props.card.problem ? "red" : quotaTone(maxUsed()));
  const badgeText = () =>
    props.card.problem
      ? props.card.problem.state
      : (props.card.plan ?? `${Math.round(maxUsed())}%`);

  return (
    <TonalCard
      variant="elevated"
      style={{
        flex: 1,
        flexBasis: 0,
        minWidth: 0,
        padding: space[12],
        gap: space[8],
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          minWidth: 0,
        }}
      >
        <NextText
          variant="small"
          weight={weight.strong}
          lines={1}
          style={{ flex: 1, minWidth: 0 }}
        >
          {props.card.title}
        </NextText>
        <View
          style={{
            paddingHorizontal: space[4],
            paddingVertical: space[1],
            borderRadius: radius.sm,
            backgroundColor: c()[pillToneMap[badgeTone()].bg],
            flexShrink: 0,
          }}
        >
          <NextText
            variant="caption"
            tone={pillToneMap[badgeTone()].fg}
            weight={weight.strong}
            mono
            tabular
          >
            {badgeText()}
          </NextText>
        </View>
      </View>

      <If when={props.card.machines}>
        {(machines) => (
          <NextText variant="caption" tone="faint" lines={1}>
            {machines()}
          </NextText>
        )}
      </If>

      <If
        when={props.card.problem !== undefined}
        else={
          <View style={{ gap: space[8] }}>
            <Each of={props.card.windows} key={(w) => w.key}>
              {(w) => {
                const tone = () => quotaTone(w().used);
                return (
                  <View style={{ gap: space[4] }}>
                    <View
                      style={{
                        position: "relative",
                        height: subTrackHeight,
                        width: "100%",
                        borderRadius: radius.sm,
                        backgroundColor: c().selected,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          height: "100%",
                          width: pctWidth(w().used),
                          borderRadius: radius.sm,
                          backgroundColor: c()[barColorKey[tone()]],
                        }}
                      />
                      <If when={w().tick !== null}>
                        <View
                          style={{
                            position: "absolute",
                            top: 0,
                            bottom: 0,
                            left: pctWidth(w().tick!),
                            width: border.thick,
                            backgroundColor: c().ink,
                            opacity: opacity.muted,
                          }}
                        />
                      </If>
                    </View>
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[8],
                      }}
                    >
                      <NextText variant="caption" tone="muted" mono tabular>
                        {`${w().label} · ${Math.round(w().used)}%`}
                      </NextText>
                      <If when={w().reset}>
                        <NextText variant="caption" tone="faint" mono>
                          {w().reset}
                        </NextText>
                      </If>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        }
      >
        <View style={{ gap: space[4] }}>
          <If when={props.card.problem?.hint}>
            {(hint) => (
              <NextText variant="caption" tone="muted" lines={2}>
                {hint()}
              </NextText>
            )}
          </If>
          <If when={props.card.problem?.reconnect}>
            <View style={row}>
              <View
                role="button"
                focusable
                accessibilityLabel={uiText("usageReconnect")}
                onPress={props.onReconnect}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  paddingVertical: space[2],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: c().surface,
                  cursor: "pointer",
                }}
              >
                <NextText variant="caption" weight={weight.medium}>
                  {uiText("usageReconnect")}
                </NextText>
              </View>
            </View>
          </If>
        </View>
      </If>
    </TonalCard>
  );
}
