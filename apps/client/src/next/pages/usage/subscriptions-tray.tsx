import type {
  LlmAccounts,
  LlmQuota,
  UsageSubscription,
} from "@eta/client-contracts";
import type { QuotaCardModel } from "../../../shared/usage-model";
import { cleanup, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { border, opacity, radius, space, weight } from "../../../shared/tokens";
import { chunkRows, pctWidth, quotaTone } from "../../../shared/usage-format";
import { buildQuotaCards } from "../../../shared/usage-model";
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

export function SubscriptionsTray(props: {
  subscriptions: readonly UsageSubscription[] | undefined;
  knownProviders: readonly string[];
  onOpenModelServices: () => void;
}) {
  const host = useHost();
  const c = colors();
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(timer));

  const accounts = () => host.section<LlmAccounts>("llm", "accounts");
  const quotas = () => host.section<LlmQuota[]>("llm", "quota") ?? [];

  const model = () =>
    buildQuotaCards({
      subscriptions: props.subscriptions,
      quotas: quotas(),
      accounts: accounts(),
      knownProviders: props.knownProviders,
      nowMs: now(),
    });
  const cards = () => model().cards;
  const rows = () => chunkRows(cards(), subColumns);
  const reading = () => model().reading;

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
          {uiText("usageQuotasHeading")}
        </NextText>
        <NextText variant="caption" tone="faint" mono>
          {uiText("usageLiveWindows")}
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
                  hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    ...nextElevation(c()).cardStyle,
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
            ...nextElevation(c()).surfaceStyle,
            borderRadius: radius.lg,
            padding: space[8],
            gap: space[8],
          }}
        >
          <Each of={rows()}>
            {(rowItems) => (
              <View style={{ ...row, alignItems: "stretch", gap: space[8] }}>
                <Each of={rowItems()} key={(item) => item.key}>
                  {(card) => <SubQuotaCard card={card()} />}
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
    </View>
  );
}

function SubQuotaCard(props: { card: QuotaCardModel }) {
  const c = colors();
  const maxUsed = () =>
    props.card.windows.reduce((acc, w) => Math.max(acc, w.used), 0);
  const badgeTone = () => quotaTone(maxUsed());
  const badgeText = () => props.card.plan ?? `${Math.round(maxUsed())}%`;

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
                    minWidth: 0,
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="muted"
                    mono
                    tabular
                    lines={1}
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    {`${w().label} · ${Math.round(w().used)}%`}
                  </NextText>
                  <If when={w().reset}>
                    <NextText
                      variant="caption"
                      tone="faint"
                      mono
                      tabular
                      style={{ flexShrink: 0 }}
                    >
                      {w().reset}
                    </NextText>
                  </If>
                </View>
              </View>
            );
          }}
        </Each>
      </View>
    </TonalCard>
  );
}
