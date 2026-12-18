import type {
  BoardTaskDetail,
  BoardTaskView,
  TaskActivityView,
  TaskDependencyView,
  TaskRefView,
} from "@eta/client-contracts";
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
import {
  control,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText, TaskGlyph } from "../../ui";

// design-value: 4-line goal clamp at typeScale.small.prose (18px * 4 + 4px markdown spacing)
export const goalClampMaxHeight = 76;
// design-value: heuristic threshold for 4-line goal preview in narrow dock / detail pane
const goalLongCharThreshold = 180;
const goalLongLineThreshold = 4;
// design-value: fallback root-head height before onLayout reports exact height
const defaultRootHeadHeight = 140;
// design-value: calm 6px status indicator dot in review gate strip
const gateDotSize = 6;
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

export function isGoalLong(description: string): boolean {
  const trimmed = description.trim();
  if (!trimmed) return false;
  return (
    trimmed.length > goalLongCharThreshold ||
    trimmed.split("\n").length > goalLongLineThreshold
  );
}

export function goalPreviewText(
  description: string,
  expanded: boolean,
): string {
  if (expanded || !isGoalLong(description)) return description;
  const lines = description.split("\n");
  const byLines =
    lines.length > goalLongLineThreshold
      ? lines.slice(0, goalLongLineThreshold).join("\n")
      : description;
  if (byLines.length > goalLongCharThreshold) {
    return `${byLines.slice(0, goalLongCharThreshold)}…`;
  }
  return `${byLines}…`;
}

/**
 * Shared scroll-discipline controller for both `DockedTaskDetail` and `NextTaskDetailPane`:
 * - Tracks when the Root Head scrolls out of view (`condensed`) to reveal the top-bar title.
 * - Bottom-anchors active threads (`comments > 0`) on initial open.
 * - Holds scroll position on incoming updates when `awayFromBottom` is true and tracks `unseenCount`.
 */
export function createTaskThreadScroll(opts: {
  taskId: () => string;
  hasComments: () => boolean;
  activityCount: () => number;
}) {
  let scrollNode: ScrollRef | undefined;
  let rootHeadHeight = defaultRootHeadHeight;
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

  function onRootHeadLayout(event: { bounds: Bounds }) {
    const h = event.bounds.size.height;
    if (h > 0) rootHeadHeight = h;
  }

  function onScroll(event: ScrollEvent) {
    currentOffsetY = event.offset.y;
    viewportHeight = event.size.height;
    contentHeight = event.contentSize.height;
    const isCondensed = currentOffsetY > rootHeadHeight;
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
    onRootHeadLayout,
    onScroll,
    scrollToTop,
    jumpToLatest,
  };
}

/**
 * Single 28px (`control.md`) disclosure bar summarizing Parent, Subtasks, Dependencies,
 * and Artifacts so thread replies remain above the fold on initial open.
 */
