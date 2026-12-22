import type { ConversationWatchView } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  replyWatchesTriggerText,
  watchRowCountdownText,
} from "../../../shared/active-watches";
import { canHover, touchScreen } from "../../../shared/pointer";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  nextHintTooltip,
  NextPopover,
  NextScroll,
  NextText,
} from "../../ui";

// design-value: popover width matching compact task list proportion (4px grid)
const popoverWidth = 320;
// design-value: keep anchored popover inside narrow phone viewports
const popoverMaxWidth = "92%";
// design-value: cap list scroll area to ~7 rows on 4px grid
const listMaxHeight = 224;
// design-value: expand 24px touch target to 44px on touch screens
const touchStopHitSlop = (control.touch - control.sm) / 2;

function watchModeIcon(
  mode: ConversationWatchView["mode"],
): "routines" | "captain" | "terminal" {
  if (mode === "timer") return "routines";
  if (mode === "event") return "captain";
  return "terminal";
}

function NextReplyWatchRow(props: {
  watch: ConversationWatchView;
  now: number;
  busy: boolean;
  onStop: (watchId: string) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const rowHovered = signal(false);
  const stopHovered = signal(false);
  const stopFocused = signal(false);

  const stopRevealed = () =>
    !canHover ||
    touchScreen ||
    rowHovered() ||
    stopHovered() ||
    stopFocused() ||
    props.busy;

  return (
    <View
      testID={`next-reply-watch-row-${props.watch.id}`}
      onMouseEnter={() => {
        if (canHover) rowHovered.set(true);
      }}
      onMouseLeave={() => rowHovered.set(false)}
      style={{
        ...row,
        height: control.lg,
        paddingHorizontal: space[8],
        gap: space[8],
        borderRadius: radius.md,
        backgroundColor: rowHovered()
          ? el().isDark
            ? el().cardHover
            : c().selected
          : "transparent",
      }}
    >
      <KubaiIcon name={watchModeIcon(props.watch.mode)} sm tone="muted" />
      <NextText
        variant="small"
        tone="ink"
        weight={weight.regular}
        lines={1}
        style={{ flex: 1, minWidth: 0 }}
      >
        {props.watch.summary}
      </NextText>
      <NextText
        variant="caption"
        tone="muted"
        mono
        tabular
        lines={1}
        style={{ flexShrink: 0 }}
      >
        {watchRowCountdownText(props.watch, props.now)}
      </NextText>
      <View
        testID={`next-reply-watch-stop-${props.watch.id}`}
        role="button"
        focusable
        accessibilityLabel={uiText("watchStopLabel", {
          summary: props.watch.summary,
        })}
        accessibilityState={{ disabled: props.busy }}
        tooltip={nextHintTooltip(uiText("watchCancel"), {
          placement: "top",
          align: "end",
        })}
        hitSlop={touchScreen ? touchStopHitSlop : undefined}
        onPress={() => {
          if (!props.busy) props.onStop(props.watch.id);
        }}
        onMouseEnter={() => {
          if (canHover) stopHovered.set(true);
        }}
        onMouseLeave={() => stopHovered.set(false)}
        onFocus={() => stopFocused.set(true)}
        onBlur={() => stopFocused.set(false)}
        hoverStyle={
          props.busy || !canHover
            ? undefined
            : {
                backgroundColor: el().isDark ? el().card : c().canvas,
              }
        }
        activeStyle={{ opacity: opacity.hover }}
        focusVisibleStyle={focusRing(c())}
        style={{
          width: control.sm,
          height: control.sm,
          borderRadius: radius.md,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          opacity: props.busy ? opacity.disabled : stopRevealed() ? 1 : 0,
          cursor: props.busy ? "default" : "pointer",
        }}
      >
        <KubaiIcon name="stop" sm tone={stopHovered() ? "red" : "mutedInk"} />
      </View>
    </View>
  );
}

/**
 * Colorful Next UI inline trigger attached directly beneath the agent reply that
 * registered one or more non-blocking conversation watches (`wait_external`).
 * Strictly 0px / zero DOM and zero timers when the reply has no active watches.
 */
export function NextReplyWatches(props: {
  conversationId: string;
  messageId: string;
  watches: readonly ConversationWatchView[];
}) {
  const host = useHost();
  const c = colors();
  const open = signal(false);
  const triggerHovered = signal(false);
  const now = signal(Date.now());
  const busyIds = signal<ReadonlySet<string>>(new Set());
  const inFlight = new Set<string>();

  let previousMessageId = props.messageId;
  effect(() => {
    const id = props.messageId;
    const empty = props.watches.length === 0;
    if (id !== previousMessageId) {
      previousMessageId = id;
      untracked(() => {
        open.set(false);
        triggerHovered.set(false);
      });
    } else if (empty) {
      untracked(() => {
        if (open()) open.set(false);
      });
    }
  });

  // Only tick countdowns while the popover is actually open and populated.
  effect(() => {
    if (!open() || props.watches.length === 0) return;
    now.set(Date.now());
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });

  async function stopWatch(watchId: string) {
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

  return (
    <If when={props.watches.length > 0}>
      <View
        testID={`next-reply-watches-${props.messageId}`}
        style={{ alignSelf: "flex-start" }}
      >
        <NextPopover
          open={open()}
          placement="top"
          align="start"
          offset={space[8]}
          onOpenChange={(next) => open.set(next)}
          popupStyle={{
            width: popoverWidth,
            maxWidth: popoverMaxWidth,
            padding: space[8],
            borderRadius: radius.lg,
          }}
          trigger={
            <View
              testID={`next-reply-watches-trigger-${props.messageId}`}
              role="button"
              focusable
              accessibilityLabel={replyWatchesTriggerText(props.watches.length)}
              accessibilityState={{ expanded: open() }}
              hitSlop={touchScreen ? space[8] : undefined}
              onPress={() => open.update((prev) => !prev)}
              onMouseEnter={() => {
                if (canHover) triggerHovered.set(true);
              }}
              onMouseLeave={() => triggerHovered.set(false)}
              activeStyle={{ opacity: opacity.hover }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                alignSelf: "flex-start",
                paddingVertical: space[2],
                borderRadius: radius.sm,
                borderWidth: border.hair,
                borderColor: "transparent",
                cursor: "pointer",
              }}
            >
              <NextText
                variant="small"
                tone={open() || triggerHovered() ? "ink" : "muted"}
                weight={weight.regular}
                tabular
              >
                {replyWatchesTriggerText(props.watches.length)}
              </NextText>
            </View>
          }
        >
          <View
            testID={`next-reply-watches-popover-${props.messageId}`}
            role="region"
            accessibilityLabel={uiText("watchReplyPopoverTitle")}
            style={{ gap: space[2] }}
          >
            <View
              style={{
                paddingHorizontal: space[8],
                paddingTop: space[4],
                paddingBottom: space[4],
              }}
            >
              <NextText variant="caption" tone="muted" weight={weight.medium}>
                {uiText("watchReplyPopoverTitle")}
              </NextText>
            </View>
            <NextScroll style={{ maxHeight: listMaxHeight }} scrollbar={false}>
              <Each of={props.watches} key={(watch) => watch.id}>
                {(watch) => (
                  <NextReplyWatchRow
                    watch={watch()}
                    now={now()}
                    busy={busyIds().has(watch().id)}
                    onStop={(watchId) => void stopWatch(watchId)}
                  />
                )}
              </Each>
            </NextScroll>
          </View>
        </NextPopover>
      </View>
    </If>
  );
}
