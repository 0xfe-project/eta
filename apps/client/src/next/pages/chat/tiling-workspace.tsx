import type { ConversationSummary } from "@eta/client-contracts";
import type { ScrollRef } from "nsh";
import type { ChatWidth } from "../../../shared/appearance-types";
import type { ChatFocusTarget } from "../../../shared/chat-decisions";
import type { TilingActivityMap } from "../../../shared/tiling-order";
import type { TileSpan } from "../../../shared/tiling-visibility";
import { cleanup, effect, signal, untracked, View } from "nsh";
import { paneWidth } from "../../../app/pane-width";
import { navigationFill } from "../../../desktop/material";
import { useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { canHover } from "../../../shared/pointer";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import {
  isConversationWorking,
  orderOpenTilingIds,
  reconcileTilingActivity,
  sortTilingGroups,
} from "../../../shared/tiling-order";
import { tileOnScreen } from "../../../shared/tiling-visibility";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextScroll, NextText } from "../../ui";
import { NextChatPage } from "./chat-page";

// design-value: 44px top groups bar height matches NextChatHeader and NextRightSidebar tabbar
const groupsBarHeight = 44;
// design-value: tiling chat column widths harmonized with Appearance -> Chat content width
const tilingWidthByChatWidth: Record<ChatWidth, number> = {
  "extra-narrow": 480,
  compact: 520,
  standard: 560,
  wide: 680,
};
/** How long a column stays on screen before it counts as read (a scroll passing over it does not). */
const readDwellMs = 800;
// design-value: 7px status dot diameter matches sidebar host/group indicators
const statusDotSize = 7;
// design-value: 16px numeric pill badge height matching NextSidebar .num-badge
const badgeHeight = 16;

