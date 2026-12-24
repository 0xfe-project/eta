import type { ConversationWatchView } from "@eta/client-contracts";
import type { IconName } from "../../components/icons";
import { effect, reduceMotion, signal, untracked, View } from "nsh";
import { conversationsApi } from "../../api/domains/conversations";
import { useSubmit } from "../../api/use-submit";
import {
  ChromeText,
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
import {
  replyWatchesTriggerText,
  watchHasTimingDetails,
  watchRowInlineStatus,
  watchTimingDetails,
} from "../../shared/active-watches";
import { canHover, touchScreen } from "../../shared/pointer";
import { Popover } from "../../ui";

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
// design-value: expand 24px button hit target to 44px on phones
const touchStopHitSlop = (control.touch - control.sm) / 2;

function watchModeIcon(mode: ConversationWatchView["mode"]): IconName {
  if (mode === "timer") return "routines";
  if (mode === "event") return "captain";
  return "terminal";
}

function ReplyWatchRow(props: {
  watch: ConversationWatchView;
  now: number;
  phone: boolean;
  expanded: boolean;
  busy: boolean;
  onToggle: (watchId: string) => void;
  onStop: (watchId: string) => void;
}) {
  const c = colors();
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
    props.phone ||
    rowHovered() ||
    stopHovered() ||
    stopFocused() ||
    props.busy;

  const stopButton = () => (
    <View
      testID={`legacy-reply-watch-stop-${props.watch.id}`}
      role="button"
      focusable
      accessibilityLabel={uiText("watchStopLabel", {
        summary: props.watch.summary,
      })}
      accessibilityState={{ disabled: props.busy }}
      hitSlop={props.phone || touchScreen ? touchStopHitSlop : undefined}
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
              borderColor: c().strong,
              backgroundColor: c().canvas,
            }
      }
      activeStyle={{ opacity: opacity.hover }}
      focusVisibleStyle={focusRing(c())}
      style={{
        width: control.sm,
        height: control.sm,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        borderWidth: border.hair,
        borderColor: "transparent",
        opacity: props.busy ? opacity.disabled : stopRevealed() ? 1 : 0,
        cursor: props.busy ? "default" : "pointer",
      }}
    >
      <Icon
        name="stop"
        size={icon.sm}
        tone={stopHovered() ? "red" : "mutedInk"}
      />
    </View>
  );

  return (
    <View
      testID={`legacy-reply-watch-row-${props.watch.id}`}
      onMouseEnter={() => {
        if (canHover) rowHovered.set(true);
      }}
      onMouseLeave={() => rowHovered.set(false)}
      style={{
        backgroundColor: props.expanded
          ? c().surface
          : rowHovered()
            ? c().selected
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
            <Icon
              name={watchModeIcon(props.watch.mode)}
              size={icon.sm}
              tone="muted"
            />
            <Label
              variant="small"
              tone="ink"
              weight={weight.regular}
              lines={1}
              style={{ flex: 1, minWidth: 0 }}
            >
              {props.watch.summary}
            </Label>
            <Label
              variant="caption"
              tone={status().tone}
              weight={weight.regular}
              mono={status().mono}
              tabular={status().mono}
              lines={1}
              style={{ flexShrink: 0 }}
            >
              {status().text}
            </Label>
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
            testID={`legacy-reply-watch-toggle-${props.watch.id}`}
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
              cursor: "pointer",
            }}
          >
            <ChromeText>
              <Icon
                name={watchModeIcon(props.watch.mode)}
                size={icon.sm}
                tone={failing() ? "warning" : "muted"}
              />
              <Label
                variant="small"
                tone="ink"
                weight={weight.regular}
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {props.watch.summary}
              </Label>
              <Label
                variant="caption"
                tone={status().tone}
                weight={weight.regular}
                lines={1}
                style={{ flexShrink: 0, maxWidth: statusMaxWidth }}
              >
                {status().text}
              </Label>
              <View
                style={{
                  flexShrink: 0,
                  transform: [{ rotate: props.expanded ? "90deg" : "0deg" }],
                  ...(reduceMotion()
                    ? {}
                    : {
                        transitionProperty: "transform",
                        transitionDuration: 140,
                        transitionTimingFunction:
                          "cubic-bezier(0.23, 1, 0.32, 1)",
                      }),
                }}
              >
                <Icon name="right" size={icon.sm} tone="muted" />
              </View>
            </ChromeText>
          </View>
          {stopButton()}
        </View>
        <If when={props.expanded}>
          <View
            testID={`legacy-reply-watch-details-${props.watch.id}`}
            style={{
              paddingLeft: detailIndent,
              paddingRight: space[8],
              paddingBottom: space[8],
              gap: space[2],
            }}
          >
            <Each of={details()}>
              {(line) => (
                <Label
                  variant="caption"
                  tone={line().tone}
                  weight={weight.regular}
                  mono={line().mono}
                  tabular={line().mono}
                  lines={line().lines ?? 1}
                >
                  {line().text}
                </Label>
              )}
            </Each>
          </View>
        </If>
      </If>
    </View>
  );
}

/**
 * Minimalist Legacy UI inline trigger attached directly beneath the agent reply that
 * registered one or more non-blocking conversation watches (`wait_external`).
 * Strictly 0px corners, 1px hairline popover rules, weights 400/600 only, and
 * 0px DOM / zero timers when idle.
 */
export function ReplyWatches(props: {
  conversationId: string;
  messageId: string;
  phone: boolean;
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
        testID={`legacy-reply-watches-${props.messageId}`}
        style={{ alignSelf: "flex-start" }}
      >
        <Popover
          open={open()}
          placement="top"
          align="start"
          offset={space[8]}
          elevation="float"
          onOpenChange={(next) => {
            open.set(next);
            if (!next) expandedIds.set(new Set());
          }}
          popupStyle={{
            width: popoverWidth,
            maxWidth: popoverMaxWidth,
            padding: space[8],
          }}
          trigger={
            <View
              testID={`legacy-reply-watches-trigger-${props.messageId}`}
              role="button"
              focusable
              accessibilityLabel={replyWatchesTriggerText(props.watches.length)}
              accessibilityState={{ expanded: open() }}
              hitSlop={props.phone || touchScreen ? space[8] : undefined}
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
                borderWidth: border.hair,
                borderColor: "transparent",
                cursor: "pointer",
              }}
            >
              <ChromeText>
                <Label
                  variant="small"
                  tone={open() || triggerHovered() ? "ink" : "muted"}
                  weight={weight.regular}
                  tabular
                >
                  {replyWatchesTriggerText(props.watches.length)}
                </Label>
              </ChromeText>
            </View>
          }
        >
          <View
            testID={`legacy-reply-watches-popover-${props.messageId}`}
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
              <Label
                variant="caption"
                tone="muted"
                weight={weight.strong}
                tracking="caps"
                style={{ textTransform: "uppercase" }}
              >
                {uiText("watchReplyPopoverTitle")}
              </Label>
            </View>
            <SmoothScroll
              style={{ maxHeight: listMaxHeight }}
              scrollbar={false}
            >
              <Each of={props.watches} key={(watch) => watch.id}>
                {(watch) => (
                  <ReplyWatchRow
                    watch={watch()}
                    now={now()}
                    phone={props.phone}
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
            </SmoothScroll>
          </View>
        </Popover>
      </View>
    </If>
  );
}