export function TaskGraphContextStrip(props: {
  task: BoardTaskDetail;
  onSelectTask?: (taskId: string) => void;
  onPreviewArtifact?: (artifact: {
    id: string;
    title: string;
    version?: number;
  }) => void;
  testIDPrefix?: string;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const open = signal(false);

  const parentTask = (): TaskRefView | undefined => {
    const ancestors = props.task.ancestors;
    return ancestors?.length ? ancestors[ancestors.length - 1] : undefined;
  };
  const subtasks = (): readonly TaskRefView[] => props.task.children ?? [];
  const dependsOn = (): readonly TaskDependencyView[] =>
    props.task.dependsOn ?? [];
  const dependents = (): readonly TaskDependencyView[] =>
    props.task.dependents ?? [];
  const artifacts = () => props.task.artifacts ?? [];

  const totalDeps = () => dependsOn().length + dependents().length;
  const hasAny = () =>
    Boolean(parentTask()) ||
    subtasks().length > 0 ||
    totalDeps() > 0 ||
    artifacts().length > 0;

  const summaryText = () => {
    const parts: string[] = [];
    const parent = parentTask();
    if (parent) {
      parts.push(uiText("graphParent", { number: parent.number }));
    }
    const subs = subtasks();
    if (subs.length > 0) {
      const done = subs.filter((s) => s.status === "done").length;
      parts.push(uiText("graphSubtasks", { done, total: subs.length }));
    }
    const deps = totalDeps();
    if (deps > 0) {
      parts.push(uiText("graphDeps", { count: deps }));
    }
    const arts = artifacts().length;
    if (arts > 0) {
      parts.push(uiText("graphArtifacts", { count: arts }));
    }
    return parts.join(" · ");
  };

  const prefix = () => props.testIDPrefix ?? "next-task-graph";

  return (
    <If when={hasAny()}>
      <View testID={`${prefix()}-strip`} style={{ gap: space[4] }}>
        <View
          testID={`${prefix()}-toggle`}
          role="button"
          accessibilityLabel={summaryText()}
          accessibilityState={{ expanded: open() }}
          onPress={() => open.set(!open())}
          hoverStyle={{ backgroundColor: c().selectedSoft }}
          focusVisibleStyle={focusRing(c(), "inset")}
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            height: control.md,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            ...el().surfaceStyle,
            cursor: "pointer",
          }}
        >
          <NextText
            variant="caption"
            tone="mutedInk"
            weight={weight.medium}
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {summaryText()}
          </NextText>
          <KubaiIcon
            name={open() ? "down" : "right"}
            sm
            tone={open() ? "ink" : "muted"}
          />
        </View>

        <If when={open()}>
          <View
            testID={`${prefix()}-drawer`}
            style={{
              ...el().surfaceStyle,
              borderRadius: radius.md,
              padding: space[4],
              gap: space[2],
            }}
          >
            <If when={parentTask()}>
              {(parent) => (
                <View
                  testID={`${prefix()}-parent-${parent().taskId}`}
                  role="button"
                  accessibilityLabel={`#${parent().number} ${parent().title}`}
                  onPress={() => props.onSelectTask?.(parent().taskId)}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    cursor: props.onSelectTask ? "pointer" : "default",
                  }}
                >
                  <TaskGlyph status={parent().status} />
                  <NextText variant="caption" tone="faint" mono>
                    {`#${parent().number}`}
                  </NextText>
                  <NextText variant="caption" lines={1} style={{ flex: 1 }}>
                    {parent().title}
                  </NextText>
                  <KubaiIcon name="right" sm tone="faint" />
                </View>
              )}
            </If>

            <Each of={subtasks()} key={(ch) => ch.taskId}>
              {(ch) => (
                <View
                  testID={`${prefix()}-subtask-${ch().taskId}`}
                  role="button"
                  accessibilityLabel={`#${ch().number} ${ch().title}`}
                  onPress={() => props.onSelectTask?.(ch().taskId)}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    cursor: props.onSelectTask ? "pointer" : "default",
                  }}
                >
                  <TaskGlyph status={ch().status} />
                  <NextText variant="caption" tone="faint" mono>
                    {`#${ch().number}`}
                  </NextText>
                  <NextText variant="caption" lines={1} style={{ flex: 1 }}>
                    {ch().title}
                  </NextText>
                  <KubaiIcon name="right" sm tone="faint" />
                </View>
              )}
            </Each>

            <Each
              of={[...dependsOn(), ...dependents()]}
              key={(edge) => edge.taskId}
            >
              {(edge) => (
                <View
                  testID={`${prefix()}-edge-${edge().taskId}`}
                  role="button"
                  accessibilityLabel={`#${edge().number} ${edge().title}`}
                  onPress={() => props.onSelectTask?.(edge().taskId)}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    cursor: props.onSelectTask ? "pointer" : "default",
                  }}
                >
                  <TaskGlyph status={edge().status} />
                  <NextText variant="caption" tone="faint" mono>
                    {`#${edge().number}`}
                  </NextText>
                  <NextText variant="caption" lines={1} style={{ flex: 1 }}>
                    {edge().title}
                  </NextText>
                  <KubaiIcon name="right" sm tone="faint" />
                </View>
              )}
            </Each>

            <Each of={artifacts()} key={(art) => art.artifactId}>
              {(art) => (
                <View
                  testID={`${prefix()}-artifact-${art().artifactId}`}
                  role="button"
                  accessibilityLabel={art().title}
                  onPress={() =>
                    props.onPreviewArtifact?.({
                      id: art().artifactId,
                      title: art().title,
                      version: art().version,
                    })
                  }
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    cursor: props.onPreviewArtifact ? "pointer" : "default",
                  }}
                >
                  <KubaiIcon name="artifact" sm />
                  <NextText variant="caption" lines={1} style={{ flex: 1 }}>
                    {art().title}
                  </NextText>
                  <If when={art().version !== undefined}>
                    <NextText variant="caption" tone="blue" mono>
                      {`v${art().version}`}
                    </NextText>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
    </If>
  );
}

/**
 * 32px (`control.lg`) `in_review` Gate Strip pinned in Region C directly above the composer
 * in both `DockedTaskDetail` and `NextTaskDetailPane`.
 */
export function TaskReviewGateStrip(props: {
  onReturn: () => void;
  onApprove: () => void;
  testID?: string;
  returnTestID?: string;
  approveTestID?: string;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const shadowSet = () => nextShadowFor(c());

  return (
    <View
      testID={props.testID ?? "next-task-review-gate"}
      style={{
        ...row,
        justifyContent: "space-between",
        gap: space[8],
        flexWrap: "wrap",
        minHeight: control.lg,
        paddingVertical: space[4],
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        ...el().cardStyle,
        flexShrink: 0,
      }}
    >
      <View style={{ ...row, gap: space[4], minWidth: 0 }}>
        <View
          style={{
            width: gateDotSize,
            height: gateDotSize,
            borderRadius: radius.pill,
            backgroundColor: c().warning,
            flexShrink: 0,
          }}
        />
        <NextText variant="caption" tone="ink" weight={weight.medium} lines={1}>
          {uiText("awaitingYourReview")}
        </NextText>
      </View>
      <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
        <View
          testID={props.returnTestID}
          role="button"
          accessibilityLabel={uiText("sendBack")}
          onPress={props.onReturn}
          hoverStyle={{ backgroundColor: el().cardHover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            height: control.sm,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            ...el().cardStyle,
            cursor: "pointer",
          }}
        >
          <NextText variant="caption" weight={weight.medium}>
            {uiText("sendBack")}
          </NextText>
        </View>
        <View
          testID={props.approveTestID}
          role="button"
          accessibilityLabel={uiText("approveDone")}
          onPress={props.onApprove}
          hoverStyle={{ opacity: opacity.hover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            gap: space[4],
            height: control.sm,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: c().button,
            boxShadow: [...shadowSet().primary],
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="check" sm tone="buttonInk" />
          <NextText variant="caption" tone="buttonInk" weight={weight.strong}>
            {uiText("approveDone")}
          </NextText>
        </View>
      </View>
    </View>
  );
}

/**
 * Floating 28px (`control.md`, `radius.pill`) `"↓ N 条新动态"` jump pill shown `space[8]`
 * above Region C when the user has scrolled up and new activity arrives.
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
