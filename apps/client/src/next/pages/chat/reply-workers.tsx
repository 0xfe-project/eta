import type { WorkerSummaryView } from "../../../shared/supervised-workers";
import { effect, signal, untracked, View } from "nsh";
import { tasksApi } from "../../../api/domains/tasks";
import { useSubmit } from "../../../api/use-submit";
import { uiText } from "../../../i18n";
import { canHover, touchScreen } from "../../../shared/pointer";
import {
  canStopWorker,
  formatWorkerElapsed,
  isWorkerActivePhase,
  replyWorkersTriggerText,
  workerDetailLines,
  workerPhaseLabel,
  workerPhaseTone,
} from "../../../shared/supervised-workers";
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
  nextHintTooltip,
  NextPopover,
  NextScroll,
  NextText,
} from "../../ui";

// design-value: popover width matching compact task/worker list proportion (4px grid)
const popoverWidth = 340;
// design-value: keep anchored popover inside narrow phone viewports
const popoverMaxWidth = "92%";
// design-value: cap list scroll area to ~7 rows on 4px grid
const listMaxHeight = 240;
// design-value: align disclosed detail lines under worker title on 4px grid
const detailIndent = 28;
// design-value: expand 24px touch target to 44px on touch screens
const touchStopHitSlop = (control.touch - control.sm) / 2;

