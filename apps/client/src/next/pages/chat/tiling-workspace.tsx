import type { ScrollRef } from "nsh";
import type { ChatWidth } from "../../../shared/appearance-types";
import type { ChatFocusTarget } from "../../../shared/chat-decisions";
import type { TileSpan } from "../../../shared/tiling-visibility";
import { cleanup, effect, signal, Storage, untracked, View } from "nsh";
import { paneWidth } from "../../../app/pane-width";
import { useHost } from "../../../services/host";
import { colors, grow, nextElevation, row } from "../../../shared/theme";
import { archivedTiles } from "../../../shared/tiling-archived";
import {
  captainTile,
  closeTile,
  openTile,
  parseStoredTiles,
  reconcileTiles,
  storedTilesKey,
  tileOrder,
} from "../../../shared/tiling-columns";
import { tileOnScreen } from "../../../shared/tiling-visibility";
import { border, radius, space } from "../../../shared/tokens";
import { NextScroll } from "../../ui";
import { NextChatPage } from "./chat-page";

// design-value: tiling chat column widths harmonized with Appearance -> Chat content width
const tilingWidthByChatWidth: Record<ChatWidth, number> = {
  "extra-narrow": 480,
  compact: 520,
  standard: 560,
  wide: 680,
};
/** How long a column stays on screen before it counts as read (a scroll passing over it does not). */
const readDwellMs = 800;

/** What the strip shows, for the left sidebar that serves as its tab bar. */
export interface TilingTiles {
  /** Whether Captain's column is open. */
  captainOpen: boolean;
  /** Whether Captain's column holds the focus (the selected group's column does otherwise). */
  captainFocused: boolean;
}

export interface NextTilingWorkspaceProps {
  selectedConversation: string;
  chatWidth: ChatWidth;
  dockedTaskId?: string;
  focusMessage?: ChatFocusTarget;
  /** Captain's conversation, once known: its column shows from then on. */
  captainId?: string;
  captainProblem?: unknown;
  onRetryCaptain?: () => void;
  /**
   * Set when Captain is asked for (also before the strip is shown): the strip opens Captain's
   * column, or scrolls back to it, focuses it, and calls `onCaptainShown`.
   */
  captainWanted: boolean;
  onCaptainShown: () => void;
  /** Bumped on every group pick made outside the strip, to bring that group's column into view. */
  selectRequest: number;
  onSelectConversation: (id: string) => void;
  onTilesChange?: (tiles: TilingTiles) => void;
  onDockedTaskChange?: (taskId: string) => void;
  onNewConversation: () => void;
  onPending?: (focus?: string) => void;
  onOpenRoutines?: (target?: { routineId: string; runId?: string }) => void;
}

/**
 * Scrollable Tiling workspace: open conversations side by side in a horizontal strip, each
 * reusing `NextChatPage` with its own collapsible right sidebar. The left sidebar is the strip's
 * tab bar: picking a group (or Captain) there opens its column at the end, or scrolls to it when
 * it is open. Columns keep the place they were opened at, close from their header, and are kept
 * per host across reloads.
 */
