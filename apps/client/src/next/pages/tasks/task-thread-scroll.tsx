import type { BoardTaskView, TaskActivityView } from "@eta/client-contracts";
import type { Bounds, ScrollEvent, ScrollRef } from "nsh";
import { cleanup, effect, reduceMotion, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { isAwayFromBottom } from "../../../shared/chat-scroll";
import {
  colors,
  focusRing,
  nextElevation,
  nextShadowFor,
  row,
} from "../../../shared/theme";
import { control, layer, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextText } from "../../ui";

// design-value: fallback scroll threshold before onLayout reports exact header/goal height
const defaultCondenseThreshold = 88;
// design-value: delay to let initial thread layout settle before scrolling to latest activity
const initialScrollSettleMs = 24;

export function taskLinkedConversationId(
  task: Pick<BoardTaskView, "conversationId"> & {
    originConversationId?: string | null;
  },
): string | null {
  return task.conversationId ?? task.originConversationId ?? null;
}

export function taskAnchorMessageId(
  task: Pick<BoardTaskView, "captainMessageId">,
  activity: readonly TaskActivityView[],
): string | undefined {
  for (const entry of activity) {
    if (
      entry.kind === "created" &&
      typeof entry.data.draftId === "string" &&
      entry.data.draftId.trim() !== ""
    ) {
      return entry.data.draftId;
    }
  }
  return task.captainMessageId ?? undefined;
}

/**
 * Scroll-discipline controller shared by `DockedTaskDetail` and `NextTaskDetailPane`:
 * - Reveals the condensed top-bar title once the top section scrolls out of view.
 * - Bottom-anchors active threads (`comments > 0`) on initial open.
 * - Holds scroll position on incoming updates when scrolled up and counts unseen updates.
 */
export function createTaskThreadScroll(opts: {
  taskId: () => string;
  hasComments: () => boolean;
  activityCount: () => number;
}) {
  let scrollNode: ScrollRef | undefined;
  let condenseThreshold = defaultCondenseThreshold;
  let viewportHeight = 0;
  let contentHeight = 0;
  let currentOffsetY = 0;
  let lastTaskId = "";
  let initialAnchored = false;
  let prevActivityCount = 0;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const condensed = signal(false);
  const awayFromBottom = signal(false);
  const unseenCount = signal(0);

  cleanup(() => {
    clearTimeout(settleTimer);
  });

  effect(() => {
    const id = opts.taskId();
    const count = opts.activityCount();
    const hasComments = opts.hasComments();

    if (id !== lastTaskId) {
      lastTaskId = id;
      initialAnchored = false;
      prevActivityCount = count;
      currentOffsetY = 0;
      condensed.set(false);
      awayFromBottom.set(false);
      unseenCount.set(0);
      clearTimeout(settleTimer);
      if (hasComments && count > 0) {
        settleTimer = setTimeout(() => {
          if (lastTaskId === id && !initialAnchored) {
            initialAnchored = true;
            scrollNode?.scrollToEnd({ animated: false });
          }
        }, initialScrollSettleMs);
      }
      return;
    }

    if (!initialAnchored && hasComments && count > 0) {
      initialAnchored = true;
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        if (lastTaskId === id) {
          scrollNode?.scrollToEnd({ animated: false });
        }
      }, initialScrollSettleMs);
      prevActivityCount = count;
      return;
    }

    if (count > prevActivityCount) {
      const delta = count - prevActivityCount;
      if (awayFromBottom()) {
        unseenCount.update((n) => n + delta);
      } else {
        scrollNode?.scrollToEnd({ animated: !reduceMotion() });
      }
    }
    prevActivityCount = count;
  });

  function ref(node: ScrollRef | undefined) {
    scrollNode = node;
  }

  function onHeaderLayout(event: { bounds: Bounds }) {
    const h = event.bounds.size.height;
    if (h > 0) condenseThreshold = h;
  }

  function onScroll(event: ScrollEvent) {
    currentOffsetY = event.offset.y;
    viewportHeight = event.size.height;
    contentHeight = event.contentSize.height;
    const isCondensed = currentOffsetY > condenseThreshold;
    if (condensed() !== isCondensed) condensed.set(isCondensed);
    const away = isAwayFromBottom(
      currentOffsetY,
      viewportHeight,
      contentHeight,
    );
    if (awayFromBottom() !== away) awayFromBottom.set(away);
    if (!away && unseenCount() > 0) unseenCount.set(0);
  }

  function scrollToTop() {
    scrollNode?.scrollTo({ y: 0, animated: !reduceMotion() });
  }

  function jumpToLatest() {
    unseenCount.set(0);
    awayFromBottom.set(false);
    scrollNode?.scrollTo({
      y: Math.max(0, contentHeight - viewportHeight),
      animated: !reduceMotion(),
    });
  }

  return {
    ref,
    condensed,
    awayFromBottom,
    unseenCount,
    onHeaderLayout,
    onScroll,
    scrollToTop,
    jumpToLatest,
  };
}

/**
 * Floating 28px (`control.md`, `radius.pill`) `"↓ N new updates"` jump pill shown
 * above the bottom composer when scrolled up and new activity arrives.
 */
export function TaskScrollJumpPill(props: {
  count: number;
  onJump: () => void;
  testID?: string;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const shadowSet = () => nextShadowFor(c());

  const label = () =>
    props.count === 1
      ? uiText("oneNewThreadUpdate")
      : uiText("newThreadUpdates", { count: props.count });

  return (
    <If when={props.count > 0}>
      <View
        style={{
          height: 0,
          zIndex: layer.sticky,
          alignItems: "center",
          pointerEvents: "none",
        }}
      >
        <View
          testID={props.testID ?? "next-task-jump-latest"}
          role="button"
          accessibilityLabel={label()}
          onPress={props.onJump}
          hoverStyle={{ backgroundColor: el().cardHover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            position: "absolute",
            bottom: space[8],
            gap: space[4],
            height: control.md,
            paddingHorizontal: space[12],
            borderRadius: radius.pill,
            ...el().cardStyle,
            boxShadow: [...shadowSet().float],
            pointerEvents: "auto",
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="arrowDown" sm tone="ink" />
          <NextText variant="caption" tone="ink" weight={weight.strong}>
            {label()}
          </NextText>
        </View>
      </View>
    </If>
  );
}
