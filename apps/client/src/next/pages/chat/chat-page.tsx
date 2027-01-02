import type {
  CaptainOperationView,
  ConversationInfo,
  HistoryResult,
  MemberView,
  MessageView,
  RoutinesStatus,
  RoutineSummary,
  TimelineSection,
} from "@eta/client-contracts";
import type { JSX, ViewStyle } from "nsh";
import type { ChatWidth } from "../../../shared/appearance-types";
import type { ArtifactPreviewTarget } from "../../../shared/artifact-preview";
import type { ChatFocusTarget } from "../../../shared/chat-decisions";
import type { HistoryWindow } from "../../../shared/history-window";
import type { SheetDetent } from "../../ui";
import type { TileDragHandlers } from "./chat-header";
import type { NextRightTab } from "./right-sidebar";
import type { TilePlace } from "./tile-place-controls";
import {
  cleanup,
  computed,
  createMotion,
  effect,
  LayoutAnimation,
  Overlay,
  platform,
  reduceMotion,
  safeArea,
  signal,
  untracked,
  View,
  windowSize,
} from "nsh";
import { conversationsApi } from "../../../api/domains/conversations";
import { useSubmit } from "../../../api/use-submit";
import {
  desktopPanelOpen,
  setDesktopPanelOpen,
} from "../../../app/desktop-panel";
import { paneWidth } from "../../../app/pane-width";
import { StatusBarBackground } from "../../../app/status-bar-background";
import { desktopWindow, materialPalette } from "../../../desktop/material";
import { uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { FileScope } from "../../../services/local-files";
import { problemText } from "../../../services/problem-text";
import { registerBackHandler } from "../../../shared/back-handler";
import {
  collectPendingChatDecisions,
  filterOffScreenDecisions,
} from "../../../shared/chat-decisions";
import { findRetryPromptSource } from "../../../shared/chat-message-helpers";
import {
  visibleQueueMessages,
  visibleTimelineRows,
} from "../../../shared/chat-timeline";
import { openComposerDraft } from "../../../shared/composer-draft";
import { createDismissable } from "../../../shared/dismissable";
import {
  latestWindow,
  paged,
  pagingEdges,
  shownRows,
} from "../../../shared/history-window";
import { keptMessages } from "../../../shared/kept-messages";
import { motion } from "../../../shared/motion";
import {
  rightTabOrder,
  rightTabsHydrated,
} from "../../../shared/next-layout-order";
import { resolveNextResponsiveLayout } from "../../../shared/next-responsive";
import {
  deliveries,
  outgoingRow,
  shownMessageIds,
  waitsForOf,
} from "../../../shared/outbox";
import { randomUUID } from "../../../shared/random-uuid";
import { groupRoutinesOf } from "../../../shared/routines/automations";
import { screenInsets } from "../../../shared/safe-area";
import {
  colors,
  fill,
  focusRing,
  grow,
  nextElevation,
  Palette,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  icon,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  ArtifactPreviewModal,
  KubaiIcon,
  NextBottomSheet,
  NextSpinner,
  NextText,
} from "../../ui";
import { CreateTaskModal } from "../tasks/create-task-modal";
import { NextChatHeader } from "./chat-header";
import { NextComposer } from "./composer";
import {
  NextPendingJumpBar,
  NextRoutineDraftModal,
  NextTaskDraftModal,
} from "./decision-cards";
import { InviteAgentsModal } from "./members-tab";
import { NextMessageStream } from "./message-stream";
import { NextRightSidebar } from "./right-sidebar";

const minRightDrawerWidth = 260;
// design-value: right drawer target width accommodates Direction A tabs and close button
const drawerTargetWidth = 320;
// design-value: matching the legacy late-insert toast card width
const lateInsertWidth = 356;
// design-value: smooth right-panel collapse/expand curves matching NextSidebar
const rightPanelCollapseCurve = "cubic-bezier(0.23, 1, 0.32, 1)" as const;
const rightPanelExpandCurve = "cubic-bezier(0.32, 0.72, 0, 1)" as const;

function DrawerDismiss(props: { onDismiss: () => void }) {
  createDismissable({ onDismiss: props.onDismiss });
  return null;
}

/**
 * Complete desktop Chat page in `src/next/pages/chat/`:
 * - Left: Single clean header + centered message stream + floating docked composer
 * - Right: Full-height right sidebar flush to page top with 5 tabs (Members, Tasks, Artifacts, Files, Terminal)
 */
export function NextChatPage(props: {
  conversationId: string;
  chatWidth?: ChatWidth;
  dockedTaskId?: string;
  focusMessage?: ChatFocusTarget;
  phone?: boolean;
  onBack?: () => void;
  captainMode?: boolean;
  captainProblem?: unknown;
  onRetryCaptain?: () => void;
  onDockedTaskChange?: (taskId: string) => void;
  onNavigateCaptain: () => void;
  onNewConversation?: () => void;
  onPending?: (focus?: string) => void;
  onOpenRoutines?: (target?: { routineId: string; runId?: string }) => void;
  /** Optional controlled desktop right-sidebar state (used per-tile in Scrollable Tiling). */
  panelOpen?: boolean;
  onTogglePanel?: () => void;
  /** When true, always use inline right sidebar (never overlay drawer) inside a horizontal tile. */
  tilingTile?: boolean;
  /** Scrollable Tiling: the chat column's width (the reader drags it), so the column, never its content, gives way to the panel. */
  tilingChatWidth?: number;
  /** False holds the read mark: a Scrollable Tiling column that is not on screen. */
  readActive?: boolean;
  /** Scrollable Tiling: a close button in the header that closes this column. */
  onCloseTile?: () => void;
  /** Scrollable Tiling: the column's own panel width (its edge and the chat share the column's width), and where a drag of it goes. */
  tilingPanelWidth?: number;
  onTilingPanelResize?: (next: number) => void;
  /** The widest that panel can be dragged, so the chat beside it keeps its narrowest. */
  tilingPanelMax?: number;
  /** Scrollable Tiling: the pointer is over the column, which shows its close button. */
  tilingHovered?: boolean;
  /** Scrollable Tiling: the column's edge is being dragged, so its chat changes width. */
  tilingResizing?: boolean;
  /** Scrollable Tiling: the header's title drags the column along the strip (set when there is somewhere to drag it). */
  tilingDrag?: TileDragHandlers;
  /** Scrollable Tiling: the column menu's control for moving the column along the strip (set when there is somewhere to move it). */
  tilePlace?: TilePlace;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const el = () => nextElevation(c());
  const unarchive = useSubmit(conversationsApi.mutations.unarchive, {
    errorPolicy: "banner",
    lock: "open",
  });
  const narrowRightDrawerOpen = signal(false);
  const rightSheetDetent = signal<SheetDetent>("medium");
  const dockedTaskLeaving = signal(false);
  const controlledPanelOpen = () =>
    props.panelOpen !== undefined ? props.panelOpen : desktopPanelOpen();
  const responsive = () => {
    const base = resolveNextResponsiveLayout({
      width: windowSize().width,
      desktopSidebarCollapsed: false,
      desktopRightPanelOpen: controlledPanelOpen(),
      narrowSidebarExpanded: false,
      narrowRightDrawerOpen: narrowRightDrawerOpen(),
    });
    if (props.tilingTile && !base.phone) {
      const open = controlledPanelOpen();
      return {
        ...base,
        narrowRightRail: false,
        rightSidebarInline: open,
        rightSidebarDrawer: false,
        rightSidebarVisible: open,
      };
    }
    return base;
  };
  const inlinePanelMounted = signal(responsive().rightSidebarInline);
  const inlinePanelPhase = signal<"collapsing" | "expanding" | null>(null);
  /** The panel's edge is being dragged: its width follows the pointer at once, not after a glide. */
  const panelDragging = signal(false);
  const inlinePanelWidth = () =>
    props.tilingPanelWidth ?? paneWidth("nextPanel");
  let inlinePanelTimer: ReturnType<typeof setTimeout> | undefined;
  let prevInlineOpen = responsive().rightSidebarInline;
  cleanup(() => {
    if (inlinePanelTimer !== undefined) {
      clearTimeout(inlinePanelTimer);
      inlinePanelTimer = undefined;
    }
  });
  effect(() => {
    const nextOpen = responsive().rightSidebarInline;
    if (nextOpen === prevInlineOpen) return;
    prevInlineOpen = nextOpen;
    if (inlinePanelTimer !== undefined) {
      clearTimeout(inlinePanelTimer);
      inlinePanelTimer = undefined;
    }
    if (reduceMotion()) {
      inlinePanelPhase.set(null);
      inlinePanelMounted.set(nextOpen);
      return;
    }
    if (platform.os !== "web") {
      LayoutAnimation.configureNext({
        duration: nextOpen ? motion.pageIn : motion.pageOut,
      });
    }
    if (nextOpen) {
      inlinePanelMounted.set(true);
      inlinePanelPhase.set("expanding");
      inlinePanelTimer = setTimeout(() => {
        inlinePanelTimer = undefined;
        inlinePanelPhase.set(null);
      }, motion.pageIn);
    } else {
      inlinePanelPhase.set("collapsing");
      inlinePanelTimer = setTimeout(() => {
        inlinePanelTimer = undefined;
        inlinePanelPhase.set(null);
        inlinePanelMounted.set(false);
      }, motion.pageOut);
    }
  });
  effect(() => {
    if (!responsive().narrowRightRail && narrowRightDrawerOpen()) {
      narrowRightDrawerOpen.set(false);
    }
  });
  function toggleRightSidebar() {
    if (responsive().narrowRightRail) {
      narrowRightDrawerOpen.set(!narrowRightDrawerOpen());
    } else if (props.onTogglePanel) {
      props.onTogglePanel();
    } else {
      setDesktopPanelOpen(!desktopPanelOpen());
    }
  }
  const surfaceInsets = screenInsets();
  const drawerInsets = () => {
    const root = safeArea();
    const surface = surfaceInsets();
    return {
      top: Math.max(root.top, surface.top),
      right: Math.max(root.right, surface.right),
      bottom: Math.max(root.bottom, surface.bottom),
      left: Math.max(root.left, surface.left),
    };
  };
  const drawerWidth = () =>
    Math.min(
      Math.max(paneWidth("nextPanel"), drawerTargetWidth) +
        drawerInsets().right,
      Math.max(minRightDrawerWidth, windowSize().width - space[48]),
    );
  const localDockedTaskId = signal(props.dockedTaskId ?? "");
  const dockedTaskId = () =>
    props.onDockedTaskChange ? (props.dockedTaskId ?? "") : localDockedTaskId();
  const setDockedTaskId = (taskId: string) => {
    if (props.onDockedTaskChange) props.onDockedTaskChange(taskId);
    else localDockedTaskId.set(taskId);
  };
  registerBackHandler({
    priority: "detail",
    enabled: () => responsive().rightSidebarVisible && Boolean(dockedTaskId()),
    onBack: () => {
      setDockedTaskId("");
      return true;
    },
  });
  let userPickedRightTab = Boolean(props.dockedTaskId);
  let syncedStoredRightTab = false;
  const rightTab = signal<NextRightTab>(
    props.dockedTaskId ? "tasks" : (rightTabOrder()[0] ?? "members"),
  );
  effect(() => {
    if (syncedStoredRightTab || userPickedRightTab || dockedTaskId()) return;
    if (!rightTabsHydrated()) return;
    syncedStoredRightTab = true;
    rightTab.set(rightTabOrder()[0] ?? "members");
  });
  const previewArtifact = signal<
    { artifact: ArtifactPreviewTarget; version?: number } | undefined
  >(undefined);
  const creatingTask = signal(false);
  const inviteOpen = signal(false);
  const windowState = signal<HistoryWindow>(latestWindow);
  const pagingJump = signal(false);
  const loadingOlder = signal(false);
  const loadingNewer = signal(false);
  const exhaustedHistory = signal(false);
  const scrollToEndToken = signal(0);
  const scrollRequest = signal<
    | { token: number; messageId?: string; seq?: number; cardKey?: string }
    | undefined
  >(undefined);
  const editingDraft = signal<
    { draft: MessageView; mode: "edit" | "preview" } | undefined
  >(undefined);
  const editingRoutineDraft = signal<MessageView | undefined>(undefined);
  const composerDraft = signal<
    { conversationId: string; text: string } | undefined
  >(undefined);
  const quote = signal<{ conversationId: string; text: string } | undefined>(
    undefined,
  );
  // The late-insert toast goes by itself, as a toast does.
  const lateInsert = signal(false);
  effect(() => {
    if (!lateInsert()) return;
    const timer = setTimeout(() => lateInsert.set(false), 6000);
    return () => clearTimeout(timer);
  });
  const settledMessages = signal<Record<string, MessageView>>({});
  const visibleMessageIds = signal<ReadonlySet<string> | undefined>(undefined);
  let jumpToken = 0;
  let claimedFocusToken = 0;
  let hadTimeline = false;

  const target = () =>
    props.conversationId ? `conversations.${props.conversationId}` : undefined;
  follow(target);
  follow(() => "artifacts");
  follow(() => "channels");
  follow(() => "machines");
  follow(() => "routines");
  const convLoad = useLoadState({
    targets: () => (target() ? [target()!] : []),
  });

  let lastConv = props.conversationId;
  effect(() => {
    if (props.conversationId !== lastConv) {
      lastConv = props.conversationId;
      if (!props.onDockedTaskChange) localDockedTaskId.set("");
      previewArtifact.set(undefined);
      inviteOpen.set(false);
      windowState.set(latestWindow);
      pagingJump.set(false);
      loadingOlder.set(false);
      loadingNewer.set(false);
      exhaustedHistory.set(false);
      scrollRequest.set(undefined);
      editingDraft.set(undefined);
      editingRoutineDraft.set(undefined);
      composerDraft.set(undefined);
      quote.set(undefined);
      lateInsert.set(false);
      settledMessages.set({});
      hadTimeline = false;
      visibleMessageIds.set(undefined);
    }
  });

  effect(() => {
    if (dockedTaskId()) {
      rightTab.set("tasks");
    }
  });

  effect(() => {
    if (dockedTaskId() || rightTab() === "files" || rightTab() === "terminal") {
      rightSheetDetent.set("large");
    }
  });

  const conversation = () => host.conversation(props.conversationId);
  const info = () => {
    const t = target();
    return t ? host.section<ConversationInfo>(t, "info") : undefined;
  };
  const project = () => {
    const pid = info()?.projectId ?? conversation()?.projectId;
    return pid ? host.projects().find((p) => p.id === pid) : undefined;
  };

  const members = (): MemberView[] => {
    const t = target();
    const live = t ? host.list<MemberView>(t, "members") : [];
    if (live.length > 0) return live;
    return (conversation()?.participants ?? []).map((p) => ({
      agentId: p.agentId,
      sessionId: p.sessionId,
      status: p.status,
      lastSeq: p.lastSeq,
    }));
  };

  const timeline = () => {
    const t = target();
    return t ? host.section<TimelineSection>(t, "timeline") : undefined;
  };
  hadTimeline = Boolean(timeline());
  effect(() => {
    void props.conversationId;
    const loaded = Boolean(timeline());
    if (loaded && !hadTimeline) {
      hadTimeline = true;
      visibleMessageIds.set(undefined);
    }
  });

  // The read mark moves forward as the newest row shows: the host clears the conversation's
  // unread (`read_seq` is kept there, so every client's badge drops with it). Monotonic, and
  // only while the connection is open; a failed call frees the mark to try again.
  let previousRead = 0;
  effect(() => {
    const visible = timeline()?.messages.at(-1)?.seq;
    if (
      props.readActive === false ||
      !visible ||
      visible <= previousRead ||
      !conversation()?.unread ||
      host.state().status !== "open"
    )
      return;
    previousRead = visible;
    void host
      .call(
        "conversations",
        "read",
        { conversationId: props.conversationId, seq: visible },
        { silent: true },
      )
      .catch(() => {
        if (previousRead === visible) previousRead = 0;
      });
  });
  effect(() => {
    // A conversation the reader left owes a fresh mark the next time its newest row shows.
    void props.conversationId;
    previousRead = 0;
  });
  effect(() => {
    const tlMessages = timeline()?.messages;
    if (!tlMessages || tlMessages.length === 0) return;
    const settled = settledMessages();
    const ids = Object.keys(settled);
    if (ids.length === 0) return;
    let changed = false;
    const next: Record<string, MessageView> = {};
    for (const id of ids) {
      const entry = settled[id]!;
      const live = tlMessages.find((m) => m.id === id);
      if (live && live.revision >= entry.revision) {
        changed = true;
      } else {
        next[id] = entry;
      }
    }
    if (changed) settledMessages.set(next);
  });
  const held = () => timeline()?.held ?? [];
  const queued = computed(() => visibleQueueMessages(held()));
  const outbox = computed(() =>
    props.conversationId
      ? openComposerDraft(
          host.address()?.origin ?? "local",
          props.conversationId,
        )
      : undefined,
  );
  const shownIds = computed(() =>
    shownMessageIds(timeline()?.messages ?? [], held()),
  );
  const onTheWay = computed(() => {
    const store = outbox();
    if (!store) return [];
    return deliveries({
      outgoing: store.outgoing(),
      landed: store.landed(),
      shown: shownIds(),
    });
  });
  effect(() => {
    const store = outbox();
    if (store) store.settle([...shownIds()]);
  });
  effect(() => {
    const store = outbox();
    const kind = info()?.kind ?? conversation()?.kind;
    const memberViews = members();
    if (!store || !kind || !memberViews.length || !store.ready()) return;
    const unplaced = store.outgoing().filter((item) => !item.waitsFor);
    if (!unplaced.length) return;
    const steward = info()?.stewardId ?? conversation()?.stewardId;
    untracked(() =>
      store.edit({
        outgoing: store.outgoing().map((item) =>
          item.waitsFor
            ? item
            : {
                ...item,
                waitsFor: waitsForOf({
                  kind,
                  members: memberViews,
                  steward,
                  mentions: item.mentions,
                }),
              },
        ),
      }),
    );
  });
  const queuing = computed(() =>
    onTheWay().filter(
      (entry) => entry.waitsFor.length > 0 || entry.failure !== undefined,
    ),
  );

  const keep = keptMessages();
  const messages = computed<MessageView[]>(() => {
    const tl = timeline();
    if (!tl) return [];
    const settled = settledMessages();
    const visible = visibleTimelineRows(
      windowState(),
      tl.messages,
      tl.held ?? [],
    );
    const overlaid =
      Object.keys(settled).length === 0
        ? visible
        : visible.map((row) => {
            const patched = settled[row.id];
            return patched && patched.revision >= row.revision ? patched : row;
          });
    const base = keep(overlaid);
    const optimistic = windowState().detached
      ? []
      : onTheWay()
          .filter((entry) => entry.waitsFor.length === 0 && !entry.failure)
          .map((entry) => outgoingRow(props.conversationId, entry.message));
    return optimistic.length ? [...base, ...optimistic] : base;
  });

  function patchWindowMessage(updated: MessageView) {
    if (updated.conversationId === props.conversationId) {
      settledMessages.update((prev) => {
        const existing = prev[updated.id];
        if (existing && existing.revision > updated.revision) return prev;
        return { ...prev, [updated.id]: updated };
      });
    }
    const current = windowState();
    if (!current.rows.some((r) => r.id === updated.id)) return;
    windowState.set({
      ...current,
      rows: current.rows.map((r) =>
        r.id === updated.id && updated.revision >= r.revision ? updated : r,
      ),
    });
  }

  const isCaptainConversation = () =>
    Boolean(props.captainMode) ||
    (info()?.kind ?? conversation()?.kind) === "captain" ||
    (Boolean(props.conversationId) &&
      props.conversationId === host.captainConversation()?.id);

  const historyExhausted = () =>
    exhaustedHistory() ||
    (windowState().hasOlder ?? timeline()?.hasMore) === false;

  const pendingDecisions = computed(() =>
    collectPendingChatDecisions({
      conversationId: props.conversationId,
      isCaptainConversation: isCaptainConversation(),
      pendingQuestions: host.pending(),
      operations: host.list<CaptainOperationView>("captain", "operations"),
      publishedDrafts: host.section<MessageView[]>("tasks", "drafts"),
      publishedRoutineDrafts: host.section<MessageView[]>("routines", "drafts"),
      loadedMessages: messages(),
      historyExhausted: historyExhausted(),
    }),
  );

  const groupRoutines = computed(() =>
    groupRoutinesOf(
      host.list<RoutineSummary>("routines"),
      props.conversationId,
      isCaptainConversation(),
    ),
  );
  const routinesStatus = () =>
    host.section<RoutinesStatus>("routines", "status");

  const offScreenDecisions = computed(() =>
    filterOffScreenDecisions(pendingDecisions(), {
      visibleMessageIds: visibleMessageIds(),
      loadedMessages: messages(),
    }),
  );

  async function jumpToTarget(targetReq: {
    messageId?: string;
    seq?: number;
    cardKey?: string;
  }) {
    const convId = props.conversationId;
    if (!convId || pagingJump()) return;
    const tl = timeline();
    if (!tl) return;

    const emitScroll = () => {
      jumpToken += 1;
      scrollRequest.set({
        token: jumpToken,
        messageId: targetReq.messageId,
        seq: targetReq.seq,
        cardKey: targetReq.cardKey,
      });
    };

    const isLoaded = () => {
      if (targetReq.messageId?.startsWith("tail:")) return true;
      const rows = messages();
      if (
        targetReq.messageId &&
        rows.some((m) => m.id === targetReq.messageId)
      ) {
        return true;
      }
      if (
        targetReq.seq !== undefined &&
        rows.some((m) => m.seq === targetReq.seq)
      ) {
        return true;
      }
      return false;
    };

    if (isLoaded()) {
      emitScroll();
      return;
    }

    pagingJump.set(true);
    try {
      if (targetReq.seq !== undefined) {
        const page = await host.action(() =>
          host.call<HistoryResult>("conversations", "history", {
            conversationId: convId,
            aroundSeq: targetReq.seq,
          }),
        );
        if (page && props.conversationId === convId) {
          visibleMessageIds.set(undefined);
          windowState.set(
            paged(windowState(), page, timeline()?.messages ?? [], {
              toward: "around",
              seq: targetReq.seq,
            }),
          );
          if (!page.hasMore) exhaustedHistory.set(true);
        }
      } else if (
        targetReq.messageId &&
        !targetReq.messageId.startsWith("tail:")
      ) {
        if (windowState().detached) {
          visibleMessageIds.set(undefined);
          windowState.set(latestWindow);
        }
        for (let pageCount = 0; pageCount < 20; pageCount += 1) {
          if (props.conversationId !== convId || isLoaded()) break;
          const currentWindow = windowState();
          const hasOlder = currentWindow.hasOlder ?? timeline()?.hasMore;
          if (hasOlder === false) {
            exhaustedHistory.set(true);
            break;
          }
          const currentRows = shownRows(
            currentWindow,
            timeline()?.messages ?? [],
          );
          const beforeSeq = currentRows[0]?.seq;
          if (beforeSeq === undefined) {
            exhaustedHistory.set(true);
            break;
          }
          const page = await host.action(() =>
            host.call<HistoryResult>("conversations", "history", {
              conversationId: convId,
              beforeSeq,
            }),
          );
          if (!page || props.conversationId !== convId) break;
          visibleMessageIds.set(undefined);
          windowState.set(
            paged(currentWindow, page, timeline()?.messages ?? [], {
              toward: "before",
            }),
          );
          if (!page.hasMore || page.messages.length === 0) {
            exhaustedHistory.set(true);
            break;
          }
        }
      }
    } finally {
      pagingJump.set(false);
    }

    if (props.conversationId === convId) {
      emitScroll();
    }
  }

  const hasOlderHistory = () =>
    !historyExhausted() &&
    Boolean(windowState().hasOlder ?? timeline()?.hasMore);

  async function loadOlderHistory() {
    const convId = props.conversationId;
    if (!convId || loadingOlder() || pagingJump() || !hasOlderHistory()) return;
    const currentWindow = windowState();
    const currentRows = shownRows(currentWindow, timeline()?.messages ?? []);
    const beforeSeq = currentRows[0]?.seq;
    if (beforeSeq === undefined) {
      exhaustedHistory.set(true);
      return;
    }
    loadingOlder.set(true);
    try {
      const page = await host.action(() =>
        host.call<HistoryResult>("conversations", "history", {
          conversationId: convId,
          beforeSeq,
        }),
      );
      if (!page || props.conversationId !== convId) return;
      visibleMessageIds.set(undefined);
      windowState.set(
        paged(currentWindow, page, timeline()?.messages ?? [], {
          toward: "before",
        }),
      );
      if (!page.hasMore || page.messages.length === 0) {
        exhaustedHistory.set(true);
      }
    } finally {
      if (props.conversationId === convId) {
        loadingOlder.set(false);
      }
    }
  }

  async function loadNewerHistory() {
    const convId = props.conversationId;
    const currentWindow = windowState();
    if (!convId || !currentWindow.detached || loadingNewer() || pagingJump()) {
      return;
    }
    const { afterSeq } = pagingEdges(currentWindow);
    loadingNewer.set(true);
    try {
      const page = await host.action(() =>
        host.call<HistoryResult>("conversations", "history", {
          conversationId: convId,
          afterSeq,
        }),
      );
      if (!page || props.conversationId !== convId) return;
      visibleMessageIds.set(undefined);
      windowState.set(
        paged(currentWindow, page, timeline()?.messages ?? [], {
          toward: "after",
        }),
      );
    } finally {
      if (props.conversationId === convId) {
        loadingNewer.set(false);
      }
    }
  }

  function returnToLatest() {
    visibleMessageIds.set(undefined);
    windowState.set(latestWindow);
    exhaustedHistory.set(false);
    scrollToEndToken.update((n) => n + 1);
    const latest = timeline()?.messages.at(-1);
    if (latest) {
      jumpToken += 1;
      scrollRequest.set({ token: jumpToken, messageId: latest.id });
    }
  }

  function retryReply(reply: MessageView) {
    const convId = props.conversationId;
    if (!convId) return;
    const source = findRetryPromptSource(messages(), reply);
    if (!source?.text.trim()) return;
    if (windowState().detached) {
      visibleMessageIds.set(undefined);
      windowState.set(latestWindow);
      exhaustedHistory.set(false);
    }
    scrollToEndToken.update((n) => n + 1);
    void host.action(() =>
      host.call("conversations", "send", {
        conversationId: convId,
        clientId: randomUUID(),
        text: source.text,
        mode: "queue",
        mentions: reply.agentId ? [reply.agentId] : source.mentions,
      }),
    );
  }

  effect(() => {
    const req = props.focusMessage;
    if (
      !req ||
      req.conversationId !== props.conversationId ||
      req.token === claimedFocusToken ||
      !timeline()
    ) {
      return;
    }
    claimedFocusToken = req.token;
    untracked(() => void jumpToTarget(req));
  });

  const groupTasks = () =>
    host
      .tasks()
      .filter(
        (t) => !t.archivedAt && t.conversationId === props.conversationId,
      );

  const groupArtifacts = () =>
    host.artifacts().filter((a) => a.conversationId === props.conversationId);

  function openDockedTask(taskId: string) {
    setDockedTaskId(taskId);
    if (taskId) {
      userPickedRightTab = true;
      rightTab.set("tasks");
      if (responsive().narrowRightRail) narrowRightDrawerOpen.set(true);
      else if (props.onTogglePanel) {
        if (!controlledPanelOpen()) props.onTogglePanel();
      } else setDesktopPanelOpen(true);
    }
  }

  const renderRightSidebar = (
    mode?: "drawer" | "sheet",
    dismiss?: () => void,
  ) => (
    <NextRightSidebar
      tab={rightTab()}
      onTabChange={(next) => {
        userPickedRightTab = true;
        rightTab.set(next);
      }}
      captain={isCaptainConversation()}
      drawer={Boolean(mode)}
      sheet={mode === "sheet"}
      onDockedLeavingChange={
        mode === "sheet" ? dockedTaskLeaving.set : undefined
      }
      insets={mode === "drawer" ? drawerInsets : undefined}
      onCloseDrawer={
        mode ? (dismiss ?? (() => narrowRightDrawerOpen.set(false))) : undefined
      }
      conversationId={props.conversationId}
      conversationName={conversation()?.name ?? text("chat")}
      isGroup={(info()?.kind ?? conversation()?.kind) === "group"}
      archived={Boolean(info()?.archived ?? conversation()?.archived)}
      stewardId={info()?.stewardId ?? conversation()?.stewardId}
      members={members()}
      tasks={groupTasks()}
      artifacts={groupArtifacts()}
      project={project()}
      dockedTaskId={dockedTaskId()}
      onSelectTask={openDockedTask}
      onCreateTask={() => creatingTask.set(true)}
      onOpenArtifact={(artifact, version) => {
        previewArtifact.set({ artifact, version });
        if (responsive().rightSidebarDrawer) narrowRightDrawerOpen.set(false);
      }}
      onOpenCaptain={props.onNavigateCaptain}
      onMentionFile={(path) =>
        composerDraft.set({
          conversationId: props.conversationId,
          text: `@${path} `,
        })
      }
      panelWidth={props.tilingPanelWidth}
      onPanelResize={props.onTilingPanelResize}
      onPanelDragChange={panelDragging.set}
      panelMax={props.tilingPanelMax}
    />
  );

  return (
    <FileScope.Provider value={() => project()?.id}>
      <View
        testID="next-chat-page"
        style={{
          ...row,
          ...grow,
          alignItems: "stretch",
          backgroundColor:
            desktopWindow && responsive().rightSidebarInline
              ? undefined
              : c().canvas,
        }}
      >
        <View
          testID="next-chat-canvas"
          style={{
            ...(props.tilingChatWidth
              ? { width: props.tilingChatWidth, flexShrink: 0 }
              : grow),
            position: "relative",
            backgroundColor: c().canvas,
          }}
        >
          <If
            when={props.conversationId}
            else={
              <View
                testID="next-chat-empty"
                style={{
                  ...grow,
                  alignItems: "center",
                  justifyContent: "center",
                  gap: space[8],
                  padding: space[32],
                }}
              >
                <If
                  when={props.captainMode}
                  else={
                    <>
                      <KubaiIcon name="chat" size={icon.xl} tone="muted" />
                      <NextText variant="body" weight={weight.strong}>
                        {text("nextNoConversationSelected")}
                      </NextText>
                      <NextText variant="small" tone="muted">
                        {text("nextPickOrCreateConversation")}
                      </NextText>
                      <If when={props.onNewConversation}>
                        <View
                          testID="next-chat-empty-new-btn"
                          role="button"
                          accessibilityLabel={text("newConversation")}
                          onPress={() => props.onNewConversation?.()}
                          hoverStyle={{ opacity: opacity.hover }}
                          activeStyle={{ opacity: opacity.muted }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            ...row,
                            gap: space[4],
                            height: control.md,
                            paddingHorizontal: space[12],
                            borderRadius: radius.md,
                            backgroundColor: c().button,
                            cursor: "pointer",
                          }}
                        >
                          <KubaiIcon name="plus" sm tone="buttonInk" />
                          <NextText
                            variant="small"
                            tone="buttonInk"
                            weight={weight.strong}
                          >
                            {text("newConversation")}
                          </NextText>
                        </View>
                      </If>
                    </>
                  }
                >
                  <If
                    when={props.captainProblem !== undefined}
                    else={
                      <If
                        when={
                          host.state().ops.length > 0 &&
                          !host.can("captain.direct")
                        }
                        else={
                          <>
                            <NextSpinner size={icon.md} />
                            <NextText variant="small" tone="muted">
                              {uiText("openingCaptain")}
                            </NextText>
                          </>
                        }
                      >
                        <KubaiIcon name="captain" size={icon.xl} tone="muted" />
                        <NextText variant="body" weight={weight.strong}>
                          {uiText("captainUnavailable")}
                        </NextText>
                        <NextText variant="small" tone="muted">
                          {uiText("loadFailedUnsupported")}
                        </NextText>
                      </If>
                    }
                  >
                    <KubaiIcon name="warning" size={icon.xl} tone="red" />
                    <NextText variant="body" weight={weight.strong}>
                      {uiText("captainDidNotOpen")}
                    </NextText>
                    <NextText variant="small" tone="muted">
                      {problemText(props.captainProblem)}
                    </NextText>
                    <If when={props.onRetryCaptain}>
                      <View
                        testID="next-captain-retry-btn"
                        role="button"
                        accessibilityLabel={uiText("retry")}
                        onPress={() => props.onRetryCaptain?.()}
                        hoverStyle={{ opacity: opacity.hover }}
                        activeStyle={{ opacity: opacity.muted }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          gap: space[4],
                          height: control.md,
                          paddingHorizontal: space[12],
                          borderRadius: radius.md,
                          backgroundColor: c().button,
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon name="refresh" sm tone="buttonInk" />
                        <NextText
                          variant="small"
                          tone="buttonInk"
                          weight={weight.strong}
                        >
                          {uiText("retry")}
                        </NextText>
                      </View>
                    </If>
                  </If>
                </If>
              </View>
            }
          >
            <NextChatHeader
              title={conversation()?.name ?? text("chat")}
              projectPath={
                isCaptainConversation()
                  ? undefined
                  : project()?.display || project()?.path
              }
              isCaptain={isCaptainConversation()}
              memberIds={members().map((m) => m.agentId)}
              groupRoutines={groupRoutines()}
              captainOn={routinesStatus()?.captainOn ?? true}
              onOpenRoutines={props.onOpenRoutines}
              phone={props.phone ?? responsive().phone}
              onBack={props.onBack}
              rightSidebarOpen={responsive().rightSidebarVisible}
              onToggleRightSidebar={toggleRightSidebar}
              onCloseTile={props.onCloseTile}
              tileHovered={props.tilingHovered}
              tileDrag={props.tilingDrag}
              tilePlace={props.tilePlace}
            />

            <NextPendingJumpBar
              items={offScreenDecisions()}
              chatWidth={props.chatWidth}
              busy={pagingJump()}
              detached={windowState().detached}
              onJump={(item) =>
                void jumpToTarget({
                  messageId: item.targetMessageId,
                  seq: item.seq,
                  cardKey: item.cardKey,
                })
              }
              onBackToLatest={returnToLatest}
            />

            <NextMessageStream
              conversationId={props.conversationId}
              isCaptainConversation={isCaptainConversation()}
              chatWidth={props.chatWidth}
              resizing={panelDragging() || Boolean(props.tilingResizing)}
              messages={messages()}
              members={members()}
              load={convLoad}
              historyExhausted={historyExhausted()}
              hasOlder={hasOlderHistory()}
              loadingOlder={loadingOlder()}
              onLoadOlder={() => void loadOlderHistory()}
              detached={windowState().detached}
              loadingNewer={loadingNewer()}
              onLoadNewer={() => void loadNewerHistory()}
              scrollToEndToken={scrollToEndToken()}
              onReturnToLatest={returnToLatest}
              onRetryReply={
                host.state().status === "open" ? retryReply : undefined
              }
              onWidgetDraft={(draftText) =>
                composerDraft.set({
                  conversationId: props.conversationId,
                  text: draftText,
                })
              }
              scrollRequest={scrollRequest()}
              onOpenArtifact={(artifact, version) =>
                previewArtifact.set({ artifact, version })
              }
              onOpenTask={openDockedTask}
              onPending={props.onPending}
              onOpenRoutines={props.onOpenRoutines}
              onEditDraft={(draft, mode) => editingDraft.set({ draft, mode })}
              onEditRoutineDraft={(draft) => editingRoutineDraft.set(draft)}
              onMessageUpdated={patchWindowMessage}
              onVisibleMessageIds={visibleMessageIds.set}
              onQuote={(conversationId, text) =>
                quote.set({ conversationId, text })
              }
              onLate={() => lateInsert.set(true)}
            />

            <If when={lateInsert()}>
              {/* A toast over the end of the transcript, just above the composer. */}
              <View style={{ height: 0, zIndex: layer.sticky }}>
                <View
                  testID="next-late-insert-toast"
                  role="button"
                  accessibilityLabel={uiText("dismiss")}
                  onPress={() => lateInsert.set(false)}
                  hoverStyle={{ backgroundColor: el().cardHover }}
                  activeStyle={{
                    backgroundColor: el().cardHover,
                    opacity: opacity.hover,
                  }}
                  style={{
                    ...row,
                    position: "absolute",
                    bottom: space[12],
                    right: space[16],
                    width: lateInsertWidth,
                    maxWidth: "100%",
                    gap: space[8],
                    paddingVertical: space[12],
                    paddingHorizontal: space[16],
                    borderRadius: radius.lg,
                    ...nextElevation(c()).popoverStyle,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="small" style={{ flex: 1 }}>
                    {uiText("insertEnded")}
                  </NextText>
                </View>
              </View>
            </If>

            <NextComposer
              conversationId={props.conversationId}
              name={conversation()?.name ?? text("chat")}
              chatWidth={props.chatWidth}
              writing={members().some((m) => m.status === "working")}
              members={members()}
              steward={info()?.stewardId ?? conversation()?.stewardId}
              group={
                (info()?.kind ?? conversation()?.kind ?? "group") === "group"
              }
              kind={info()?.kind ?? conversation()?.kind ?? "group"}
              projectId={project()?.id}
              blocked={
                (info()?.archived ?? conversation()?.archived)
                  ? "archived"
                  : (info() || conversation()) && members().length === 0
                    ? "empty"
                    : undefined
              }
              onResolveBlock={() => {
                if (info()?.archived ?? conversation()?.archived) {
                  void unarchive.run({
                    conversationId: props.conversationId,
                  });
                } else {
                  inviteOpen.set(true);
                }
              }}
              held={queued()}
              sending={queuing()}
              widgetDraft={composerDraft()}
              quote={quote()}
              disabled={!props.conversationId}
            />
          </If>
        </View>

        <If when={!responsive().narrowRightRail}>
          <View
            testID="next-right-sidebar-slot"
            style={{
              ...row,
              alignItems: "stretch",
              width: responsive().rightSidebarInline ? inlinePanelWidth() : 0,
              flexShrink: 0,
              overflow:
                inlinePanelPhase() !== null || !responsive().rightSidebarInline
                  ? "hidden"
                  : undefined,
              ...(platform.os === "web" && !reduceMotion() && !panelDragging()
                ? {
                    transitionProperty: "width",
                    transitionDuration:
                      inlinePanelPhase() === "collapsing"
                        ? motion.pageOut
                        : motion.pageIn,
                    transitionTimingFunction:
                      inlinePanelPhase() === "collapsing"
                        ? rightPanelCollapseCurve
                        : rightPanelExpandCurve,
                  }
                : {}),
            }}
          >
            <If when={!props.tilingTile && responsive().rightSidebarInline}>
              <StatusBarBackground
                testID="next-panel-status-bar"
                color={el().recessed}
                leftBorder={el().isDark ? el().railBorder : undefined}
                right
              />
            </If>
            <If when={inlinePanelMounted() || responsive().rightSidebarInline}>
              <Palette.Provider value={() => materialPalette(c())}>
                {renderRightSidebar()}
              </Palette.Provider>
            </If>
          </View>
        </If>

        <If when={responsive().rightSidebarDrawer}>
          <If
            when={responsive().phone}
            else={
              <NextRightDrawer
                width={drawerWidth()}
                scrim={el().scrim}
                panelStyle={el().popoverStyle}
                onDismiss={() => {
                  if (dockedTaskId()) {
                    setDockedTaskId("");
                    return false;
                  }
                  return true;
                }}
                onClose={() => narrowRightDrawerOpen.set(false)}
              >
                {renderRightSidebar("drawer")}
              </NextRightDrawer>
            }
          >
            <NextBottomSheet
              testID="next-right-sidebar-sheet"
              accessibilityLabel={conversation()?.name ?? text("chat")}
              detents={["medium", "large"]}
              detent={
                dockedTaskId() || dockedTaskLeaving()
                  ? "large"
                  : rightSheetDetent()
              }
              onDetentChange={(next) => rightSheetDetent.set(next)}
              footer={
                !dockedTaskId() &&
                !dockedTaskLeaving() &&
                rightTab() === "tasks" ? (
                  <View
                    style={{
                      paddingHorizontal: space[16],
                      paddingTop: space[8],
                      paddingBottom: space[12],
                      borderTopWidth: border.hair,
                      borderColor: c().border,
                    }}
                  >
                    <View
                      testID="next-right-sheet-new-task-btn"
                      role="button"
                      focusable
                      accessibilityLabel={text("nextNewTask")}
                      onPress={() => creatingTask.set(true)}
                      hoverStyle={{ opacity: opacity.hover }}
                      activeStyle={{ opacity: opacity.muted }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        justifyContent: "center",
                        gap: space[8],
                        height: control.touch,
                        borderRadius: radius.lg,
                        backgroundColor: c().button,
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name="plus" sm tone="buttonInk" />
                      <NextText
                        variant="small"
                        tone="buttonInk"
                        weight={weight.strong}
                      >
                        {text("nextNewTask")}
                      </NextText>
                    </View>
                  </View>
                ) : !dockedTaskId() &&
                  rightTab() === "members" &&
                  (info()?.kind ?? conversation()?.kind) === "group" &&
                  !(info()?.archived ?? conversation()?.archived) ? (
                  <View
                    style={{
                      paddingHorizontal: space[16],
                      paddingTop: space[8],
                      paddingBottom: space[12],
                      borderTopWidth: border.hair,
                      borderColor: c().border,
                    }}
                  >
                    <View
                      testID="next-right-sheet-invite-btn"
                      role="button"
                      focusable
                      accessibilityLabel={uiText("inviteAgents")}
                      onPress={() => inviteOpen.set(true)}
                      hoverStyle={{ opacity: opacity.hover }}
                      activeStyle={{ opacity: opacity.muted }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        justifyContent: "center",
                        gap: space[8],
                        height: control.touch,
                        borderRadius: radius.lg,
                        backgroundColor: c().button,
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name="plus" sm tone="buttonInk" />
                      <NextText
                        variant="small"
                        tone="buttonInk"
                        weight={weight.strong}
                      >
                        {uiText("inviteAgents")}
                      </NextText>
                    </View>
                  </View>
                ) : undefined
              }
              onEscape={
                dockedTaskId()
                  ? () => {
                      setDockedTaskId("");
                      return true;
                    }
                  : undefined
              }
              onClose={() => {
                dockedTaskLeaving.set(false);
                rightSheetDetent.set(
                  dockedTaskId() ||
                    rightTab() === "files" ||
                    rightTab() === "terminal"
                    ? "large"
                    : "medium",
                );
                narrowRightDrawerOpen.set(false);
              }}
            >
              {(close) => renderRightSidebar("sheet", close)}
            </NextBottomSheet>
          </If>
        </If>

        <If when={previewArtifact()}>
          {(item) => (
            <ArtifactPreviewModal
              artifact={item().artifact}
              version={item().version}
              onClose={() => previewArtifact.set(undefined)}
            />
          )}
        </If>

        <If when={creatingTask()}>
          <CreateTaskModal
            testID="next-new-task-modal"
            initialConversationId={props.conversationId}
            onClose={() => creatingTask.set(false)}
            onCreated={(taskId) => {
              creatingTask.set(false);
              openDockedTask(taskId);
            }}
          />
        </If>
        <If when={inviteOpen()}>
          <InviteAgentsModal
            conversationId={props.conversationId}
            members={members()}
            projectMachineId={project()?.machineId}
            onClose={() => inviteOpen.set(false)}
          />
        </If>

        <If when={editingRoutineDraft()}>
          {(rd) => (
            <NextRoutineDraftModal
              draft={rd()}
              phone={props.phone ?? responsive().phone}
              onUpdated={patchWindowMessage}
              onClose={() => editingRoutineDraft.set(undefined)}
            />
          )}
        </If>

        <If when={editingDraft()}>
          {(ed) => (
            <NextTaskDraftModal
              draft={ed().draft}
              initialMode={ed().mode}
              onUpdated={patchWindowMessage}
              onClose={() => editingDraft.set(undefined)}
            />
          )}
        </If>
      </View>
    </FileScope.Provider>
  );
}

const RIGHT_DRAWER_SCRUB_RATIO = 0.45;
const RIGHT_DRAWER_BACK_END_FALLBACK_MS = 32;

/** Animated slide-in/out right sidebar drawer for tablet & narrow-window viewports. */
function NextRightDrawer(props: {
  width: number;
  scrim: string;
  panelStyle: ViewStyle;
  onDismiss: () => boolean;
  onClose: () => void;
  children?: JSX.Element;
}) {
  const animateEnter = !reduceMotion();
  const scrimMotion = createMotion(
    animateEnter ? { initial: { opacity: 0 } } : undefined,
  );
  const panelMotion = createMotion(
    animateEnter ? { initial: { translateX: props.width } } : undefined,
  );
  const leaving = signal(false);
  let gone = false;
  let backScrubbed = false;
  let cancelRuns = 0;
  let backEndTimer: ReturnType<typeof setTimeout> | undefined;
  const clearBackEndTimer = () => {
    if (backEndTimer !== undefined) {
      clearTimeout(backEndTimer);
      backEndTimer = undefined;
    }
  };
  cleanup(() => {
    gone = true;
    ++cancelRuns;
    clearBackEndTimer();
    scrimMotion.stop();
    panelMotion.stop();
  });

  if (!reduceMotion()) {
    void scrimMotion.play({
      keyframes: { opacity: [0, 1] },
      duration: motion.dialogIn.window,
      easing: motion.open,
    });
    void panelMotion.play({
      keyframes: { translateX: [props.width, 0] },
      duration: motion.dialogIn.window,
      easing: motion.open,
    });
  }

  const cancelPreview = () => {
    if (!backScrubbed || gone || leaving()) return;
    backScrubbed = false;
    const run = ++cancelRuns;
    if (reduceMotion()) {
      panelMotion.translateX.set(0);
      scrimMotion.opacity.set(1);
      return;
    }
    void Promise.all([
      scrimMotion.opacity.stop(),
      panelMotion.translateX.stop(),
    ]).then(([sRes, pRes]) => {
      if (gone || leaving() || run !== cancelRuns) return;
      void Promise.all([
        scrimMotion.play({
          keyframes: { opacity: [sRes.value, 1] },
          duration: motion.dialogOut.window,
          easing: motion.open,
        }),
        panelMotion.play({
          keyframes: { translateX: [pRes.value, 0] },
          duration: motion.dialogOut.window,
          easing: motion.open,
        }),
      ]);
    });
  };

  const close = () => {
    clearBackEndTimer();
    if (leaving()) return;
    if (!props.onDismiss()) {
      cancelPreview();
      return;
    }
    backScrubbed = false;
    ++cancelRuns;
    leaving.set(true);
    if (reduceMotion()) {
      props.onClose();
      return;
    }
    void Promise.all([
      scrimMotion.opacity.getValue(),
      panelMotion.translateX.getValue(),
    ]).then(([shown, fromX]) => {
      if (gone) return;
      const ratio = Math.max(0.2, shown);
      const duration = motion.dialogOut.window * ratio;
      void Promise.all([
        scrimMotion.play({
          keyframes: { opacity: [shown, 0] },
          duration,
          easing: motion.close,
        }),
        panelMotion.play({
          keyframes: { translateX: [fromX, props.width] },
          duration,
          easing: motion.close,
        }),
      ]).then(() => {
        if (!gone) props.onClose();
      });
    });
  };

  registerBackHandler({
    priority: "drawer",
    enabled: () => !leaving(),
    onBack: () => {
      close();
      return true;
    },
    onProgress: (event) => {
      clearBackEndTimer();
      if (leaving() || reduceMotion()) return;
      if (event.phase === "start" || event.phase === "move") {
        ++cancelRuns;
        void scrimMotion.stop();
        void panelMotion.stop();
        const p = Number.isFinite(event.progress)
          ? Math.max(0, Math.min(1, event.progress))
          : 0;
        panelMotion.translateX.set(
          Math.round(props.width * RIGHT_DRAWER_SCRUB_RATIO * p),
        );
        scrimMotion.opacity.set(1 - RIGHT_DRAWER_SCRUB_RATIO * p);
        backScrubbed = true;
      } else if (event.phase === "cancel") {
        cancelPreview();
      } else if (event.phase === "end") {
        backEndTimer = setTimeout(() => {
          backEndTimer = undefined;
          cancelPreview();
        }, RIGHT_DRAWER_BACK_END_FALLBACK_MS);
      }
    },
  });

  return (
    <Overlay style={{ ...fill, zIndex: layer.modal }}>
      <DrawerDismiss onDismiss={close} />
      <View style={fill}>
        <View
          testID="next-right-sidebar-backdrop"
          focusable={false}
          accessibilityElementsHidden
          style={{
            ...fill,
            backgroundColor: props.scrim,
            ...scrimMotion.style,
          }}
          onPress={close}
        />
        <View
          testID="next-right-sidebar-drawer"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            width: props.width,
            ...props.panelStyle,
            borderRadius: 0,
            overflow: "hidden",
            ...panelMotion.style,
          }}
        >
          {props.children}
        </View>
      </View>
    </Overlay>
  );
}