function NextReplyWorkerRow(props: {
  worker: WorkerSummaryView;
  now: number;
  expanded: boolean;
  busy: boolean;
  onToggle: (workerId: string) => void;
  onOpenTask?: (taskId: string) => void;
  onStop: (worker: WorkerSummaryView) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const rowHovered = signal(false);
  const stopHovered = signal(false);
  const stopFocused = signal(false);

  const phaseText = () => workerPhaseLabel(props.worker.phase);
  const phaseTone = () => workerPhaseTone(props.worker.phase);
  const elapsed = () => formatWorkerElapsed(props.worker, props.now);
  const details = () => workerDetailLines(props.worker);
  const stoppable = () => canStopWorker(props.worker);
  const stopRevealed = () =>
    !canHover ||
    touchScreen ||
    rowHovered() ||
    stopHovered() ||
    stopFocused() ||
    props.busy;

  const stopButton = () => (
    <If when={stoppable()}>
      <View
        testID={`next-reply-worker-stop-${props.worker.workerId}`}
        role="button"
        focusable
        accessibilityLabel={uiText("workerStopLabel", {
          title: props.worker.title,
        })}
        accessibilityState={{ disabled: props.busy }}
        tooltip={nextHintTooltip(uiText("workerStop"), {
          placement: "top",
          align: "end",
        })}
        hitSlop={touchScreen ? touchStopHitSlop : undefined}
        onPress={() => {
          if (!props.busy) props.onStop(props.worker);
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
    </If>
  );

  return (
    <View
      testID={`next-reply-worker-row-${props.worker.workerId}`}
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
      <View
        style={{
          ...row,
          height: control.lg,
          paddingHorizontal: space[8],
          gap: space[8],
        }}
      >
        <View
          testID={`next-reply-worker-toggle-${props.worker.workerId}`}
          role="button"
          focusable
          accessibilityLabel={uiText("workerDetailsLabel", {
            title: props.worker.title,
          })}
          accessibilityState={{ expanded: props.expanded }}
          onPress={() => props.onToggle(props.worker.workerId)}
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
          <KubaiIcon
            name="tasks"
            sm
            tone={
              phaseTone() === "red"
                ? "red"
                : phaseTone() === "warningInk"
                  ? "warning"
                  : phaseTone() === "green"
                    ? "green"
                    : phaseTone() === "blue"
                      ? "blue"
                      : "muted"
            }
          />
          <NextText
            variant="small"
            tone="ink"
            weight={weight.regular}
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {props.worker.title}
          </NextText>
          <If when={props.worker.role?.trim()}>
            {(roleText) => (
              <View
                style={{
                  paddingVertical: space[1],
                  paddingHorizontal: space[4],
                  borderRadius: radius.sm,
                  backgroundColor: el().isDark ? el().card : c().selected,
                  flexShrink: 0,
                }}
              >
                <NextText variant="caption" tone="muted" lines={1}>
                  {roleText()}
                </NextText>
              </View>
            )}
          </If>
          <NextText
            variant="caption"
            tone={phaseTone()}
            lines={1}
            style={{ flexShrink: 0 }}
          >
            {phaseText()}
          </NextText>
          <NextText
            variant="caption"
            tone="muted"
            mono
            tabular
            lines={1}
            style={{ flexShrink: 0 }}
          >
            {elapsed()}
          </NextText>
          <KubaiIcon
            name="down"
            size={icon.sm}
            tone="muted"
            rotateDeg={props.expanded ? 0 : -90}
          />
        </View>
        {stopButton()}
      </View>

      <If when={props.expanded}>
        <View
          testID={`next-reply-worker-details-${props.worker.workerId}`}
          style={{
            paddingLeft: detailIndent,
            paddingRight: space[8],
            paddingBottom: space[8],
            gap: space[4],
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
          <If when={props.onOpenTask}>
            {(openTask) => (
              <View
                testID={`next-reply-worker-open-${props.worker.workerId}`}
                role="link"
                focusable
                accessibilityLabel={uiText("workerOpenDetails")}
                onPress={() => openTask()(props.worker.workerId)}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  alignSelf: "flex-start",
                  gap: space[4],
                  paddingVertical: space[2],
                  borderRadius: radius.sm,
                  cursor: "pointer",
                }}
              >
                <NextText variant="caption" tone="blue" weight={weight.medium}>
                  {uiText("workerOpenDetails")}
                </NextText>
                <KubaiIcon name="right" size={icon.sm} tone="blue" />
              </View>
            )}
          </If>
        </View>
      </If>
    </View>
  );
}

/**
 * Colorful Next UI collapsed worker status strip attached directly beneath the
 * originating chat reply (`originMessageId`).
 * Strictly 0px / zero DOM and zero timers when the reply has no supervised workers.
 */
export function NextReplyWorkers(props: {
  conversationId: string;
  messageId: string;
  workers: readonly WorkerSummaryView[];
  onOpenTask?: (taskId: string) => void;
}) {
  const c = colors();
  const open = signal(false);
  const triggerHovered = signal(false);
  const expandedIds = signal<ReadonlySet<string>>(new Set());
  const now = signal(Date.now());
  const stop = useSubmit(tasksApi.mutations.stopWorker, {
    errorPolicy: "banner",
    lock: "each",
    key: (vars) => vars.workerId,
  });

  function toggleExpanded(workerId: string) {
    expandedIds.update((prev) => {
      const next = new Set(prev);
      if (next.has(workerId)) next.delete(workerId);
      else next.add(workerId);
      return next;
    });
  }

  let previousMessageId = props.messageId;
  effect(() => {
    const id = props.messageId;
    const empty = props.workers.length === 0;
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

  // Only tick every second while open and at least one worker is active.
  effect(() => {
    if (!open() || props.workers.length === 0) return;
    const hasActive = props.workers.some((w) => isWorkerActivePhase(w.phase));
    now.set(Date.now());
    if (!hasActive) return;
    const timer = setInterval(() => now.set(Date.now()), 1000);
    return () => clearInterval(timer);
  });

  const triggerText = () => replyWorkersTriggerText(props.workers);

  return (
    <If when={props.workers.length > 0}>
      <View
        testID={`next-reply-workers-${props.messageId}`}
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
              testID={`next-reply-workers-trigger-${props.messageId}`}
              role="button"
              focusable
              accessibilityLabel={triggerText()}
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
                gap: space[4],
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
                {triggerText()}
              </NextText>
            </View>
          }
        >
          <View
            testID={`next-reply-workers-popover-${props.messageId}`}
            role="region"
            accessibilityLabel={uiText("workerReplyPopoverTitle")}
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
                {uiText("workerReplyPopoverTitle")}
              </NextText>
            </View>
            <NextScroll style={{ maxHeight: listMaxHeight }} scrollbar={false}>
              <Each of={props.workers} key={(worker) => worker.workerId}>
                {(worker) => (
                  <NextReplyWorkerRow
                    worker={worker()}
                    now={now()}
                    expanded={expandedIds().has(worker().workerId)}
                    busy={stop.pending(worker().workerId)}
                    onToggle={toggleExpanded}
                    onOpenTask={
                      props.onOpenTask
                        ? (taskId) => {
                            open.set(false);
                            props.onOpenTask?.(taskId);
                          }
                        : undefined
                    }
                    onStop={(w) =>
                      void stop.run({
                        workerId: w.workerId,
                        generation: w.generation,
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
