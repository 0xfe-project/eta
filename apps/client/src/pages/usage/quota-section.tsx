import type {
  LlmAccounts,
  LlmQuota,
  UsageSubscription,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import { LLM_PROVIDER_ID } from "@eta/client-contracts";
import { cleanup, signal, View } from "nsh";
import { Button, colors, focusRing, Label, row } from "../../components";
import { touchScreen } from "../../components/menu";
import {
  border,
  control,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { hint, Tooltip } from "../../ui";
import {
  chunkRows,
  elapsedTickPercent,
  formatResetCountdown,
  isReadableQuota,
  isReadableSubscription,
  pctWidth,
  quotaTone,
  quotaWindowLabel,
  subscriptionMachines,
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

/**
 * One card, whichever source it came from: a gateway account or a CLI's own sign-in. Only quotas
 * that were read are cards; one that could not be read (signed out, expired, offline, failed) is
 * not shown here at all: its sign-in is fixed in Settings, where it is listed.
 */
interface QuotaCard {
  key: string;
  title: string;
  plan?: string | undefined;
  /** The machines it was read on, when there is more than one machine to tell apart. */
  machines?: string | undefined;
  filterTarget: string;
  windows: QuotaRow[];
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
    };
  };

  const subscriptionCard = (
    sub: UsageSubscription,
    manyMachines: boolean,
  ): QuotaCard => {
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
    };
  };

  const subs = () => (props.subscriptions ?? []).filter(isReadableSubscription);
  /** More than one machine said something: each card says where it was read. */
  const manyMachines = () =>
    new Set(subs().flatMap((sub) => sub.machines.map((m) => m.id))).size > 1;
  const cards = (): QuotaCard[] => [
    ...subs().map((sub) => subscriptionCard(sub, manyMachines())),
    ...quotas().filter(isReadableQuota).map(gatewayCard),
  ];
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
                      props.providerFilter === card().filterTarget;
                    return (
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
        <WindowName label={props.row.label} />
        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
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

/** How long a long-press shows a window's whole name on a touch screen. */
const heldNameMs = 2500;

/**
 * A window's name gives way to its numbers: it takes what is left of the row and ends in an
 * ellipsis, whole on hover, or for a moment after a long-press on a touch screen.
 */
function WindowName(props: { label: string }) {
  const c = colors();
  const held = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  const hold = () => {
    held.set(true);
    clearTimeout(timer);
    timer = setTimeout(() => held.set(false), heldNameMs);
  };
  return (
    <View
      tooltip={
        touchScreen ? (
          <Tooltip
            open={held()}
            onOpenChange={(open) => held.set(open)}
            style={{
              paddingHorizontal: space[8],
              paddingVertical: space[4],
              borderWidth: 0,
              backgroundColor: c().ink,
            }}
          >
            <Label variant="small" tone="canvas">
              {props.label}
            </Label>
          </Tooltip>
        ) : (
          hint(props.label, c)
        )
      }
      onLongPress={touchScreen ? hold : undefined}
      accessibilityLabel={props.label}
      style={{ flex: 1, minWidth: 0 }}
    >
      <Label variant="small" tone="mutedInk" lines={1}>
        {props.label}
      </Label>
    </View>
  );
}
