import type { ConversationWatchView } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { conversationsApi } from "../../../api/domains/conversations";
import { useSubmit } from "../../../api/use-submit";
import { uiText } from "../../../i18n";
import {
  replyWatchesTriggerText,
  watchHasTimingDetails,
  watchRowInlineStatus,
  watchTimingDetails,
} from "../../../shared/active-watches";
import { canHover, touchScreen } from "../../../shared/pointer";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextChromeText,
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
// design-value: cap inline phase status width on 4px grid so watch summary stays legible
const statusMaxWidth = 96;
// design-value: align disclosed detail lines under summary text on 4px grid
const detailIndent = 28;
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
  expanded: boolean;
  busy: boolean;
  onToggle: (watchId: string) => void;
  onStop: (watchId: string) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const rowHovered = signal(false);
  const stopHovered = signal(false);
  const stopFocused = signal(false);

  const disclosable = () => watchHasTimingDetails(props.watch);
  const status = () => watchRowInlineStatus(props.watch, props.now);
  const details = () => watchTimingDetails(props.watch, props.now);
  const failing = () => (props.watch.consecutiveFailures ?? 0) > 0;
  const stopRevealed = () =>
    !canHover ||
    touchScreen ||
    rowHovered() ||
    stopHovered() ||
    stopFocused() ||
    props.busy;

  const stopButton = () => (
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
  );

  return (
    <View
      testID={`next-reply-watch-row-${props.watch.id}`}
      onMouseEnter={() => {
        if (canHover) rowHovered.set(true);
      }}
      onMouseLeave={() => rowHovered.set(false)}
      style={{
        borderRadius: radius.md,
        backgroundColor: props.expanded
          ? el().recessed
          : rowHovered()
            ? el().isDark
              ? el().cardHover
              : c().selected
            : "transparent",
      }}
    >
      <If
        when={disclosable()}
        else={
          <View
            style={{
              ...row,
              height: control.lg,
              paddingHorizontal: space[8],
              gap: space[8],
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
              tone={status().tone}
              mono={status().mono}
              tabular={status().mono}
              lines={1}
              style={{ flexShrink: 0 }}
            >
              {status().text}
            </NextText>
            {stopButton()}
          </View>
        }
      >
        <View
          style={{
            ...row,
            height: control.lg,
            paddingHorizontal: space[8],
            gap: space[8],
          }}
        >
          <View
            testID={`next-reply-watch-toggle-${props.watch.id}`}
            role="button"
            focusable
            accessibilityLabel={uiText("watchDetailsLabel", {
              summary: props.watch.summary,
            })}
            accessibilityState={{ expanded: props.expanded }}
            onPress={() => props.onToggle(props.watch.id)}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              flex: 1,
              minWidth: 0,
              height: control.lg,
              gap: space[8],
              borderRadius: radius.sm,
              cursor: "pointer",
            }}
          >
            <NextChromeText>
              <KubaiIcon
                name={watchModeIcon(props.watch.mode)}
                sm
                tone={failing() ? "warning" : "muted"}
              />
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
                tone={status().tone}
                lines={1}
                style={{ flexShrink: 0, maxWidth: statusMaxWidth }}
              >
                {status().text}
              </NextText>
              <KubaiIcon
                name="down"
                size={icon.sm}
                tone="muted"
                rotateDeg={props.expanded ? 0 : -90}
              />
            </NextChromeText>
          </View>
          {stopButton()}
        </View>
        <If when={props.expanded}>
          <View
            testID={`next-reply-watch-details-${props.watch.id}`}
            style={{
              paddingLeft: detailIndent,
              paddingRight: space[8],
              paddingBottom: space[8],
              gap: space[2],
            }}
          >
            <Each of={details()}>
              {(line) => (
                <NextText
                  variant="caption"
                  tone={line().tone}
                  mono={line().mono}
                  tabular={line().mono}
                  lines={line().lines ?? 1}
                >
                  {line().text}
                </NextText>
              )}
            </Each>
          </View>
        </If>
      </If>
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
  const c = colors();
  const open = signal(false);
  const triggerHovered = signal(false);
  const expandedIds = signal<ReadonlySet<string>>(new Set());
  const now = signal(Date.now());
  const stop = useSubmit(conversationsApi.mutations.cancelWatch, {
    errorPolicy: "banner",
    lock: "each",
    key: (vars) => vars.watchId,
  });

  function toggleExpanded(watchId: string) {
    expandedIds.update((prev) => {
      const next = new Set(prev);
      if (next.has(watchId)) next.delete(watchId);
      else next.add(watchId);
      return next;
    });
  }

  let previousMessageId = props.messageId;
  effect(() => {
    const id = props.messageId;
    const empty = props.watches.length === 0;
    if (id !== previousMessageId) {
      previousMessageId = id;
      untracked(() => {
        open.set(false);
        triggerHovered.set(false);
        expandedIds.set(new Set());
      });
    } else if (empty) {
      untracked(() => {
        if (open()) open.set(false);
        if (expandedIds().size > 0) expandedIds.set(new Set());
      });
    }
  });

  // Only tick every second while open and either a timer wake countdown or an expanded detail tray is visible.
  effect(() => {
    if (!open() || props.watches.length === 0) return;
    const hasTimer = props.watches.some((w) => w.mode === "timer");
    const hasExpanded = expandedIds().size > 0;
    now.set(Date.now());
    if (!hasTimer && !hasExpanded) return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });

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
          onOpenChange={(next) => {
            open.set(next);
            if (!next) expandedIds.set(new Set());
          }}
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
              <NextChromeText>
                <NextText
                  variant="small"
                  tone={open() || triggerHovered() ? "ink" : "muted"}
                  weight={weight.regular}
                  tabular
                >
                  {replyWatchesTriggerText(props.watches.length)}
                </NextText>
              </NextChromeText>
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
                    expanded={expandedIds().has(watch().id)}
                    busy={stop.pending(watch().id)}
                    onToggle={toggleExpanded}
                    onStop={(watchId) =>
                      void stop.run({
                        conversationId: props.conversationId,
                        watchId,
                      })
                    }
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
