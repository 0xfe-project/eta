import type { ConversationWatchView } from "@eta/client-contracts";
import type { IconName } from "../../components/icons";
import { effect, signal, untracked, View } from "nsh";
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
  replyWatchesTriggerText,
  watchRowCountdownText,
} from "../../shared/active-watches";
import { canHover, touchScreen } from "../../shared/pointer";
import { Popover } from "../../ui";

// design-value: popover width matching compact task list proportion (4px grid)
const popoverWidth = 320;
// design-value: keep anchored popover inside narrow phone viewports
const popoverMaxWidth = "92%";
// design-value: cap list scroll area to ~7 rows on 4px grid
const listMaxHeight = 224;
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
  busy: boolean;
  onStop: (watchId: string) => void;
}) {
  const c = colors();
  const rowHovered = signal(false);
  const stopHovered = signal(false);
  const stopFocused = signal(false);

  const stopRevealed = () =>
    !canHover ||
    touchScreen ||
    props.phone ||
    rowHovered() ||
    stopHovered() ||
    stopFocused() ||
    props.busy;

  return (
    <View
      testID={`legacy-reply-watch-row-${props.watch.id}`}
      onMouseEnter={() => {
        if (canHover) rowHovered.set(true);
      }}
      onMouseLeave={() => rowHovered.set(false)}
      style={{
        ...row,
        height: control.lg,
        paddingHorizontal: space[8],
        gap: space[8],
        backgroundColor: rowHovered() ? c().selected : "transparent",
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
        tone="muted"
        weight={weight.regular}
        mono
        tabular
        lines={1}
        style={{ flexShrink: 0 }}
      >
        {watchRowCountdownText(props.watch, props.now)}
      </Label>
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
        testID={`legacy-reply-watches-${props.messageId}`}
        style={{ alignSelf: "flex-start" }}
      >
        <Popover
          open={open()}
          placement="top"
          align="start"
          offset={space[8]}
          elevation="float"
          onOpenChange={(next) => open.set(next)}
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
              <Label
                variant="small"
                tone={open() || triggerHovered() ? "ink" : "muted"}
                weight={weight.regular}
                tabular
              >
                {replyWatchesTriggerText(props.watches.length)}
              </Label>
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
                    busy={busyIds().has(watch().id)}
                    onStop={(watchId) => void stopWatch(watchId)}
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
