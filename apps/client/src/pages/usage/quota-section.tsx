import type {
  LlmAccounts,
  LlmQuota,
  UsageSubscription,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import type { QuotaRowModel } from "../../shared/usage-model";
import { cleanup, signal, View } from "nsh";
import {
  Button,
  ChromeText,
  colors,
  focusRing,
  Label,
  row,
} from "../../components";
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
import { buildQuotaCards } from "../../shared/usage-model";
import { hint, Tooltip } from "../../ui";
import { chunkRows, pctWidth, quotaTone } from "./format";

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
  /** The CLIs' subscriptions on every machine; undefined while the first read is under way. */
  subscriptions: readonly UsageSubscription[] | undefined;
  /** The read of the subscriptions failed, so none in the list says nothing about them. */
  failed: boolean;
  onRetry: () => void;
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

  const model = () =>
    buildQuotaCards({
      subscriptions: props.subscriptions,
      quotas: quotas(),
      accounts: accounts(),
      knownProviders: props.knownProviders,
      nowMs: now(),
    });
  const cards = () => model().cards;
  const rows = () => chunkRows(cards(), cols());
  const reading = () => model().reading;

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
              <If
                when={!props.failed}
                else={
                  <>
                    <Label variant="small" weight={weight.strong}>
                      {uiText("usageQuotaLoadError")}
                    </Label>
                    <View style={row}>
                      <Button
                        label={uiText("usageRetry")}
                        size={control.sm}
                        onPress={props.onRetry}
                      />
                    </View>
                  </>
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
                        <ChromeText>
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
                        </ChromeText>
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

function QuotaWindowRow(props: { row: QuotaRowModel }) {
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
      style={{ flex: 1, minWidth: 0 }}
    >
      <Label variant="small" tone="mutedInk" lines={1}>
        {props.label}
      </Label>
    </View>
  );
}