function GroupBarTab(props: {
  group: ConversationSummary;
  inStrip: boolean;
  focused: boolean;
  canClose: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();
  const hovered = signal(false);
  const working = () => isConversationWorking(props.group);
  const unread = () => props.group.unread;

  return (
    <View
      testID={`next-tiling-group-tab-${props.group.id}`}
      role="tab"
      focusable
      accessibilityLabel={props.group.name}
      accessibilityState={{ selected: props.focused }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={props.onSelect}
      hoverStyle={
        canHover && !props.focused
          ? { backgroundColor: c().selectedSoft }
          : undefined
      }
      activeStyle={{ opacity: opacity.hover }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        position: "relative",
        height: control.md,
        paddingHorizontal: space[8],
        gap: space[8],
        borderRadius: radius.md,
        flexShrink: 0,
        cursor: "pointer",
        backgroundColor: props.focused
          ? c().canvas
          : props.inStrip
            ? c().selectedSoft
            : "transparent",
        ...(props.focused ? el().cardStyle : {}),
      }}
    >
      <View
        style={{
          width: statusDotSize,
          height: statusDotSize,
          borderRadius: radius.pill,
          backgroundColor: working() ? c().blue : c().green,
          flexShrink: 0,
        }}
      />
      <NextText
        variant="small"
        tone={props.focused || props.inStrip ? "ink" : "mutedInk"}
        weight={props.focused ? weight.strong : weight.medium}
        lines={1}
      >
        {props.group.name}
      </NextText>
      <If when={unread() > 0}>
        <View
          style={{
            minWidth: badgeHeight,
            height: badgeHeight,
            paddingHorizontal: space[4],
            borderRadius: radius.pill,
            backgroundColor: c().warningFill,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <NextText
            variant="caption"
            tone="warningInk"
            weight={weight.strong}
            mono
            tabular
          >
            {String(unread())}
          </NextText>
        </View>
      </If>
      <If when={props.inStrip && props.canClose && hovered()}>
        <View
          testID={`next-tiling-group-close-${props.group.id}`}
          role="button"
          accessibilityLabel={text("closeTile")}
          onPress={() => {
            props.onClose();
          }}
          hoverStyle={{ backgroundColor: c().selected }}
          style={{
            width: space[16],
            height: space[16],
            borderRadius: radius.sm,
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="close" sm tone="muted" />
        </View>
      </If>
      <If when={props.focused}>
        <View
          style={{
            position: "absolute",
            left: space[8],
            right: space[8],
            bottom: 0,
            height: border.thick,
            borderRadius: radius.pill,
            backgroundColor: c().blue,
          }}
        />
      </If>
    </View>
  );
}

export interface NextTilingWorkspaceProps {
  selectedConversation: string;
  chatWidth: ChatWidth;
  dockedTaskId?: string;
  focusMessage?: ChatFocusTarget;
  onSelectConversation: (id: string) => void;
  onDockedTaskChange?: (taskId: string) => void;
  onNavigateCaptain: () => void;
  onNewConversation: () => void;
  onPending?: (focus?: string) => void;
  onOpenRoutines?: (target?: { routineId: string; runId?: string }) => void;
}

/**
 * Scrollable Tiling workspace:
 * - Top Groups Bar: displays all groups sorted by latest user message / agent reply completion,
 *   plus the existing New Group wizard trigger.
 * - Horizontal Scrollable Tiling Strip: tiles open group conversations side by side, each
 *   reusing `NextChatPage` with its own bound, smoothly collapsible right sidebar.
 */
export function NextTilingWorkspace(props: NextTilingWorkspaceProps) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();

  const activity = signal<TilingActivityMap>({});
  const openIds = signal<string[]>(
    props.selectedConversation ? [props.selectedConversation] : [],
  );
  const panelOpenById = signal<Record<string, boolean>>({});
  let initializedTiling = false;
  let stripRef: ScrollRef | undefined;

  const rawGroups = () =>
    host
      .conversations()
      .filter((item) => item.kind === "group" && !item.archived);

  // Reconcile user-sent / agent-completion activity timestamps whenever host conversations update.
  effect(() => {
    const list = rawGroups();
    const prev = untracked(() => activity());
    const next = reconcileTilingActivity(prev, list, Date.now());
    activity.set(next);
  });

  const sortedGroups = () => sortTilingGroups(rawGroups(), activity());

  // Keep selectedConversation open in the tiling strip and prune archived/deleted IDs.
  effect(() => {
    const groups = sortedGroups();
    const validIds = new Set(groups.map((g) => g.id));
    const currentOpen = untracked(() => openIds()).filter((id) =>
      validIds.has(id),
    );
    const selected = props.selectedConversation;
    let nextOpen = currentOpen;
    if (selected && validIds.has(selected) && !nextOpen.includes(selected)) {
      nextOpen = [...nextOpen, selected];
    }
    if (nextOpen.length === 0 && groups.length > 0) {
      nextOpen = groups.slice(0, 2).map((g) => g.id);
      initializedTiling = true;
      if (!selected) props.onSelectConversation(groups[0]!.id);
    } else if (
      !initializedTiling &&
      nextOpen.length === 1 &&
      groups.length > 1
    ) {
      initializedTiling = true;
      const neighbor = groups.find((g) => g.id !== nextOpen[0]);
      if (neighbor) nextOpen = [...nextOpen, neighbor.id];
    } else if (nextOpen.length > 0) {
      initializedTiling = true;
    }
    if (
      nextOpen.length !== currentOpen.length ||
      nextOpen.some((id, idx) => id !== currentOpen[idx])
    ) {
      openIds.set(nextOpen);
    }
  });

  const orderedOpenIds = () =>
    orderOpenTilingIds({
      openIds: openIds(),
      groups: rawGroups(),
      activity: activity(),
      focusedId: props.selectedConversation || undefined,
    });

  const isTilePanelOpen = (id: string) => {
    const stored = panelOpenById()[id];
    if (stored !== undefined) return stored;
    return id === props.selectedConversation;
  };

  function toggleTilePanel(id: string) {
    const current = isTilePanelOpen(id);
    panelOpenById.set({ ...panelOpenById(), [id]: !current });
  }

  const tileChatBaseWidth = () => tilingWidthByChatWidth[props.chatWidth];

  function scrollToTile(id: string) {
    const ids = orderedOpenIds();
    const index = ids.indexOf(id);
    if (index < 0 || !stripRef) return;
    let offset = 0;
    const panelW = paneWidth("nextPanel");
    const baseW = tileChatBaseWidth();
    for (let i = 0; i < index; i++) {
      const tileId = ids[i]!;
      offset += baseW + (isTilePanelOpen(tileId) ? panelW : 0) + space[8];
    }
    stripRef.scrollTo({ x: Math.max(0, offset), animated: true });
  }

  function selectGroup(id: string) {
    if (!openIds().includes(id)) {
      openIds.set([...openIds(), id]);
    }
    props.onSelectConversation(id);
    setTimeout(scrollToTile, 0, id);
  }

  function closeTile(id: string) {
    const current = openIds();
    if (current.length <= 1) return;
    const next = current.filter((item) => item !== id);
    openIds.set(next);
    if (props.selectedConversation === id && next[0]) {
      props.onSelectConversation(next[0]);
    }
  }

  // A column moves its read mark only after staying mostly on screen for a moment: one off to the
  // side, half cut off at the edge, or one a scroll only passes over keeps its unread.
  const stripView = signal<TileSpan>({ x: 0, width: 0 });
  const tileSpans = signal<Record<string, TileSpan>>({});
  const settled = signal<Record<string, boolean>>({});
  const settleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const onScreen = (id: string) => tileOnScreen(tileSpans()[id], stripView());
  effect(() => {
    const ids = orderedOpenIds();
    const before = untracked(settled);
    const next: Record<string, boolean> = {};
    for (const id of ids) {
      if (onScreen(id)) {
        next[id] = before[id] ?? false;
        if (!next[id] && !settleTimers.has(id)) {
          settleTimers.set(
            id,
            setTimeout(() => {
              settleTimers.delete(id);
              if (untracked(() => onScreen(id))) {
                settled.set({ ...untracked(settled), [id]: true });
              }
            }, readDwellMs),
          );
        }
      } else {
        clearTimeout(settleTimers.get(id));
        settleTimers.delete(id);
      }
    }
    const changed =
      Object.keys(next).length !== Object.keys(before).length ||
      Object.entries(next).some(([id, value]) => before[id] !== value);
    if (changed) settled.set(next);
  });
  cleanup(() => {
    for (const timer of settleTimers.values()) clearTimeout(timer);
  });

  return (
    <View
      testID="next-tiling-workspace"
      style={{
        ...grow,
        minWidth: 0,
        minHeight: 0,
        backgroundColor: c().canvas,
      }}
    >
      {/* Top Groups Bar (group tabs only; Groups & Chats nav button stays in Left Sidebar) */}
      <View
        testID="next-tiling-groups-bar"
        style={{
          ...row,
          height: groupsBarHeight,
          flexShrink: 0,
          paddingHorizontal: space[12],
          gap: space[8],
          backgroundColor: navigationFill(el().recessed),
          borderBottomWidth: border.hair,
          borderColor: el().railBorder,
        }}
      >
        <NextScroll
          horizontal
          scrollbar={false}
          style={{ flex: 1, minWidth: 0 }}
          contentStyle={{ ...row, gap: space[4], paddingVertical: space[4] }}
        >
          <Each of={sortedGroups()} key={(g) => g.id}>
            {(group) => (
              <GroupBarTab
                group={group()}
                inStrip={openIds().includes(group().id)}
                focused={props.selectedConversation === group().id}
                canClose={openIds().length > 1}
                onSelect={() => selectGroup(group().id)}
                onClose={() => closeTile(group().id)}
              />
            )}
          </Each>
        </NextScroll>

        <View
          testID="next-tiling-new-group-btn"
          role="button"
          focusable
          accessibilityLabel={text("newGroup")}
          onPress={props.onNewConversation}
          hoverStyle={
            canHover ? { backgroundColor: el().cardHover } : undefined
          }
          activeStyle={{ opacity: opacity.hover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            height: control.md,
            paddingHorizontal: space[8],
            gap: space[4],
            borderRadius: radius.md,
            flexShrink: 0,
            cursor: "pointer",
            ...el().cardStyle,
          }}
        >
          <KubaiIcon name="plus" sm tone="ink" />
          <NextText variant="small" tone="ink" weight={weight.medium} lines={1}>
            {text("newGroup")}
          </NextText>
        </View>
      </View>

      {/* Horizontal Infinite Scrollable Tiling Strip */}
      <NextScroll
        ref={(node) => {
          stripRef = node ?? undefined;
        }}
        testID="next-tiling-strip"
        horizontal
        onLayout={({ bounds }) =>
          stripView.set({ ...untracked(stripView), width: bounds.size.width })
        }
        onScroll={(event) =>
          stripView.set({ x: event.offset.x, width: event.size.width })
        }
        style={{
          ...grow,
          minWidth: 0,
          minHeight: 0,
          backgroundColor: el().recessed,
        }}
        contentStyle={{
          ...row,
          alignItems: "stretch",
          flexGrow: 1,
          padding: space[8],
          gap: space[8],
        }}
      >
        <Each of={orderedOpenIds()} key={(id) => id}>
          {(tileId) => {
            const focused = () => props.selectedConversation === tileId();
            return (
              <View
                testID={`next-tiling-tile-${tileId()}`}
                onLayout={({ bounds }) => {
                  const span = { x: bounds.origin.x, width: bounds.size.width };
                  const known = untracked(tileSpans)[tileId()];
                  if (known?.x !== span.x || known.width !== span.width) {
                    tileSpans.set({
                      ...untracked(tileSpans),
                      [tileId()]: span,
                    });
                  }
                }}
                onPress={() => {
                  if (props.selectedConversation !== tileId()) {
                    props.onSelectConversation(tileId());
                  }
                }}
                style={{
                  ...row,
                  alignItems: "stretch",
                  flexShrink: 0,
                  minWidth: tileChatBaseWidth(),
                  height: "100%",
                  borderRadius: radius.lg,
                  overflow: "hidden",
                  backgroundColor: c().canvas,
                  borderWidth: border.hair,
                  borderColor: focused() ? c().strong : el().surfaceBorder,
                }}
              >
                <View
                  style={{
                    ...row,
                    alignItems: "stretch",
                    minWidth: tileChatBaseWidth(),
                    height: "100%",
                  }}
                >
                  <NextChatPage
                    conversationId={tileId()}
                    chatWidth={props.chatWidth}
                    dockedTaskId={focused() ? props.dockedTaskId : undefined}
                    focusMessage={focused() ? props.focusMessage : undefined}
                    tilingTile
                    tilingChatWidth={tileChatBaseWidth()}
                    readActive={settled()[tileId()] ?? false}
                    panelOpen={isTilePanelOpen(tileId())}
                    onTogglePanel={() => toggleTilePanel(tileId())}
                    onDockedTaskChange={
                      focused() ? props.onDockedTaskChange : undefined
                    }
                    onNavigateCaptain={props.onNavigateCaptain}
                    onNewConversation={props.onNewConversation}
                    onPending={props.onPending}
                    onOpenRoutines={props.onOpenRoutines}
                  />
                </View>
              </View>
            );
          }}
        </Each>
      </NextScroll>
    </View>
  );
}
