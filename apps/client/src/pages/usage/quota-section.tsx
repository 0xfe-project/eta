import type {
  LlmAccounts,
  LlmQuota,
  UsageSubscription,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import { LLM_PROVIDER_ID } from "@eta/client-contracts";
import { cleanup, signal, View } from "nsh";
import { Button, colors, focusRing, Label, row } from "../../components";
import { StatusDot } from "../../components/status-dot";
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
  isSubscriptionCard,
  pctWidth,
  quotaProblemText,
  quotaTone,
  quotaWindowLabel,
  subscriptionMachines,
  subscriptionProblemHint,
  subscriptionStateText,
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
  /** The machines it was read on, when there is more than one machine to tell apart. */
  machines?: string | undefined;
  filterTarget: string;
  windows: QuotaRow[];
  /** Why it has no windows; the card is drawn as a problem. */
  problem?:
    | {
        /** What is wrong, in a few words. */
        state: string;
        /** What to do about it, or the reader's own words. */
        hint?: string | undefined;
        /** A gateway account: a button to reconnect it. */
        reconnect: boolean;
      }
    | undefined;
}

/** A subscription line under the cards: a CLI with nothing to read on some machines. */
interface QuotaNote {
  key: string;
  title: string;
  state: string;
  machines: string;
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
      filterTarget: sub.runtime,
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
  /** More than one machine said something: each card says where it was read. */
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
                              flexBasis: 0,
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
                            <If when={card().machines}>
                              <Label variant="caption" tone="muted" lines={1}>
                                {card().machines}
                              </Label>
                            </If>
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
                  of={Array.from(
                    { length: Math.max(0, cols() - rowItems().length) },
                    (_, index) => index,
                  )}
                  key={(index) => `filler:${index}`}
                >
                  {() => (
                    // The cards' padding and border too: flex shares the space after them.
                    <View
                      style={{
                        flex: 1,
                        flexBasis: 0,
                        minWidth: 0,
                        padding: space[12],
                        borderWidth: 1,
                        borderColor: "transparent",
                      }}
                    />
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={notes().length > 0}>
        <QuotaNotes notes={notes()} />
      </If>
    </View>
  );
}

/** The CLIs with nothing to read, one quiet line each, under the cards. */
function QuotaNotes(props: { notes: QuotaNote[] }) {
  return (
    <View style={{ gap: space[4] }}>
      <Label variant="caption" tone="muted">
        {uiText("usageSubNotesHeading")}
      </Label>
      <Each of={props.notes} key={(note) => note.key}>
        {(note) => (
          <View style={{ ...row, gap: space[8], minWidth: 0 }}>
            <Label
              variant="small"
              weight={weight.strong}
              lines={1}
              style={{ flexShrink: 0 }}
            >
              {note().title}
            </Label>
            <Label
              variant="small"
              tone="mutedInk"
              lines={1}
              style={{ flexShrink: 1, minWidth: 0 }}
            >
              {`${note().state} · ${note().machines}`}
            </Label>
          </View>
        )}
      </Each>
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

/**
 * A card with nothing to measure: the same frame as the others, the state in red under the title,
 * then what to do about it in a line or two.
 */
function ProblemCard(props: { card: QuotaCard; onReconnect: () => void }) {
  const c = colors();
  const problem = () => props.card.problem!;
  return (
    <View
      style={{
        flex: 1,
        flexBasis: 0,
        minWidth: 0,
        borderWidth: 1,
        borderColor: c().border,
        backgroundColor: c().canvas,
        padding: space[12],
        gap: space[8],
      }}
    >
      <QuotaCardHeader title={props.card.title} plan={props.card.plan} />
      <View style={{ ...row, gap: space[8], minWidth: 0 }}>
        <StatusDot color={c().red} />
        <Label
          variant="small"
          tone="red"
          lines={1}
          style={{ flex: 1, minWidth: 0 }}
        >
          {problem().state}
        </Label>
        <If when={problem().reconnect}>
          <Button
            label={uiText("usageReconnect")}
            size={control.sm}
            tone="ghost"
            onPress={props.onReconnect}
          />
        </If>
      </View>
      <If when={problem().hint}>
        <Label variant="small" tone="muted" lines={2}>
          {problem().hint}
        </Label>
      </If>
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
          <View style={{ flexShrink: 0, paddingLeft: space[4] }}>
            <Label variant="caption" tone="muted" lines={1}>
              {props.plan}
            </Label>
          </View>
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
