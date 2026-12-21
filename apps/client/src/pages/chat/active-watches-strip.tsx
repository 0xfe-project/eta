import type { ConversationWatchView } from "@eta/client-contracts";
import { computed, effect, signal, untracked, View } from "nsh";
import {
  colors,
  focusRing,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import {
  border,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import {
  watchRowCountdownText,
  watchSummaryHeaderText,
} from "../../shared/active-watches";

const EMPTY_WATCHES: readonly ConversationWatchView[] = [];
const stripInnerHeight = control.md - border.hair * 2;
// design-value: compact 20px cancel button inside 28px strip (4px grid)
const cancelBtnHeight = 20;
// design-value: upward-expanded list caps on 4px grid (8 rows desktop / 6 rows phone)
const expandedMaxHeight = 224;
const expandedPhoneMaxHeight = 168;
// design-value: expands 20px button hit target to 44px touch target on phones
const phoneHitSlop = 12;

/**
 * Minimalist Legacy UI active one-shot watch strip docked above the composer.
 * Enforces sharp 0px corners, 1px hairline borders, zero shadows, monochrome icons,
 * weights 400/600 only, and 0px DOM / zero timers when idle.
 */
export function ActiveWatchesStrip(props: {
  conversationId: string;
  phone: boolean;
}) {
  const host = useHost();
  const c = colors();
  const now = signal(Date.now());
  const expanded = signal(false);
  const busyIds = signal<ReadonlySet<string>>(new Set());
  const inFlight = new Set<string>();

  const watches = computed(
    () =>
      host.section<readonly ConversationWatchView[]>(
        `conversations.${props.conversationId}`,
        "watches",
      ) ?? EMPTY_WATCHES,
  );

  // Tick once per second only while at least one active watch exists.
  effect(() => {
    if (watches().length === 0) return;
    now.set(Date.now());
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });

  let lastConversationId = props.conversationId;
  effect(() => {
    const convChanged = props.conversationId !== lastConversationId;
    if (convChanged) lastConversationId = props.conversationId;
    const collapsible = watches().length >= 2;
    if (convChanged || !collapsible) {
      untracked(() => {
        if (expanded()) expanded.set(false);
      });
    }
  });

  const agentName = (agentId: string) => host.agent(agentId)?.name ?? agentId;

  async function cancelWatch(watchId: string) {
    if (inFlight.has(watchId)) return;
    inFlight.add(watchId);
    busyIds.update((prev) => new Set([...prev, watchId]));
    try {
      await host.action(() =>
        host.call("conversations", "cancelWatch", {
          conversationId: props.conversationId,
          watchId,
        }),
      );
    } finally {
      inFlight.delete(watchId);
      busyIds.update((prev) => {
        const next = new Set(prev);
        next.delete(watchId);
        return next;
      });
    }
  }

  const cancelButton = (watch: ConversationWatchView) => {
    const busy = () => busyIds().has(watch.id);
    return (
      <View
        testID={`watch-cancel-${watch.id}`}
        role="button"
        focusable
        accessibilityLabel={uiText("watchCancelLabel", {
          summary: watch.summary,
        })}
        accessibilityState={{ disabled: busy() }}
        hitSlop={props.phone ? phoneHitSlop : undefined}
        onPress={() => {
          if (!busy()) void cancelWatch(watch.id);
        }}
        hoverStyle={
          busy()
            ? undefined
            : { borderColor: c().strong, backgroundColor: c().selected }
        }
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          justifyContent: "center",
          height: cancelBtnHeight,
          paddingHorizontal: space[8],
          flexShrink: 0,
          borderWidth: border.hair,
          borderColor: c().border,
          backgroundColor: c().canvas,
          opacity: busy() ? opacity.disabled : 1,
          cursor: busy() ? "default" : "pointer",
        }}
      >
        <Label variant="caption" tone="mutedInk" weight={weight.regular}>
          {uiText("watchCancel")}
        </Label>
      </View>
    );
  };

  const watchRow = (
    watch: ConversationWatchView,
    divider: boolean,
    inner = false,
  ) => (
    <View
      testID={`watch-row-${watch.id}`}
      style={{
        ...row,
        height: inner ? stripInnerHeight : control.md,
        paddingHorizontal: space[8],
        gap: space[8],
        backgroundColor: c().surface,
        borderBottomWidth: divider ? border.hair : 0,
        borderColor: c().border,
      }}
    >
      <Icon name="routines" size={icon.sm} tone="muted" />
      <Label
        variant="caption"
        tone="ink"
        weight={weight.strong}
        lines={1}
        style={{ flexShrink: 0 }}
      >
        {`@${agentName(watch.agentId)}`}
      </Label>
      <Label variant="caption" tone="muted" style={{ flexShrink: 0 }}>
        ·
      </Label>
      <Label
        variant="caption"
        tone="mutedInk"
        weight={weight.regular}
        lines={1}
        style={{ flex: 1, minWidth: 0 }}
      >
        {watch.summary}
      </Label>
      <Label variant="caption" tone="muted" style={{ flexShrink: 0 }}>
        ·
      </Label>
      <Label
        variant="caption"
        tone="muted"
        weight={weight.regular}
        mono
        tabular
        lines={1}
        style={{ flexShrink: 0 }}
      >
        {watchRowCountdownText(watch, now())}
      </Label>
      {cancelButton(watch)}
    </View>
  );

  return (
    <If when={watches().length > 0}>
      <View
        testID="active-watches-strip"
        role="region"
        accessibilityLabel={uiText("watchStripRegion")}
        style={{
          borderWidth: border.hair,
          borderColor: c().border,
          backgroundColor: c().surface,
          minHeight: control.md,
          overflow: "hidden",
        }}
      >
        <If
          when={watches().length === 1}
          else={
            <View>
              <If when={expanded()}>
                <SmoothScroll
                  testID="active-watches-list"
                  style={{
                    maxHeight: props.phone
                      ? expandedPhoneMaxHeight
                      : expandedMaxHeight,
                  }}
                  scrollbar={false}
                >
                  <Each of={watches()} key={(watch) => watch.id}>
                    {(watch) => watchRow(watch(), true, false)}
                  </Each>
                </SmoothScroll>
              </If>
              <View
                testID="active-watches-toggle"
                role="button"
                focusable
                accessibilityLabel={`${watchSummaryHeaderText(watches(), now())} · ${uiText(expanded() ? "watchCollapse" : "watchExpand")}`}
                accessibilityState={{ expanded: expanded() }}
                onPress={() => expanded.update((prev) => !prev)}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: stripInnerHeight,
                  paddingHorizontal: space[8],
                  gap: space[8],
                  backgroundColor: c().surface,
                  cursor: "pointer",
                }}
              >
                <Icon name="routines" size={icon.sm} tone="muted" />
                <Label
                  variant="caption"
                  tone="mutedInk"
                  weight={weight.strong}
                  tabular
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {watchSummaryHeaderText(watches(), now())}
                </Label>
                <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                  <Label variant="caption" tone="muted" weight={weight.regular}>
                    {uiText(expanded() ? "watchCollapse" : "watchExpand")}
                  </Label>
                  <View
                    style={{
                      transform: expanded()
                        ? undefined
                        : [{ rotate: "180deg" }],
                    }}
                  >
                    <Icon name="down" size={icon.sm} tone="muted" />
                  </View>
                </View>
              </View>
            </View>
          }
        >
          {() => watchRow(watches()[0]!, false, true)}
        </If>
      </View>
    </If>
  );
}
