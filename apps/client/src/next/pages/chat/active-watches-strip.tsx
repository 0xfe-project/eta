import type { ConversationWatchView } from "@eta/client-contracts";
import type { ViewStyle } from "nsh";
import type { light } from "../../../shared/theme";
import { computed, effect, signal, untracked, View, windowSize } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  watchRowCountdownText,
  watchSummaryHeaderText,
} from "../../../shared/active-watches";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextScroll, NextText } from "../../ui";

const EMPTY_WATCHES: readonly ConversationWatchView[] = [];
const stripInnerHeight = control.md - border.hair * 2;
// design-value: compact 20px cancel button inside 28px strip (4px grid)
const cancelBtnHeight = 20;
// design-value: upward-expanded list caps on 4px grid (8 rows desktop / 6 rows phone)
const expandedMaxHeight = 224;
const expandedPhoneMaxHeight = 168;
// design-value: expands 20px button hit target to 44px touch target on phones
const phoneHitSlop = 12;

function dividerColor(c: typeof light): string {
  const el = nextElevation(c);
  return el.isDark ? el.cardBorder : c.border;
}

function cancelButtonChrome(
  c: typeof light,
  disabled: boolean,
): { style: ViewStyle; hoverStyle: ViewStyle | undefined } {
  const el = nextElevation(c);
  return {
    style: {
      ...row,
      justifyContent: "center",
      height: cancelBtnHeight,
      paddingHorizontal: space[8],
      flexShrink: 0,
      borderRadius: radius.sm,
      borderWidth: border.hair,
      borderColor: el.isDark ? el.cardBorder : c.border,
      backgroundColor: el.isDark ? el.card : c.canvas,
      opacity: disabled ? opacity.disabled : 1,
      cursor: disabled ? "default" : "pointer",
    },
    hoverStyle: disabled
      ? undefined
      : {
          backgroundColor: el.isDark ? el.cardHover : c.selected,
          borderColor: el.isDark ? el.cardBorderHover : c.strong,
        },
  };
}

/**
 * Colorful Next UI active one-shot watch strip docked above the composer.
 * Uses 2/3/4px radii, tonal surface separation, duotone Kubai clock icon,
 * constant hairline borders (<0.5px jitter), upward expansion for 2–10 watches,
 * and 0px DOM / zero timers when idle.
 */
export function NextActiveWatchesStrip(props: { conversationId: string }) {
  const host = useHost();
  const c = colors();
  const now = signal(Date.now());
  const expanded = signal(false);
  const busyIds = signal<ReadonlySet<string>>(new Set());
  const inFlight = new Set<string>();

  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;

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
    const chrome = () => cancelButtonChrome(c(), busy());
    return (
      <View
        testID={`next-watch-cancel-${watch.id}`}
        role="button"
        focusable
        accessibilityLabel={uiText("watchCancelLabel", {
          summary: watch.summary,
        })}
        accessibilityState={{ disabled: busy() }}
        hitSlop={isPhone() ? phoneHitSlop : undefined}
        onPress={() => {
          if (!busy()) void cancelWatch(watch.id);
        }}
        hoverStyle={chrome().hoverStyle}
        focusVisibleStyle={focusRing(c())}
        style={chrome().style}
      >
        <NextText variant="caption" tone="mutedInk" weight={weight.medium}>
          {uiText("watchCancel")}
        </NextText>
      </View>
    );
  };

  const watchRow = (
    watch: ConversationWatchView,
    divider: boolean,
    inner = false,
  ) => (
    <View
      testID={`next-watch-row-${watch.id}`}
      style={{
        ...row,
        height: inner ? stripInnerHeight : control.md,
        paddingHorizontal: space[8],
        gap: space[8],
        backgroundColor: "transparent",
        borderBottomWidth: divider ? border.hair : 0,
        borderColor: dividerColor(c()),
      }}
    >
      <KubaiIcon name="routines" sm />
      <NextText
        variant="caption"
        tone="ink"
        weight={weight.strong}
        lines={1}
        style={{ flexShrink: 0 }}
      >
        {`@${agentName(watch.agentId)}`}
      </NextText>
      <NextText variant="caption" tone="faint" style={{ flexShrink: 0 }}>
        ·
      </NextText>
      <NextText
        variant="caption"
        tone="mutedInk"
        lines={1}
        style={{ flex: 1, minWidth: 0 }}
      >
        {watch.summary}
      </NextText>
      <NextText variant="caption" tone="faint" style={{ flexShrink: 0 }}>
        ·
      </NextText>
      <NextText
        variant="caption"
        tone="muted"
        mono
        tabular
        lines={1}
        style={{ flexShrink: 0 }}
      >
        {watchRowCountdownText(watch, now())}
      </NextText>
      {cancelButton(watch)}
    </View>
  );

  return (
    <If when={watches().length > 0}>
      <View
        testID="next-active-watches-strip"
        role="region"
        accessibilityLabel={uiText("watchStripRegion")}
        style={{
          backgroundColor: nextElevation(c()).recessed,
          borderWidth: border.hair,
          borderColor: nextElevation(c()).isDark
            ? nextElevation(c()).surfaceBorder
            : "transparent",
          minHeight: control.md,
          borderRadius: radius.lg,
          overflow: "hidden",
        }}
      >
        <If
          when={watches().length === 1}
          else={
            <View>
              <If when={expanded()}>
                <NextScroll
                  testID="next-active-watches-list"
                  style={{
                    maxHeight: isPhone()
                      ? expandedPhoneMaxHeight
                      : expandedMaxHeight,
                  }}
                  scrollbar={false}
                >
                  <Each of={watches()} key={(watch) => watch.id}>
                    {(watch) => watchRow(watch(), true, false)}
                  </Each>
                </NextScroll>
              </If>
              <View
                testID="next-active-watches-toggle"
                role="button"
                focusable
                accessibilityLabel={`${watchSummaryHeaderText(watches(), now())} · ${uiText(expanded() ? "watchCollapse" : "watchExpand")}`}
                accessibilityState={{ expanded: expanded() }}
                onPress={() => expanded.update((prev) => !prev)}
                hoverStyle={{
                  backgroundColor: nextElevation(c()).isDark
                    ? nextElevation(c()).cardHover
                    : c().selected,
                }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  height: stripInnerHeight,
                  paddingHorizontal: space[8],
                  gap: space[8],
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="routines" sm />
                <NextText
                  variant="caption"
                  tone="mutedInk"
                  weight={weight.medium}
                  tabular
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {watchSummaryHeaderText(watches(), now())}
                </NextText>
                <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                  <NextText
                    variant="caption"
                    tone="muted"
                    weight={weight.medium}
                  >
                    {uiText(expanded() ? "watchCollapse" : "watchExpand")}
                  </NextText>
                  <KubaiIcon
                    name="down"
                    sm
                    tone="muted"
                    rotateDeg={expanded() ? 0 : 180}
                  />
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