export function NextTilingWorkspace(props: NextTilingWorkspaceProps) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());

  const openIds = signal<string[]>(
    props.selectedConversation ? [props.selectedConversation] : [],
  );
  const captainFocused = signal(false);
  const panelOpenById = signal<Record<string, boolean>>({});
  let started = false;
  let stripRef: ScrollRef | undefined;

  /** Archived groups picked while tiling: they join the strip like live ones. */
  const archivedOpen = signal<string[]>([]);
  const groups = () =>
    host
      .conversations()
      .filter(
        (item) =>
          item.kind === "group" &&
          (!item.archived || archivedOpen().includes(item.id)),
      );

  // An archived group picked while tiling (from the quick switcher, a notification or a link) gets
  // a column, which shows the chat page's Archived bar with Unarchive. It leaves when its column
  // closes; unarchived, it is a live group like any other.
  let lastSelected = "";
  effect(() => {
    const selected = props.selectedConversation;
    const archived = host
      .conversations()
      .filter((item) => item.kind === "group" && item.archived)
      .map((item) => item.id);
    const picked = selected !== lastSelected ? selected : undefined;
    lastSelected = selected;
    const before = untracked(archivedOpen);
    const next = archivedTiles({ allowed: before, archived, picked });
    if (
      next.length !== before.length ||
      next.some((id, index) => id !== before[index])
    ) {
      archivedOpen.set(next);
    }
  });

  // The open columns are kept per host; nothing is written until the kept ones are read back.
  const tilesKey = () => storedTilesKey(host.address()?.origin);
  const restored = signal<string[] | undefined>(undefined);
  const restoreDone = signal(false);
  effect(() => {
    const key = tilesKey();
    untracked(() => restoreDone.set(false));
    void Storage.getItem(key)
      .then((raw) => {
        if (untracked(tilesKey) === key) restored.set(parseStoredTiles(raw));
      })
      .catch(() => {})
      .finally(() => {
        if (untracked(tilesKey) === key) restoreDone.set(true);
      });
  });

  // Close the columns of groups that are gone or archived, and keep the selected group open.
  effect(() => {
    const list = groups();
    const pending = list.length > 0 ? restored() : undefined;
    const result = reconcileTiles({
      open: untracked(openIds),
      groups: list,
      selected: props.selectedConversation,
      started,
      restored: pending,
    });
    if (pending) restored.set(undefined);
    started = result.started;
    const before = untracked(openIds);
    if (
      result.open.length !== before.length ||
      result.open.some((id, index) => id !== before[index])
    ) {
      openIds.set(result.open);
    }
    if (result.select) props.onSelectConversation(result.select);
  });

  effect(() => {
    const ids = openIds();
    if (!restoreDone() || restored() || ids.length === 0) return;
    void Storage.setItem(untracked(tilesKey), JSON.stringify(ids)).catch(
      () => {},
    );
  });

  const captainOpen = () => openIds().includes(captainTile);
  const captainShown = () => Boolean(props.captainId) && captainOpen();
  const tileIds = () => tileOrder(openIds(), props.captainId);
  const focusedId = () =>
    captainFocused() && captainShown()
      ? props.captainId!
      : props.selectedConversation;
  /** The id a column has in the open list: Captain's place for Captain's conversation. */
  const slotOf = (tileId: string) =>
    tileId === props.captainId ? captainTile : tileId;

  effect(() => {
    if (!captainOpen()) captainFocused.set(false);
  });

  effect(() =>
    props.onTilesChange?.({
      captainOpen: captainOpen(),
      captainFocused: captainFocused() && captainShown(),
    }),
  );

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

  /** Each tile's laid-out width (its border and an open panel included); none: not laid out yet. */
  const tileWidths: Record<string, number> = {};

  function scrollToTile(id: string) {
    const ids = tileIds();
    const index = ids.indexOf(id);
    if (index < 0 || !stripRef) return;
    let offset = 0;
    const panelW = paneWidth("nextPanel");
    const baseW = tileChatBaseWidth();
    for (let i = 0; i < index; i++) {
      const tileId = ids[i]!;
      // The laid-out width, so the scroll lands on the tile's edge; the estimate (which leaves
      // out the borders) only before a tile has been laid out.
      const width =
        tileWidths[tileId] ?? baseW + (isTilePanelOpen(tileId) ? panelW : 0);
      offset += width + space[8];
    }
    stripRef.scrollTo({ x: Math.max(0, offset), animated: true });
  }

  /** A column (by its place in the open list) to scroll to once it has been laid out. */
  let pendingReveal: string | undefined;

  /** Brings a column into view: now when it is laid out, else as soon as it is. */
  function revealTile(slot: string) {
    const tileId = slot === captainTile ? props.captainId : slot;
    if (tileId && tileWidths[tileId] !== undefined) {
      pendingReveal = undefined;
      setTimeout(scrollToTile, 0, tileId);
    } else {
      pendingReveal = slot;
    }
  }

  // Coming back to the strip (or reloading) shows the focused column once the open ones are back.
  let revealedOnce = false;
  effect(() => {
    if (revealedOnce || !restoreDone() || restored()) return;
    const id = focusedId();
    if (!id || !tileIds().includes(id)) return;
    revealedOnce = true;
    untracked(() => revealTile(slotOf(id)));
  });

  function showCaptain() {
    openIds.set(openTile(openIds(), captainTile));
    captainFocused.set(true);
    revealTile(captainTile);
  }

  effect(() => {
    if (!props.captainWanted) return;
    untracked(() => {
      showCaptain();
      props.onCaptainShown();
    });
  });

  let lastSelectRequest = props.selectRequest;
  effect(() => {
    const request = props.selectRequest;
    if (request === lastSelectRequest) return;
    lastSelectRequest = request;
    untracked(() => {
      captainFocused.set(false);
      if (props.selectedConversation) revealTile(props.selectedConversation);
    });
  });

  function closeColumn(slot: string) {
    const result = closeTile(openIds(), slot);
    if (!result) return;
    openIds.set(result.open);
    if (untracked(archivedOpen).includes(slot)) {
      archivedOpen.set(untracked(archivedOpen).filter((id) => id !== slot));
    }
    const tileId = slot === captainTile ? props.captainId : slot;
    if (tileId) delete tileWidths[tileId];
    if (slot === captainTile) {
      captainFocused.set(false);
      return;
    }
    if (props.selectedConversation === slot && result.next) {
      props.onSelectConversation(result.next);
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
    const ids = tileIds();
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
        <Each of={tileIds()} key={(id) => id}>
          {(tileId) => {
            const isCaptain = () => tileId() === props.captainId;
            const focused = () => focusedId() === tileId();
            /** The selected group's column: the one a docked task or a jump target opens in. */
            const selected = () =>
              !isCaptain() && tileId() === props.selectedConversation;
            const canClose = () =>
              closeTile(openIds(), slotOf(tileId())) !== undefined;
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
                  tileWidths[tileId()] = bounds.size.width;
                  if (pendingReveal === slotOf(tileId())) {
                    pendingReveal = undefined;
                    setTimeout(scrollToTile, 0, tileId());
                  }
                }}
                onPress={() => {
                  if (isCaptain()) {
                    captainFocused.set(true);
                    return;
                  }
                  captainFocused.set(false);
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
                    captainMode={isCaptain()}
                    captainProblem={
                      isCaptain() ? props.captainProblem : undefined
                    }
                    onRetryCaptain={props.onRetryCaptain}
                    dockedTaskId={selected() ? props.dockedTaskId : undefined}
                    focusMessage={selected() ? props.focusMessage : undefined}
                    tilingTile
                    tilingChatWidth={tileChatBaseWidth()}
                    readActive={settled()[tileId()] ?? false}
                    panelOpen={isTilePanelOpen(tileId())}
                    onTogglePanel={() => toggleTilePanel(tileId())}
                    onCloseTile={
                      canClose()
                        ? () => closeColumn(slotOf(tileId()))
                        : undefined
                    }
                    onDockedTaskChange={
                      selected() ? props.onDockedTaskChange : undefined
                    }
                    onNavigateCaptain={showCaptain}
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
