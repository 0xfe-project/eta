import type { Bounds, Motion, ScrollRef } from "nsh";
import type { ChatWidth } from "../../../shared/appearance-types";
import type { ChatFocusTarget } from "../../../shared/chat-decisions";
import type { TileSize } from "../../../shared/tiling-columns";
import type { TileSpan } from "../../../shared/tiling-visibility";
import type { TileDragHandlers } from "./chat-header";
import type { TilePlace } from "./tile-place-controls";
import {
  cleanup,
  createMotion,
  effect,
  reduceMotion,
  signal,
  Storage,
  untracked,
  View,
  windowSize,
} from "nsh";
import { paneWidth } from "../../../app/pane-width";
import { PaneHandle } from "../../../app/split-pane";
import { useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { easing, motion } from "../../../shared/motion";
import { canHover } from "../../../shared/pointer";
import { colors, fill, grow, nextElevation, row } from "../../../shared/theme";
import { archivedTiles } from "../../../shared/tiling-archived";
import {
  captainTile,
  clampTileChatWidth,
  closeTile,
  draggedTilePlace,
  moveTile,
  openTile,
  parseStoredTiles,
  parseStoredTileSizes,
  phoneTileAt,
  phoneTileWidth,
  reconcileTiles,
  resizeTilePanel,
  storedTileSizesKey,
  storedTilesKey,
  tileChatLimits,
  tileDragGeometry,
  tileOrder,
  tilePanelMax,
} from "../../../shared/tiling-columns";
import { tileOnScreen } from "../../../shared/tiling-visibility";
import { border, layer, radius, space } from "../../../shared/tokens";
import { NextScroll } from "../../ui";
import { NextChatHeader } from "./chat-header";
import { NextChatPage } from "./chat-page";

// design-value: tiling chat column widths harmonized with Appearance -> Chat content width
const tilingWidthByChatWidth: Record<ChatWidth, number> = {
  "extra-narrow": 480,
  compact: 520,
  standard: 560,
  wide: 680,
};
/** How much of the next column shows at a phone's edge, so the reader sees there is one to swipe to. */
const phonePeek = space[16];
/** How long a column stays on screen before it counts as read (a scroll passing over it does not). */
const readDwellMs = 800;
/** A closing column shrinks and fades over this long, and leaves once it has. */
const closeMs = motion.pageOut;
/** Column widths are written once the reader has stopped dragging, not at every point of it. */
const sizesSaveDelayMs = 250;
/** How long after a column's last width change its scroll indicator may show again. */
const resizeSettleMs = 200;
/** A column dragged along the strip takes this long to reach its place, and so does each one stepping out of its way. */
const dragGlideMs = 180;
/** A drag held this close to either edge of the strip scrolls it, faster the deeper it is in, by up to `dragScrollStep` a frame. */
const dragScrollEdge = 96;
const dragScrollStep = 22;
/** A dragged column is drawn a little smaller: lifted off the strip. */
const dragLiftScale = 0.98;

/** A column dragged along the strip by its title, until it has reached the place it was let go at. */
interface TileDrag {
  /** The column, by its tile. */
  id: string;
  /** How far it is drawn from where it is laid out. */
  dx: number;
  /** Where it lands: its place among the other columns. */
  place: number;
  /** Let go: it glides to its place, and the order changes once it has. */
  settling: boolean;
  /** Where it is laid out in the strip: the slot is drawn there. */
  frame?: Bounds;
}

/** What the strip shows, for the left sidebar that serves as its tab bar. */
export interface TilingTiles {
  /** Whether Captain's column is open. */
  captainOpen: boolean;
  /** Whether Captain's column holds the focus (the selected group's column does otherwise). */
  captainFocused: boolean;
  /** Whether no column is open (one on its way out is not): nothing is selected then. */
  empty: boolean;
}

export interface NextTilingWorkspaceProps {
  selectedConversation: string;
  chatWidth: ChatWidth;
  /** A phone's strip: a column a screen, the one swiped to taking the focus. */
  phone?: boolean;
  /** A phone's way back to the list of groups: from a column's header, and once the last column has closed. */
  onBack?: () => void;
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
 * it is open. Columns keep the place they were opened at (the reader drags one by its title to
 * move it), close from their header, and are kept per host across reloads with the widths they
 * were dragged to: the edge between two columns resizes the one on its left, and a panel's edge
 * moves the line between the panel and the chat inside its column, the column keeping its width.
 *
 * On a phone the list of groups is the tab bar, and the strip is swiped a column at a time: each is
 * a screen wide but for the next one's edge, and the one in view has the focus. A title does not
 * drag its column there and no edge resizes one (both would take the swipe); the menu moves it.
 */
export function NextTilingWorkspace(props: NextTilingWorkspaceProps) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();

  const openIds = signal<string[]>(
    props.selectedConversation ? [props.selectedConversation] : [],
  );
  const captainFocused = signal(false);
  /** A column's right panel shows once the reader opens it, and then as they left it. */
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

  // The widths the columns were dragged to are kept per host too; one dragged before storage
  // answered is newer than what storage held.
  const sizes = signal<Record<string, TileSize>>({});
  const sizesDone = signal(false);
  const sizesKey = () => storedTileSizesKey(host.address()?.origin);
  effect(() => {
    const key = sizesKey();
    untracked(() => {
      sizes.set({});
      sizesDone.set(false);
    });
    void Storage.getItem(key)
      .then((raw) => {
        if (untracked(sizesKey) !== key) return;
        sizes.set({
          ...(parseStoredTileSizes(raw) ?? {}),
          ...untracked(sizes),
        });
      })
      .catch(() => {})
      .finally(() => {
        if (untracked(sizesKey) === key) sizesDone.set(true);
      });
  });
  let sizesTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => {
    if (sizesTimer !== undefined) clearTimeout(sizesTimer);
  });
  effect(() => {
    const current = sizes();
    if (!sizesDone()) return;
    if (sizesTimer !== undefined) clearTimeout(sizesTimer);
    sizesTimer = setTimeout(() => {
      sizesTimer = undefined;
      void Storage.setItem(untracked(sizesKey), JSON.stringify(current)).catch(
        () => {},
      );
    }, sizesSaveDelayMs);
  });

  // A column on its way out (see `closeColumn`) is still in the open list until it has gone.
  const closing = signal<Record<string, { from: number; progress: number }>>(
    {},
  );
  /** The columns still in the strip: the open ones but those on their way out. */
  const liveIds = () => {
    const gone = closing();
    return openIds().filter((id) => gone[id] === undefined);
  };

  // Close the columns of groups that are gone or archived, and keep the selected group open, unless
  // Captain holds the focus (the shell keeps a group selected while Captain's column alone is the
  // strip; a group picked takes the focus, and opens then). A strip with no group column yet is
  // filled once the kept columns are read back, and only if it never was.
  effect(() => {
    const list = groups();
    const settled = restoreDone();
    const focused = captainFocused();
    const pending = list.length > 0 ? restored() : undefined;
    const result = reconcileTiles({
      open: untracked(openIds),
      groups: list,
      selected: focused ? "" : props.selectedConversation,
      started,
      settled,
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
    // Captain's column alone holds the focus: nothing else is there to hold it. (A column on its
    // way out is not there: closing Captain's own must not read as picked again.)
    const live = untracked(liveIds);
    if (!focused && live.length > 0 && live.every((id) => id === captainTile))
      captainFocused.set(true);
  });

  effect(() => {
    const ids = openIds();
    // A strip never filled yet is not kept as empty: it starts afresh next time.
    if (!restoreDone() || restored() || (ids.length === 0 && !started)) return;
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
      empty: liveIds().length === 0,
    }),
  );

  const isTilePanelOpen = (id: string) => panelOpenById()[id] ?? false;

  function toggleTilePanel(id: string) {
    panelOpenById.set({ ...panelOpenById(), [id]: !isTilePanelOpen(id) });
  }

  const tileChatBaseWidth = () => tilingWidthByChatWidth[props.chatWidth];
  /** What of the strip is in view: how far it is scrolled, and how wide it shows. */
  const stripView = signal<TileSpan>({ x: 0, width: 0 });

  /** A phone's column, its border included. */
  const phoneWidth = () =>
    phoneTileWidth({
      view: stripView().width || windowSize().width,
      columns: liveIds().length,
      gap: space[8],
      peek: phonePeek,
    });
  /** How far one phone column is from the next. */
  const phoneStep = () => phoneWidth() + space[8];
  /** A column's chat width: a phone's, else the one it was dragged to, else the appearance's. */
  const chatWidthOf = (id: string) =>
    props.phone
      ? phoneWidth() - 2 * border.hair
      : clampTileChatWidth(sizes()[id]?.chat ?? tileChatBaseWidth());
  /** A column's panel width: the one it was dragged to, else the device's right panel width. */
  const panelWidthOf = (id: string) =>
    sizes()[id]?.panel ?? paneWidth("nextPanel");

  function resizeChat(id: string, next: number) {
    sizes.set({ ...sizes(), [id]: { ...sizes()[id], chat: next } });
  }

  /** A panel's edge moved to `next`: the column keeps its width, so its chat gives what the panel takes. */
  function resizePanel(id: string, next: number) {
    sizes.set({
      ...sizes(),
      [id]: resizeTilePanel(chatWidthOf(id), panelWidthOf(id), next),
    });
  }

  /** Each tile's laid-out width (its border and an open panel included); none: not laid out yet. */
  const tileWidths: Record<string, number> = {};
  /** Each tile's laid-out frame in the strip, where its landing slot is drawn. */
  const tileFrames: Record<string, Bounds> = {};

  function scrollToTile(id: string) {
    if (props.phone) {
      // Among the columns that stay: one on its way out takes no room once it has gone.
      const at = tileOrder(liveIds(), props.captainId).indexOf(id);
      if (at >= 0) stripRef?.scrollTo({ x: at * phoneStep(), animated: true });
      return;
    }
    const ids = tileIds();
    const index = ids.indexOf(id);
    if (index < 0 || !stripRef) return;
    let offset = 0;
    for (let i = 0; i < index; i++) {
      const tileId = ids[i]!;
      // The laid-out width, so the scroll lands on the tile's edge; the estimate (which leaves
      // out the borders) only before a tile has been laid out.
      const width =
        tileWidths[tileId] ??
        chatWidthOf(tileId) +
          (isTilePanelOpen(tileId) ? panelWidthOf(tileId) : 0);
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

  // Once the kept columns are in (Captain's opens at the end of them).
  effect(() => {
    if (!props.captainWanted || !restoreDone()) return;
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
      if (props.selectedConversation) {
        // A column picked again while on its way out stays.
        stopClose(slotOf(props.selectedConversation));
        revealTile(props.selectedConversation);
      }
    });
  });

  // A column closes the way a drawer does: it shrinks to nothing and fades while the columns
  // after it slide over, and only then does it leave. No transition glides a width the engine
  // lays out, so the column is moved frame by frame along the curve every exit takes.
  const closeFrames = new Map<string, number>();
  const closeEase = easing(motion.close);
  cleanup(() => {
    for (const frame of closeFrames.values()) cancelAnimationFrame(frame);
  });

  /** A column on its way out that is wanted again: it stays, where it was. */
  function stopClose(slot: string) {
    const frame = closeFrames.get(slot);
    if (frame !== undefined) cancelAnimationFrame(frame);
    closeFrames.delete(slot);
    if (closing()[slot] === undefined) return;
    const { [slot]: _, ...rest } = closing();
    closing.set(rest);
  }

  function removeColumn(slot: string) {
    // Out of the open list first, then of the ones on their way out: in between it would count as
    // open again for a moment (`liveIds`), and an emptied strip would look filled for an instant.
    openIds.set(openIds().filter((id) => id !== slot));
    stopClose(slot);
    if (untracked(archivedOpen).includes(slot)) {
      archivedOpen.set(untracked(archivedOpen).filter((id) => id !== slot));
    }
    const tileId = slot === captainTile ? props.captainId : slot;
    if (tileId) {
      delete tileWidths[tileId];
      delete tileFrames[tileId];
    }
  }

  function closeColumn(slot: string) {
    const result = closeTile(liveIds(), slot);
    if (!result) return;
    // The focus leaves at once, so the reader sees where it went while the column is still fading.
    if (result.open.length === 0) {
      // The last column: nothing is left to focus or to select. Told before the selection goes, so
      // that the shell (which keeps a group selected whenever one is left to show) lets it go.
      captainFocused.set(false);
      props.onTilesChange?.({
        captainOpen: false,
        captainFocused: false,
        empty: true,
      });
      props.onSelectConversation("");
    } else if (slot === captainTile) captainFocused.set(false);
    else if (result.next) {
      if (props.selectedConversation === slot)
        props.onSelectConversation(result.next);
    } else {
      // The last group column: Captain's column, all that is left, takes the focus. The group stays
      // the shell's selection, and opens nothing while Captain holds the focus.
      captainFocused.set(true);
    }
    // A phone shows one column: the one that has the focus now.
    if (props.phone && result.open.length > 0)
      setTimeout(() => revealTile(slotOf(focusedId())), 0);
    const tileId = slot === captainTile ? props.captainId : slot;
    const from = tileId ? tileWidths[tileId] : undefined;
    if (reduceMotion() || from === undefined) {
      removeColumn(slot);
      return;
    }
    const glide = (now: number, start?: number) => {
      if (untracked(closing)[slot]?.from !== from) return;
      const begun = start ?? now;
      const progress = Math.min(1, (now - begun) / closeMs);
      closing.set({ ...untracked(closing), [slot]: { from, progress } });
      if (progress < 1) {
        closeFrames.set(
          slot,
          requestAnimationFrame((time) => glide(time, begun)),
        );
        return;
      }
      // Picked again on its way out: it stays. (The last group column closed stays the selection
      // while Captain holds the focus: that is no pick, and a pick takes the focus from Captain.)
      if (
        (!captainFocused() && props.selectedConversation === slot) ||
        (slot === captainTile && captainFocused())
      ) {
        stopClose(slot);
        return;
      }
      removeColumn(slot);
    };
    closing.set({ ...untracked(closing), [slot]: { from, progress: 0 } });
    closeFrames.set(
      slot,
      requestAnimationFrame((now) => glide(now)),
    );
  }

  // A column is dragged along the strip by its title. It lifts off the strip and follows the
  // pointer while each one it crosses steps a column's width and a gap out of its way, a slot
  // showing where it lands; let go, it glides into the slot, and the order changes once it has,
  // so nothing jumps. The column menu moves a column the same way, without the drag.
  const drag = signal<TileDrag | undefined>(undefined);
  /** Each column's slide along the strip, drawn from where the column is laid out. */
  const slides = new Map<string, Motion>();
  /** The slot a moving column lands in: drawn over its laid-out frame, slid to where it lands. */
  const slot = createMotion();
  /** How far each column was last drawn aside for the moving one. */
  const shifts = new Map<string, number>();
  let dragPointerDx = 0;
  let dragPointerX = 0;
  /** The strip's visible span on the page, measured when a drag begins. */
  let dragPage = { x: 0, width: 0 };
  let dragScrollStart = 0;
  let dragScrollFrame: number | undefined;
  cleanup(() => {
    if (dragScrollFrame !== undefined) cancelAnimationFrame(dragScrollFrame);
    slot.stop();
  });

  /** A column's press: one on its way out stays, and the column takes the focus. */
  function focusTile(tileId: string) {
    stopClose(slotOf(tileId));
    if (slotOf(tileId) === captainTile) {
      captainFocused.set(true);
      return;
    }
    captainFocused.set(false);
    if (props.selectedConversation !== tileId)
      props.onSelectConversation(tileId);
  }

  /** A phone's strip came to rest: the column it shows takes the focus. */
  function focusShown(x: number) {
    // One moving, or on its way out, brings its own column into view.
    if (!props.phone || drag() || Object.keys(closing()).length > 0) return;
    const ids = tileIds();
    const id = ids[phoneTileAt(x, phoneStep(), ids.length)];
    if (id && id !== focusedId()) focusTile(id);
  }

  // A phone left with no column (the last one closed, its group archived) has nothing to show and
  // no header to go back from: back to the list.
  let filled = false;
  effect(() => {
    const count = liveIds().length;
    if (count > 0) filled = true;
    else if (filled) {
      filled = false;
      if (props.phone) untracked(() => props.onBack?.());
    }
  });

  /** A phone loads a column's chat once it is next to the one in view, and keeps it from then on (what is typed in it too). */
  const loaded = signal<Record<string, boolean>>({});
  effect(() => {
    if (!props.phone) return;
    const ids = tileIds();
    const at = ids.indexOf(focusedId());
    const near = ids.filter((_, index) => Math.abs(index - at) <= 1);
    const before = untracked(loaded);
    if (near.every((id) => before[id])) return;
    loaded.set({
      ...before,
      ...Object.fromEntries(near.map((id) => [id, true])),
    });
  });

  /** Each column's laid-out width (its border and an open panel included), in the strip's order. */
  const laidOutWidths = (ids: readonly string[]) =>
    ids.map(
      (id) =>
        tileWidths[id] ??
        chatWidthOf(id) + (isTilePanelOpen(id) ? panelWidthOf(id) : 0),
    );

  /** Draws a column `shift` points from where it is laid out, gliding there unless motion is reduced. */
  function glide(motion_: Motion | undefined, shift: number) {
    if (!motion_) return;
    motion_.stop();
    if (reduceMotion()) motion_.translateX.set(shift);
    else
      void motion_.play({
        keyframes: { translateX: [shift] },
        duration: dragGlideMs,
        easing: motion.open,
      });
  }

  /** The strip's drawing with column `id` landing at `place` (its place among the others): the ones it crosses step aside, and the slot goes to where it lands. */
  function drawLanding(id: string, from: number, place: number) {
    const ids = tileIds();
    const geometry = tileDragGeometry({
      from,
      to: place,
      widths: laidOutWidths(ids),
      gap: space[8],
    });
    ids.forEach((other, index) => {
      if (other === id) return;
      const shift = geometry.shifts[index] ?? 0;
      if (shifts.get(other) === shift) return;
      shifts.set(other, shift);
      glide(slides.get(other), shift);
    });
    glide(slot, geometry.landing);
  }

  /** Draws the drag of `id`, the pointer having carried its title `pointerDx` points. */
  function drawTileDrag(id: string, pointerDx: number) {
    const ids = tileIds();
    const from = ids.indexOf(id);
    if (from < 0) return;
    const widths = laidOutWidths(ids);
    const landingAt = (place: number) =>
      tileDragGeometry({ from, to: place, widths, gap: space[8] }).landing;
    // The strip may have scrolled under the drag (a pointer held at its edge): the column stays
    // under the pointer.
    const carried = pointerDx + untracked(stripView).x - dragScrollStart;
    const place = draggedTilePlace({
      from,
      dx: carried,
      widths,
      gap: space[8],
    });
    // Drawn no further than where it lands: it is not carried past the columns at either end.
    const dx = Math.max(
      landingAt(0),
      Math.min(landingAt(ids.length - 1), carried),
    );
    slides.get(id)?.translateX.set(dx);
    drawTileMove(id, place);
  }

  /**
   * Draws column `id` landing at `index` in the strip (a drag's place, a menu's choice): the
   * ones it crosses step aside, and the slot goes to where it lands.
   */
  function drawTileMove(id: string, index: number) {
    const ids = tileIds();
    const from = ids.indexOf(id);
    const current = untracked(drag);
    if (from < 0 || !current || current.id !== id || current.settling) return;
    const place = Math.max(0, Math.min(ids.length - 1, index));
    if (current.place !== place) drawLanding(id, from, place);
    drag.set({ ...current, place });
  }

  /** The open columns in the order the strip shows them (`moved`); a column it does not show keeps its place. */
  function reorderOpen(moved: readonly string[]) {
    const slots = moved.map(slotOf);
    const shown = new Set(slots);
    let next = 0;
    openIds.set(
      untracked(openIds).map((slot_) =>
        shown.has(slot_) ? slots[next++]! : slot_,
      ),
    );
  }

  /** Puts a moving column where it was drawn: the order changes now, and every column is drawn where it is laid out. */
  function landTileDrag() {
    const current = untracked(drag);
    if (!current) return;
    const ids = tileIds();
    const moved = moveTile(ids, ids.indexOf(current.id), current.place);
    if (moved.some((id, index) => id !== ids[index])) reorderOpen(moved);
    drag.set(undefined);
    shifts.clear();
    for (const slide of slides.values()) {
      slide.stop();
      slide.translateX.set(0);
      slide.scale.set(1);
    }
  }

  /**
   * A column leaves its place, dragged by its title or moved from its menu: lifted, with the
   * slot under it where it lays now. `false` when it cannot move (alone, or on its way out).
   */
  function beginTileMove(id: string): boolean {
    // One let go a moment ago is put in its place now, so this move starts from the laid-out strip.
    landTileDrag();
    const ids = tileIds();
    if (ids.length < 2 || untracked(closing)[slotOf(id)] !== undefined)
      return false;
    focusTile(id);
    shifts.clear();
    drag.set({
      id,
      dx: 0,
      place: ids.indexOf(id),
      settling: false,
      frame: tileFrames[id],
    });
    // The slot is under the column where it lays now: let go at once, that is where it lands.
    slot.translateX.set(0);
    if (reduceMotion()) slot.opacity.set(1);
    else {
      slot.opacity.set(0);
      void slot.play({
        keyframes: { opacity: [1] },
        duration: motion.avatarSettle,
        easing: motion.open,
      });
    }
    // Lifted: a little smaller, over the others, in a floating shadow (the tile draws that).
    const slide = slides.get(id);
    if (slide && !reduceMotion())
      void slide.play({
        keyframes: { scale: [dragLiftScale] },
        duration: motion.menuIn,
        easing: motion.open,
      });
    return true;
  }

  function beginTileDrag(id: string) {
    if (!beginTileMove(id)) return;
    dragPointerDx = 0;
    dragScrollStart = untracked(stripView).x;
    void stripRef?.measure().then((measured) => {
      if (measured)
        dragPage = {
          x: measured.pagePosition.x,
          width: measured.bounds.size.width,
        };
    });
  }

  function moveTileDrag(id: string, dx: number, pageX: number) {
    const current = untracked(drag);
    if (!current || current.id !== id || current.settling) return;
    dragPointerDx = dx;
    dragPointerX = pageX;
    drawTileDrag(id, dx);
    if (dragScrollFrame === undefined)
      dragScrollFrame = requestAnimationFrame(scrollUnderDrag);
  }

  /** A pointer held at an edge of the strip scrolls it, so a column can be carried further than what is in view. */
  function scrollUnderDrag() {
    dragScrollFrame = undefined;
    const current = untracked(drag);
    if (!current || current.settling || !stripRef) return;
    const view = untracked(stripView);
    const over = dragPointerX - (dragPage.x + view.width - dragScrollEdge);
    const under = dragPage.x + dragScrollEdge - dragPointerX;
    const push =
      over > 0
        ? Math.min(over, dragScrollEdge)
        : under > 0
          ? -Math.min(under, dragScrollEdge)
          : 0;
    if (push !== 0 && view.width > 0) {
      stripRef.scrollTo({
        x: view.x + (push / dragScrollEdge) * dragScrollStep,
        animated: false,
      });
      drawTileDrag(current.id, dragPointerDx);
    }
    dragScrollFrame = requestAnimationFrame(scrollUnderDrag);
  }

  /** The column reaches the place it was drawn at (`cancelled`: it goes back to where it was), and the order changes once it has. */
  function endTileDrag(id: string, cancelled = false) {
    const current = untracked(drag);
    if (!current || current.id !== id || current.settling) return;
    const ids = tileIds();
    const from = ids.indexOf(id);
    const landing =
      cancelled || from < 0
        ? 0
        : tileDragGeometry({
            from,
            to: current.place,
            widths: laidOutWidths(ids),
            gap: space[8],
          }).landing;
    if (cancelled) {
      // The ones it had stepped aside go back too.
      for (const other of shifts.keys()) glide(slides.get(other), 0);
      glide(slot, 0);
      shifts.clear();
    }
    const settling: TileDrag = {
      ...current,
      place: cancelled ? Math.max(0, from) : current.place,
      settling: true,
    };
    const slide = slides.get(id);
    if (!slide || reduceMotion()) {
      // Drawn where it is laid out at once.
      drag.set(settling);
      landTileDrag();
      return;
    }
    drag.set(settling);
    void slide
      .play({
        keyframes: { translateX: [landing], scale: [1] },
        duration: motion.pageIn,
        easing: motion.close,
      })
      .then(() => {
        // Interrupted by another drag, which put this column in its place already.
        if (untracked(drag) === settling) landTileDrag();
      });
  }

  /**
   * A column moved from its menu lands in view: past either edge of the strip, the strip
   * scrolls after it as it glides, the way a tab moved by its shortcut stays in the tab bar.
   */
  function followLanding(id: string) {
    const current = untracked(drag);
    const view = untracked(stripView);
    if (!current || current.id !== id || !stripRef || view.width <= 0) return;
    const ids = tileIds();
    const widths = laidOutWidths(ids);
    const from = ids.indexOf(id);
    if (from < 0) return;
    if (props.phone) {
      stripRef.scrollTo({ x: current.place * phoneStep(), animated: true });
      return;
    }
    const { landing } = tileDragGeometry({
      from,
      to: current.place,
      widths,
      gap: space[8],
    });
    // The strip's content is padded with a column's gap, at both ends.
    let left = space[8] + landing;
    for (let i = 0; i < from; i++) left += widths[i]! + space[8];
    const right = left + widths[from]!;
    // Scrolled to, a column sits a gap in from the strip's edge.
    const past = right + space[8] - (view.x + view.width);
    const before = view.x + space[8] - left;
    if (past <= 0 && before <= 0) return;
    stripRef.scrollTo({
      x: Math.max(0, past > 0 ? view.x + past : left - space[8]),
      animated: true,
    });
  }

  /** The column menu's move: the column glides to `index` in the strip the way a dragged one lands. */
  function moveTileTo(id: string, index: number) {
    if (!beginTileMove(id)) return;
    drawTileMove(id, index);
    followLanding(id);
    endTileDrag(id);
  }

  /** The menu's control dragging the column: it lifts, lands where the control draws it (gliding there as it goes), and for good when let go. */
  const dragTileFromMenu = {
    start: (id: string) => {
      beginTileMove(id);
    },
    at: (id: string, index: number) => {
      const current = untracked(drag);
      if (!current || current.id !== id || current.settling) return;
      const before = current.place;
      drawTileMove(id, index);
      if (before === untracked(drag)?.place) return;
      followLanding(id);
      const ids = tileIds();
      glide(
        slides.get(id),
        tileDragGeometry({
          from: ids.indexOf(id),
          to: untracked(drag)!.place,
          widths: laidOutWidths(ids),
          gap: space[8],
        }).landing,
      );
    },
    end: (id: string, cancelled?: boolean) => endTileDrag(id, cancelled),
  };

  // A column moves its read mark only after staying mostly on screen for a moment: one off to the
  // side, half cut off at the edge, or one a scroll only passes over keeps its unread.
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
        {...(props.phone
          ? {
              scrollbar: false,
              snapToInterval: phoneStep(),
              disableIntervalMomentum: true,
              decelerationRate: "fast" as const,
            }
          : {})}
        onScrollEnd={(event) => focusShown(event.offset.x)}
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
          {(tileId, index) => {
            const isCaptain = () => tileId() === props.captainId;
            const focused = () => focusedId() === tileId();
            /** The selected group's column: the one a docked task or a jump target opens in. */
            const selected = () =>
              !isCaptain() && tileId() === props.selectedConversation;
            const slot = () => slotOf(tileId());
            /** The column on its way out (`undefined` while it stays) and how far along that is. */
            const leaving = () => closing()[slot()];
            const left = () => {
              const gone = leaving();
              return gone ? closeEase(gone.progress) : 0;
            };
            const hovered = signal(false);
            /** The column's edge is dragged, or nudged by the keyboard: while its width moves, the
             * scroll indicator stays out of it (it cannot follow), back a moment after. */
            const resizing = signal(false);
            let resizeTimer: ReturnType<typeof setTimeout> | undefined;
            cleanup(() => {
              if (resizeTimer !== undefined) clearTimeout(resizeTimer);
            });
            const noteResized = () => {
              resizing.set(true);
              if (resizeTimer !== undefined) clearTimeout(resizeTimer);
              resizeTimer = setTimeout(() => {
                resizeTimer = undefined;
                resizing.set(false);
              }, resizeSettleMs);
            };
            const canClose = () => closeTile(liveIds(), slot()) !== undefined;
            const chatWidth = () => chatWidthOf(tileId());
            const panelWidth = () => panelWidthOf(tileId());
            /** The column is being dragged or reaching its place: drawn above the others, lifted off the strip. */
            const dragged = () => drag()?.id === tileId();
            // Its slide along the strip, bound to the tile below; gone with it.
            const slide = createMotion();
            slides.set(tileId(), slide);
            cleanup(() => {
              slides.delete(tileId());
              shifts.delete(tileId());
              // Dragged while it left: it goes back, and the drag is over.
              if (untracked(drag)?.id === tileId()) endTileDrag(tileId(), true);
            });
            /** The column menu's control over where this column sits in the strip (none while the column is alone or on its way out). */
            const tilePlace = (): TilePlace | undefined => {
              if (tileIds().length < 2 || leaving() !== undefined)
                return undefined;
              return {
                columns: () => ({
                  ids: tileIds(),
                  index: tileIds().indexOf(tileId()),
                }),
                move: (index) => moveTileTo(tileId(), index),
                drag: {
                  start: () => dragTileFromMenu.start(tileId()),
                  at: (index) => dragTileFromMenu.at(tileId(), index),
                  end: (cancelled) => dragTileFromMenu.end(tileId(), cancelled),
                },
              };
            };
            const dragHandlers: TileDragHandlers = {
              onDragStart: () => beginTileDrag(tileId()),
              onDragMove: (dx, pageX) => moveTileDrag(tileId(), dx, pageX),
              onDragEnd: () => endTileDrag(tileId()),
              onDragCancel: () => endTileDrag(tileId(), true),
            };
            return (
              <View
                testID={`next-tiling-tile-${tileId()}`}
                onLayout={({ bounds }) => {
                  if (untracked(leaving) === undefined) {
                    // A phone's columns follow its width (folded, turned): the one in view stays.
                    const was = tileWidths[tileId()];
                    if (
                      props.phone &&
                      was !== undefined &&
                      was !== bounds.size.width &&
                      tileId() === untracked(focusedId)
                    )
                      setTimeout(scrollToTile, 0, tileId());
                    const span = {
                      x: bounds.origin.x,
                      width: bounds.size.width,
                    };
                    const known = untracked(tileSpans)[tileId()];
                    if (known?.x !== span.x || known.width !== span.width) {
                      tileSpans.set({
                        ...untracked(tileSpans),
                        [tileId()]: span,
                      });
                    }
                    tileWidths[tileId()] = bounds.size.width;
                    tileFrames[tileId()] = bounds;
                  }
                  if (pendingReveal === slot()) {
                    pendingReveal = undefined;
                    setTimeout(scrollToTile, 0, tileId());
                  }
                }}
                onPress={() => focusTile(tileId())}
                onMouseEnter={() => hovered.set(canHover)}
                onMouseLeave={() => hovered.set(false)}
                style={{
                  position: "relative",
                  flexShrink: 0,
                  minWidth: leaving() ? 0 : chatWidth(),
                  height: "100%",
                  transform: slide.transform,
                  ...(dragged() ? { zIndex: layer.sticky } : {}),
                  ...(leaving()
                    ? {
                        width: leaving()!.from * (1 - left()),
                        opacity: 1 - left(),
                        // The gap behind it closes with it, so the next column is already where
                        // it ends up when this one leaves.
                        marginRight: -space[8] * left(),
                        overflow: "hidden",
                      }
                    : {}),
                }}
              >
                <View
                  style={{
                    ...row,
                    alignItems: "stretch",
                    flexShrink: 0,
                    minWidth: chatWidth(),
                    height: "100%",
                    borderRadius: radius.lg,
                    overflow: "hidden",
                    backgroundColor: c().canvas,
                    borderWidth: border.hair,
                    borderColor:
                      focused() || dragged() ? c().strong : el().surfaceBorder,
                    ...(dragged() ? { boxShadow: [...el().shadow.float] } : {}),
                  }}
                >
                  <View
                    style={{
                      ...row,
                      alignItems: "stretch",
                      minWidth: chatWidth(),
                      height: "100%",
                    }}
                  >
                    <If when={!props.phone || loaded()[tileId()]}>
                      <NextChatPage
                        conversationId={tileId()}
                        chatWidth={props.chatWidth}
                        phone={props.phone}
                        onBack={props.phone ? props.onBack : undefined}
                        captainMode={isCaptain()}
                        captainProblem={
                          isCaptain() ? props.captainProblem : undefined
                        }
                        onRetryCaptain={props.onRetryCaptain}
                        dockedTaskId={
                          selected() ? props.dockedTaskId : undefined
                        }
                        focusMessage={
                          selected() ? props.focusMessage : undefined
                        }
                        tilingTile
                        tilingChatWidth={chatWidth()}
                        tilingPanelWidth={panelWidth()}
                        onTilingPanelResize={(next) =>
                          resizePanel(tileId(), next)
                        }
                        tilingPanelMax={tilePanelMax(chatWidth(), panelWidth())}
                        tilingHovered={hovered()}
                        tilingResizing={resizing()}
                        tilingDrag={
                          !props.phone &&
                          leaving() === undefined &&
                          tileIds().length > 1
                            ? dragHandlers
                            : undefined
                        }
                        readActive={settled()[tileId()] ?? false}
                        panelOpen={isTilePanelOpen(tileId())}
                        onTogglePanel={() => toggleTilePanel(tileId())}
                        onCloseTile={
                          canClose() ? () => closeColumn(slot()) : undefined
                        }
                        tilePlace={tilePlace()}
                        onDockedTaskChange={
                          selected() ? props.onDockedTaskChange : undefined
                        }
                        onNavigateCaptain={showCaptain}
                        onNewConversation={props.onNewConversation}
                        onPending={props.onPending}
                        onOpenRoutines={props.onOpenRoutines}
                      />
                    </If>
                  </View>
                </View>
                {/* The edge between this column and the next one: dragging it resizes this chat. */}
                <If
                  when={
                    !props.phone &&
                    leaving() === undefined &&
                    index() < tileIds().length - 1
                  }
                >
                  <PaneHandle
                    pane="nextPanel"
                    edge="right"
                    limits={tileChatLimits}
                    width={chatWidth()}
                    onResize={(next) => {
                      noteResized();
                      resizeChat(tileId(), next);
                    }}
                    onDragChange={(dragging) => {
                      if (dragging) resizing.set(true);
                      else noteResized();
                    }}
                    label={text("resizeColumn")}
                    testID={`next-tiling-tile-resize-${tileId()}`}
                  />
                </If>
              </View>
            );
          }}
        </Each>
        {/* Where a dragged or moved column lands: its own frame, slid to its place. */}
        <If when={drag()}>
          {(current) => (
            <View
              testID="next-tiling-drop-slot"
              style={{
                position: "absolute",
                left: current().frame?.origin.x ?? 0,
                top: current().frame?.origin.y ?? 0,
                width: current().frame?.size.width ?? 0,
                height: current().frame?.size.height ?? 0,
                borderRadius: radius.lg,
                backgroundColor: c().selectedSoft,
                borderWidth: border.hair,
                borderColor: c().ring,
                pointerEvents: "none",
                ...slot.style,
              }}
            />
          )}
        </If>
      </NextScroll>
      {/* Captain asked for before its conversation is known: a phone has no other way back. */}
      <If when={props.phone && captainOpen() && tileIds().length === 0}>
        <View
          testID="next-tiling-captain-opening"
          style={{ ...fill, backgroundColor: c().canvas }}
        >
          <NextChatHeader
            title={text("captain")}
            isCaptain
            phone
            onBack={props.onBack}
          />
          <NextChatPage
            conversationId=""
            captainMode
            captainProblem={props.captainProblem}
            onRetryCaptain={props.onRetryCaptain}
            onNavigateCaptain={showCaptain}
            phone
          />
        </View>
      </If>
    </View>
  );
}
