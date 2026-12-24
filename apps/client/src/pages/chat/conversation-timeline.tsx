import type {
  ArtifactView,
  ConversationWatchView,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import type { JSX, ListRef, ViewRef } from "nsh";
import type { GroupedTimelineRow } from "../../shared/chat-timeline";
import type { DeliveryActions } from "./composer-delivery";
import type { Focus } from "./history-window";
import {
  cleanup,
  computed,
  effect,
  List,
  reduceMotion,
  signal,
  View,
} from "nsh";
import { onWindows } from "../../app/platform";
import {
  Button,
  ChromeText,
  colors,
  focusRing,
  grow,
  Label,
  MessagesSkeleton,
  row,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { settled, shownWhile } from "../../components/pending";
import { wheelScroll } from "../../components/scroll-follow";
import { Spinner } from "../../components/spinner";
import { control, icon, opacity, shadow, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { useLoadState } from "../../services/load-status";
import { groupWatchesByTurnMessageId } from "../../shared/active-watches";
import { routineDraftData } from "../../shared/chat-helpers";
import { sameFailureAsNext } from "../../shared/chat-message-helpers";
import {
  filterTimelineMessages,
  groupConsecutiveAgentImages,
  isSystemNotice,
} from "../../shared/chat-timeline";
import { RoutineEditor } from "../routines/editor";
import { channelMarkOf, ChannelMessage } from "./channel-message";
import { Message } from "./message";
import { createQuoteSelection, QuoteSelectionOverlay } from "./quote-selection";
import { SystemNotice } from "./system-notice";
import { TaskDraftDetail } from "./task-draft-detail";

/** How long the message gone to stays lit, then how long it takes to fade. */
const litFor = 3000;
const litFade = 900;
const EMPTY_WATCHES: readonly ConversationWatchView[] = [];

export function ConversationTimeline(props: {
  projectName?: string;
  title: string;
  accessible: boolean;
  onAccessLost: () => void;
  onReadDraft?: () => void;
  rows: MessageView[];
  additions: Map<string, MessageView[]>;
  /** The reader's messages on their way, by row id: the rows at the end not taken by the host yet. */
  deliveries?: Map<string, { failure?: string } & DeliveryActions>;
  /**
   * The newest message this window sent that is in the transcript (with `:failed` once it failed).
   * Scroll to the reader's own message when it enters the transcript or fails, even if they
   * had scrolled up.
   */
  sendingId?: string;
  recipients: Map<string, string[]>;
  members: MemberView[];
  /** The conversation's target (`conversations.<id>`), whose state the timeline waits for. */
  target: string;
  loaded: boolean;
  noCachedMessages: boolean;
  hasMessages: boolean;
  hasOlder?: boolean;
  hasNewer?: boolean;
  /** The row to bring to the middle of the list, once it is among the rows; lit when `highlight`. */
  focus?: Focus;
  /** Scrolls to the end of the list each time it changes. */
  toEnd?: number;
  /** The list is not drawn (it is on its way to `focus`). */
  hidden?: boolean;
  /** The list is at `focus` of this token. */
  onFocused?: (token: number) => void;
  paging: boolean;
  phone: boolean;
  compact?: boolean;
  /** Captain's own conversation: its replies need no name row. */
  captain?: boolean;
  rail?: boolean;
  onPageOlder: () => void;
  onPageNewer?: () => void;
  onLatest?: () => void;
  onInsert: (message: MessageView) => void;
  /** The message or card whose insert popover is open. */
  insertingId?: string;
  onInsertClose: () => void;
  insertPanel: () => JSX.Element;
  onTask: (id: string) => void;
  /** Opens Automations/Routines at `routineId` and optional `runId`. */
  onOpenRoutine?: (routineId: string, runId?: string) => void;
  /** Opens Pending, at the item `focus` names (`pendingKey`) when given. */
  onPending?: (focus?: string) => void;
  onArtifact: (artifact: ArtifactView, version?: number) => void;
  onWidgetDraft: (conversationId: string, text: string) => void;
  /** Hands out the function that scrolls to the row of a question's reply. */
  revealer?: (reveal: (replyId: string | null) => void) => void;
  /** The ids of the rows on screen, each time they change. */
  onVisibleRows?: (ids: ReadonlySet<string>) => void;
  /** Quote what the reader selected in a reply into the composer. */
  onQuote: (conversationId: string, text: string) => void;
  /** Re-send the prompt that triggered a completed or failed reply. */
  onRetryReply?: (reply: MessageView) => void;
  /** A mention's press in a message: its member, by agent id. */
  onMember?: (agentId: string) => void;
}) {
  const host = useHost();
  const load = useLoadState({
    targets: () => [props.target],
    ready: () => props.loaded,
  });
  const c = colors();
  let transcriptList: ListRef | undefined;
  const firstVisibleId = signal<string>();
  const phone = () => props.phone;
  // Captain's proposal outcome is context for Captain's next turn; the proposal card
  // already shows how it ended, so the timeline skips it (matching apps/web/src/lib/timeline.ts).
  const rawRows = computed(() => filterTimelineMessages(props.rows));
  let prevGroupedById = new Map<string, GroupedTimelineRow>();
  let prevGroupedList: GroupedTimelineRow[] = [];
  const rows = computed<GroupedTimelineRow[]>(() => {
    const raw = groupConsecutiveAgentImages(rawRows());
    const nextById = new Map<string, GroupedTimelineRow>();
    const kept = raw.map((entry) => {
      const prev = prevGroupedById.get(entry.primary.id);
      const same =
        prev !== undefined &&
        prev.primary === entry.primary &&
        prev.mediaOnly === entry.mediaOnly &&
        prev.mediaMessages.length === entry.mediaMessages.length &&
        prev.mediaMessages.every((msg, i) => msg === entry.mediaMessages[i]);
      const chosen = same ? prev : entry;
      nextById.set(chosen.primary.id, chosen);
      return chosen;
    });
    prevGroupedById = nextById;
    if (
      kept.length === prevGroupedList.length &&
      kept.every((item, i) => item === prevGroupedList[i])
    ) {
      return prevGroupedList;
    }
    prevGroupedList = kept;
    return kept;
  });
  const entryMatches = (entry: GroupedTimelineRow, id: string) =>
    entry.primary.id === id || entry.mediaMessages.some((m) => m.id === id);
  const sameFailures = computed(() => sameFailureAsNext(rawRows()));
  const watchesByTurnId = computed(() => {
    const active =
      host.section<readonly ConversationWatchView[]>(props.target, "watches") ??
      EMPTY_WATCHES;
    return groupWatchesByTurnMessageId(active);
  });
  // The owning conversation is keyed by id. Always read the current row. Once it is a task card
  // (confirmed here, whose row update may come before the reply, or in another window) the form
  // has nothing left to confirm and closes; the card itself is the way to the task.
  const reading = signal<string>();
  const selected = () => {
    const id = reading();
    return id && props.accessible
      ? rawRows().find((row) => row.id === id && row.kind === "task_draft")
      : undefined;
  };
  const editingRoutineDraftId = signal<string>();
  const selectedRoutineDraft = () => {
    const id = editingRoutineDraftId();
    return id && props.accessible
      ? rawRows().find(
          (row) =>
            row.id === id &&
            row.kind === "routine_draft" &&
            !routineDraftData(row).discarded,
        )
      : undefined;
  };
  const actions = new Map<string, () => void>();
  // The reply text the reader selected, and where: a Quote button floats above it.
  const quoteSelection = createQuoteSelection({
    phone,
    onQuote: (conversationId, text) => props.onQuote(conversationId, text),
  });
  cleanup(() => quoteSelection.dispose());
  // On Windows the wheel scrolls the list itself, so mouse notches can glide;
  // elsewhere the system already scrolls smoothly and the list keeps it.
  const glide = wheelScroll((offset, animated) =>
    transcriptList?.scrollToOffset({ offset, animated }),
  );
  props.revealer?.((replyId) => {
    const index =
      replyId === null
        ? -1
        : rows().findIndex((entry) => entryMatches(entry, replyId));
    if (index >= 0)
      transcriptList?.scrollToIndex({
        index,
        viewPosition: 0.5,
        animated: true,
      });
  });
  let shownSending: string | undefined;
  effect(() => {
    const id = props.sendingId;
    if (!id || id === shownSending) return;
    shownSending = id;
    // After the row is laid out.
    setTimeout(() => transcriptList?.scrollToEnd({ animated: true }), 0);
  });
  /*
   * The message gone to stays lit for a while, then fades. Only that row ever has a transition: a
   * row the list reuses for its neighbour (as it pages or scrolls) must not fade the light out
   * there.
   */
  const flashed = signal<{ id: string; fading: boolean }>({
    id: "",
    fading: false,
  });
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(flashTimer));
  function light(id: string) {
    clearTimeout(flashTimer);
    flashed.set({ id, fading: false });
    flashTimer = setTimeout(() => {
      flashed.set({ id, fading: true });
      flashTimer = setTimeout(
        () => flashed.set({ id: "", fading: false }),
        litFade,
      );
    }, litFor);
  }
  let focusApplied = 0;
  function applyFocus() {
    const request = props.focus;
    if (!request || request.token === focusApplied || !transcriptList) return;
    const index = rows().findIndex((entry) =>
      entryMatches(entry, request.messageId),
    );
    if (index < 0) return;
    focusApplied = request.token;
    const list = transcriptList;
    list.scrollToIndex({ index, viewPosition: 0.5, animated: !request.jump });
    if (request.highlight) light(request.messageId);
    if (!request.jump) return;
    // Rows measured on the way in can move it: put it in the middle again, then show the list.
    setTimeout(() => {
      list.scrollToIndex({ index, viewPosition: 0.5, animated: false });
      setTimeout(() => props.onFocused?.(request.token), 0);
    }, 0);
  }
  effect(() => {
    void rows();
    applyFocus();
  });
  let endApplied = 0;
  effect(() => {
    const request = props.toEnd ?? 0;
    if (!request || request === endApplied) return;
    endApplied = request;
    setTimeout(() => transcriptList?.scrollToEnd({ animated: true }), 0);
  });
  let timelineFocus: ViewRef | undefined;
  let pendingFocus: string | undefined;
  let top: { id: string; offset: number } | undefined;
  let focusTimer: ReturnType<typeof setTimeout>;
  cleanup(() => clearTimeout(focusTimer));

  function readDraft(message: MessageView) {
    pendingFocus = undefined;
    clearTimeout(focusTimer);
    top = undefined;
    const currentRows = rows();
    void transcriptList?.measureScrollPosition().then((position) => {
      const id = position && currentRows[position.index]?.primary.id;
      if (id && reading() === message.id) top = { id, offset: position.offset };
    });
    props.onReadDraft?.();
    reading.set(message.id);
  }
  function closeDraft() {
    const draft = reading();
    if (!draft) return;
    // The row, whether still a draft or by now the task's card: focus goes back to its action.
    const current = rawRows().find((row) => row.id === draft);
    reading.set(undefined);
    if (top) {
      const { id, offset } = top;
      const index = rows().findIndex((entry) => entryMatches(entry, id));
      if (index >= 0)
        transcriptList?.scrollToIndex({
          index,
          viewOffset: -offset,
          animated: false,
        });
    }
    focusTimer = setTimeout(() => {
      if (!current) {
        timelineFocus?.focus();
        return;
      }
      const focus = actions.get(current.id);
      if (focus) {
        focus();
        return;
      }
      const index = rows().findIndex((entry) =>
        entryMatches(entry, current.id),
      );
      if (index < 0) {
        timelineFocus?.focus();
        return;
      }
      pendingFocus = current.id;
      transcriptList?.scrollToIndex({
        index,
        viewPosition: 0.5,
        animated: false,
      });
    }, 0);
  }
  effect(() => {
    if (!reading()) return;
    if (!props.accessible) {
      reading.set(undefined);
      props.onAccessLost();
    } else if (!selected()) closeDraft();
  });
  function registerAction(id: string, focus: () => void) {
    actions.set(id, focus);
    if (pendingFocus === id) {
      pendingFocus = undefined;
      focusTimer = setTimeout(focus, 0);
    }
    return () => {
      if (actions.get(id) === focus) actions.delete(id);
    };
  }
  // The skeleton, once it appeared, stays its least time before the messages (#380).
  const loaded = settled(() => props.loaded);
  const pagingShown = shownWhile(() => props.paging);
  return (
    <If
      when={loaded() && !props.noCachedMessages}
      else={
        <EmptyState
          size="page"
          status={props.noCachedMessages ? "error" : load.shown()}
          loading={
            <MessagesSkeleton
              label={uiText("loadingConversation")}
              style={{ ...grow, overflow: "hidden" }}
            />
          }
          error={
            !props.noCachedMessages && load.failure() === "missing"
              ? {
                  tone: "quiet",
                  title: uiText("conversationCannotOpen"),
                  description: uiText("conversationCannotOpenHint"),
                  actions: [
                    {
                      label: uiText("back"),
                      icon: "arrowLeft",
                      onPress: props.onAccessLost,
                    },
                  ],
                }
              : props.noCachedMessages || load.failure() === "offline"
                ? {
                    art: "offline",
                    title: uiText("lostTheConnectionToTheHost"),
                    description: uiText("agentsKeepRunningOnTheHost"),
                    retry: load.retry,
                    retrying: load.retrying(),
                  }
                : {
                    title: uiText("conversationDidNotLoad"),
                    description: load.why(),
                    retry: load.retry,
                    retrying: load.retrying(),
                  }
          }
          empty={{ title: uiText("noMessagesYet") }}
        />
      }
    >
      <View
        role="region"
        focusable
        accessibilityLabel={props.title}
        ref={(node) => {
          timelineFocus = node;
        }}
        style={{ ...grow, position: "relative" }}
      >
        <List
          style={{ ...grow, opacity: props.hidden ? 0 : 1 }}
          ref={(node) => {
            transcriptList = node;
            if (node) setTimeout(applyFocus, 0);
          }}
          each={rows()}
          keyExtractor={(entry) => entry.primary.id}
          initialScrollAtEnd
          // Keep following a reply as it grows only while the reader is at the end of the latest
          // rows. Away from them the end of the list is "Load later": a page loaded there goes
          // behind what the reader sees, it does not carry them past it.
          maintainVisibleContentPosition={
            props.hasNewer ? undefined : { autoscrollToBottomThreshold: 2 }
          }
          // design-value: a virtual list's first guess at a row's height, not a drawn size
          estimatedItemSize={134}
          scrollEventThrottle={onWindows ? 16 : undefined}
          onScroll={(event) => {
            // The button was placed against the selection where it was.
            quoteSelection.dismiss();
            if (onWindows) glide.onScroll(event);
          }}
          onViewableItemsChange={({ viewableItems }) => {
            firstVisibleId.set(viewableItems[0]?.item.primary.id);
            const ids = new Set<string>();
            for (const token of viewableItems) {
              ids.add(token.item.primary.id);
              for (const mediaMsg of token.item.mediaMessages) {
                ids.add(mediaMsg.id);
              }
            }
            props.onVisibleRows?.(ids);
          }}
          contentStyle={{
            paddingLeft: space[16],
            paddingRight: props.rail ? space[64] : space[16],
            // The header's and the footer's slots stay, empty, each with a gap
            // beside it: take those gaps back while there is nothing older or
            // newer to load.
            paddingTop: (phone() ? 16 : 12) - (props.hasOlder ? 0 : 12),
            paddingBottom: props.hasNewer
              ? space[12] + control.md + space[12]
              : 0,
            gap: space[12],
          }}
          header={() => (
            <If when={props.hasOlder}>
              <View style={{ alignItems: "center" }}>
                <View
                  role="button"
                  accessibilityLabel={uiText("loadEarlierMessages")}
                  accessibilityState={{ busy: props.paging }}
                  onPress={() => {
                    if (!props.paging) props.onPageOlder();
                  }}
                  hoverStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[8],
                    paddingVertical: space[4],
                    cursor: props.paging ? "default" : "pointer",
                  }}
                >
                  <ChromeText>
                    <If when={pagingShown()}>
                      <Spinner size={icon.sm} tone="muted" />
                    </If>
                    <Label variant="small" tone="muted">
                      {uiText("loadEarlierMessages")}
                    </Label>
                  </ChromeText>
                </View>
              </View>
            </If>
          )}
          footer={() => (
            <If when={props.hasNewer}>
              <View style={{ alignItems: "center" }}>
                <View
                  role="button"
                  accessibilityLabel={uiText("loadLaterMessages")}
                  accessibilityState={{ busy: props.paging }}
                  onPress={() => {
                    if (!props.paging) props.onPageNewer?.();
                  }}
                  hoverStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[8],
                    paddingVertical: space[4],
                    cursor: props.paging ? "default" : "pointer",
                  }}
                >
                  <ChromeText>
                    <If when={pagingShown()}>
                      <Spinner size={icon.sm} tone="muted" />
                    </If>
                    <Label variant="small" tone="muted">
                      {uiText("loadLaterMessages")}
                    </Label>
                  </ChromeText>
                </View>
              </View>
            </If>
          )}
          empty={() => (
            <EmptyState
              size="page"
              status="empty"
              loading={null}
              error={null}
              empty={
                props.captain
                  ? {
                      art: "captain",
                      title: uiText("noCaptainMessagesYet"),
                      description: uiText("noCaptainMessagesYetHint"),
                    }
                  : {
                      art: "chats",
                      title: uiText("noMessagesYet"),
                      description: uiText("noMessagesYetHint"),
                    }
              }
            />
          )}
        >
          {(entry) => {
            const message = () => entry().primary;
            const groupAdditions = () => {
              const base = props.additions.get(message().id) ?? [];
              if (entry().mediaMessages.length === 0) return base;
              const out = [...base];
              const seen = new Set(out.map((m) => m.id));
              for (const mediaMsg of entry().mediaMessages) {
                if (mediaMsg.id === message().id) continue;
                for (const add of props.additions.get(mediaMsg.id) ?? []) {
                  if (seen.has(add.id)) continue;
                  seen.add(add.id);
                  out.push(add);
                }
              }
              return out;
            };
            const isFlashed = () =>
              flashed().id === message().id ||
              entry().mediaMessages.some((m) => m.id === flashed().id);
            const row = (
              <If
                when={channelMarkOf(message())}
                else={
                  <If
                    when={!isSystemNotice(message())}
                    else={
                      <SystemNotice
                        item={message()}
                        phone={phone()}
                        onOpenRoutine={props.onOpenRoutine}
                      />
                    }
                  >
                    <Message
                      item={message()}
                      mediaMessages={entry().mediaMessages}
                      mediaOnly={entry().mediaOnly}
                      watches={
                        watchesByTurnId().get(message().id) ?? EMPTY_WATCHES
                      }
                      onReadDraft={readDraft}
                      registerAction={registerAction}
                      additions={groupAdditions()}
                      canInsert={
                        host.state().status === "open" &&
                        props.recipients.has(message().id)
                      }
                      onInsert={() => props.onInsert(message())}
                      inserting={props.insertingId === message().id}
                      onInsertClose={props.onInsertClose}
                      insertPanel={props.insertPanel}
                      sameFailureAsNext={sameFailures().has(message().id)}
                      delivery={props.deliveries?.get(message().id)}
                      phone={phone()}
                      compact={props.compact}
                      captain={props.captain}
                      members={props.members}
                      onTask={props.onTask}
                      onOpenRoutine={props.onOpenRoutine}
                      onEditRoutineDraft={(draft) =>
                        editingRoutineDraftId.set(draft.id)
                      }
                      onPending={props.onPending}
                      onArtifact={props.onArtifact}
                      onWidgetDraft={(text) =>
                        props.onWidgetDraft(message().conversationId, text)
                      }
                      onSelectionChange={(event, reply) =>
                        quoteSelection.select(message(), event, reply)
                      }
                      onRetry={
                        props.onRetryReply
                          ? () => props.onRetryReply?.(message())
                          : undefined
                      }
                      onMember={props.onMember}
                    />
                  </If>
                }
              >
                {(mark) => (
                  <ChannelMessage
                    item={message()}
                    mark={mark()}
                    phone={phone()}
                    compact={props.compact}
                  />
                )}
              </If>
            );
            return (
              <View
                testID={`message-${message().id}`}
                style={{
                  backgroundColor:
                    isFlashed() && !flashed().fading
                      ? c().warningFill
                      : "transparent",
                  transitionProperty: "backgroundColor",
                  transitionDuration:
                    isFlashed() && flashed().fading && !reduceMotion()
                      ? litFade
                      : 0,
                  transitionTimingFunction: "ease-out",
                }}
              >
                {onWindows ? <View onWheel={glide.onWheel}>{row}</View> : row}
              </View>
            );
          }}
        </List>
        <If when={props.hasNewer}>
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: space[12],
              alignItems: "center",
              pointerEvents: "box-none",
            }}
          >
            <Button
              label={uiText("jumpToLatest")}
              icon="down"
              size={control.md}
              style={{
                paddingHorizontal: space[12],
                gap: space[4],
                backgroundColor: c().canvas,
                borderWidth: 1,
                borderColor: c().border,
                boxShadow: [shadow.float],
              }}
              onPress={() => props.onLatest?.()}
            />
          </View>
        </If>
        <QuoteSelectionOverlay controller={quoteSelection} />
        <If when={selected()}>
          {(message) => (
            <TaskDraftDetail
              message={message()}
              projectName={props.projectName}
              phone={phone()}
              onClose={closeDraft}
            />
          )}
        </If>
        <If when={selectedRoutineDraft()}>
          {(message) => (
            <RoutineEditor
              phone={phone()}
              draftConfirm={{
                conversationId: message().conversationId,
                messageId: message().id,
                draft: routineDraftData(message()),
              }}
              onClose={() => editingRoutineDraftId.set(undefined)}
              onSave={() => editingRoutineDraftId.set(undefined)}
            />
          )}
        </If>
        <If when={props.rail && props.hasMessages}>
          <View
            style={{
              position: "absolute",
              top: 10,
              right: 10,
              flexDirection: "row",
              gap: space[2],
            }}
          >
            <Each of={["agent", "user"] as const}>
              {(author) => {
                const entries = () =>
                  rows()
                    .map((entry, index) => ({ message: entry.primary, index }))
                    .filter((entry) => entry.message.author === author())
                    .slice(-12);
                return (
                  <View style={{ gap: space[2] }}>
                    <Each of={entries()} key={(entry) => entry.message.id}>
                      {(entry, index) => (
                        <Button
                          label={`${author() === "user" ? "Prompt" : "Reply"} ${index() + 1}`}
                          size={control.sm}
                          iconOnly
                          selected={firstVisibleId() === entry().message.id}
                          icon={author() === "user" ? "chat" : "info"}
                          tone="ghost"
                          onPress={() => {
                            transcriptList?.scrollToIndex({
                              index: entry().index,
                              viewPosition: 0,
                              animated: true,
                            });
                          }}
                        />
                      )}
                    </Each>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>
    </If>
  );
}
