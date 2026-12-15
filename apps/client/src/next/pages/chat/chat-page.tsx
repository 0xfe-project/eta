import type {
  ArtifactView,
  CaptainOperationView,
  ConversationInfo,
  HistoryResult,
  MemberView,
  MessageView,
  TaskResults,
  TimelineSection,
} from "@eta/client-contracts";
import type { ChatWidth } from "../../../shared/appearance-types";
import type { ChatFocusTarget } from "../../../shared/chat-decisions";
import type { HistoryWindow } from "../../../shared/history-window";
import type { NextRightTab } from "./right-sidebar";
import { computed, effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { FileScope } from "../../../services/local-files";
import {
  collectPendingChatDecisions,
  filterOffScreenDecisions,
} from "../../../shared/chat-decisions";
import {
  visibleQueueMessages,
  visibleTimelineRows,
} from "../../../shared/chat-timeline";
import { openComposerDraft } from "../../../shared/composer-draft";
import { latestWindow, paged, shownRows } from "../../../shared/history-window";
import { keptMessages } from "../../../shared/kept-messages";
import {
  rightTabOrder,
  rightTabsHydrated,
} from "../../../shared/next-layout-order";
import {
  deliveries,
  outgoingRow,
  shownMessageIds,
  waitsForOf,
} from "../../../shared/outbox";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  isDarkCanvas,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  control,
  icon,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { ArtifactPreviewModal, KubaiIcon, Modal, NextText } from "../../ui";
import { NextChatHeader } from "./chat-header";
import { NextComposer } from "./composer";
import { NextPendingJumpBar, NextTaskDraftModal } from "./decision-cards";
import { InviteAgentsModal } from "./members-tab";
import { NextMessageStream } from "./message-stream";
import { NextRightSidebar } from "./right-sidebar";

const descriptionMinHeight = 88;
// design-value: concept v73 form input font size 13px
const inputFontSize = 13;

function QuickNewTaskModal(props: {
  conversationId: string;
  projectId?: string;
  onClose: () => void;
  onCreated: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const title = signal("");
  const description = signal("");
  const saving = signal(false);

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  async function submit() {
    const t = title().trim();
    if (!t || saving()) return;
    saving.set(true);
    const created = await host.action(() =>
      host.call<TaskResults["create"]>("tasks", "create", {
        tasks: [
          {
            title: t,
            description: description().trim(),
          },
        ],
        conversationId: props.conversationId,
      }),
    );
    saving.set(false);
    const first = created?.tasks[0];
    if (first?.id) {
      props.onCreated(first.id);
    } else if (created !== undefined) {
      props.onClose();
    }
  }

  return (
    <Modal
      testID="next-new-task-modal"
      title={text("nextNewTask")}
      onClose={props.onClose}
      footer={
        <>
          <View />
          <View style={{ ...row, gap: space[8] }}>
            <View
              role="button"
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: c().selected }}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                cursor: "pointer",
              }}
            >
              <NextText variant="small" tone="mutedInk">
                {text("nextCancel")}
              </NextText>
            </View>
            <View
              role="button"
              onPress={() => void submit()}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().button,
                cursor: "pointer",
              }}
            >
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {text("nextCreate")}
              </NextText>
            </View>
          </View>
        </>
      }
    >
      <View style={{ gap: space[12] }}>
        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {text("nextTitle")}
          </NextText>
          <Input
            accessibilityLabel={text("nextTitle")}
            value={title()}
            onChange={({ value }) => title.set(value)}
            placeholder={text("nextTaskTitlePlaceholder")}
            style={{
              height: control.lg,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: nextElevation(c()).input,
              ...(nextElevation(c()).isDark
                ? {
                    borderWidth: 1,
                    borderColor: nextElevation(c()).cardBorder,
                  }
                : { boxShadow: [...shadowSet().btn] }),
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              fontSize: inputFontSize,
              color: c().ink,
              placeholderColor: c().faint,
            }}
          />
        </View>
        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {text("nextDescription")}
          </NextText>
          <Input
            accessibilityLabel={text("nextDescription")}
            value={description()}
            onChange={({ value }) => description.set(value)}
            multiline
            placeholder={text("nextTaskDescriptionPlaceholder")}
            style={{
              minHeight: descriptionMinHeight,
              padding: space[12],
              borderRadius: radius.md,
              backgroundColor: nextElevation(c()).input,
              ...(nextElevation(c()).isDark
                ? {
                    borderWidth: 1,
                    borderColor: nextElevation(c()).cardBorder,
                  }
                : { boxShadow: [...shadowSet().btn] }),
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              fontSize: inputFontSize,
              color: c().ink,
              placeholderColor: c().faint,
            }}
          />
        </View>
      </View>
    </Modal>
  );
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
  onDockedTaskChange?: (taskId: string) => void;
  onNavigateCaptain: () => void;
  onNewConversation?: () => void;
  onPending?: (focus?: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const localDockedTaskId = signal(props.dockedTaskId ?? "");
  const dockedTaskId = () =>
    props.onDockedTaskChange ? (props.dockedTaskId ?? "") : localDockedTaskId();
  const setDockedTaskId = (taskId: string) => {
    if (props.onDockedTaskChange) props.onDockedTaskChange(taskId);
    else localDockedTaskId.set(taskId);
  };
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
    { artifact: ArtifactView; version?: number } | undefined
  >(undefined);
  const creatingTask = signal(false);
  const inviteOpen = signal(false);
  const windowState = signal<HistoryWindow>(latestWindow);
  const pagingJump = signal(false);
  const exhaustedHistory = signal(false);
  const scrollRequest = signal<
    | { token: number; messageId?: string; seq?: number; cardKey?: string }
    | undefined
  >(undefined);
  const editingDraft = signal<
    { draft: MessageView; mode: "edit" | "preview" } | undefined
  >(undefined);
  const fileDraft = signal<
    { conversationId: string; text: string } | undefined
  >(undefined);
  const quote = signal<{ conversationId: string; text: string } | undefined>(
    undefined,
  );
  const settledMessages = signal<Record<string, MessageView>>({});
  const visibleMessageIds = signal<ReadonlySet<string> | undefined>(undefined);
  let jumpToken = 0;
  let claimedFocusToken = 0;
  let hadTimeline = false;

  const target = () =>
    props.conversationId ? `conversations.${props.conversationId}` : undefined;
  follow(target);
  follow(() => "artifacts");
  follow(() => "machines");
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
      exhaustedHistory.set(false);
      scrollRequest.set(undefined);
      editingDraft.set(undefined);
      fileDraft.set(undefined);
      quote.set(undefined);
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
    (info()?.kind ?? conversation()?.kind) === "captain" ||
    props.conversationId === host.captainConversation()?.id;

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
      loadedMessages: messages(),
      historyExhausted: historyExhausted(),
    }),
  );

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

  function returnToLatest() {
    visibleMessageIds.set(undefined);
    windowState.set(latestWindow);
    exhaustedHistory.set(false);
    const latest = timeline()?.messages.at(-1);
    if (latest) {
      jumpToken += 1;
      scrollRequest.set({ token: jumpToken, messageId: latest.id });
    }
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
    }
  }

  return (
    <FileScope.Provider value={() => project()?.id}>
      <View
        testID="next-chat-page"
        style={{
          ...row,
          ...grow,
          alignItems: "stretch",
          backgroundColor: c().canvas,
        }}
      >
        <View
          style={{
            ...grow,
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
              messages={messages()}
              members={members()}
              load={convLoad}
              historyExhausted={historyExhausted()}
              scrollRequest={scrollRequest()}
              onOpenArtifact={(artifact, version) =>
                previewArtifact.set({ artifact, version })
              }
              onOpenTask={openDockedTask}
              onPending={props.onPending}
              onEditDraft={(draft, mode) => editingDraft.set({ draft, mode })}
              onMessageUpdated={patchWindowMessage}
              onVisibleMessageIds={visibleMessageIds.set}
              onQuote={(conversationId, text) =>
                quote.set({ conversationId, text })
              }
            />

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
                  void host.action(() =>
                    host.optimistic(
                      props.conversationId,
                      { archived: false },
                      () =>
                        host.call("conversations", "update", {
                          conversationId: props.conversationId,
                          archived: false,
                        }),
                    ),
                  );
                } else {
                  inviteOpen.set(true);
                }
              }}
              held={queued()}
              sending={queuing()}
              widgetDraft={fileDraft()}
              quote={quote()}
              disabled={!props.conversationId}
            />
          </If>
        </View>

        <NextRightSidebar
          tab={rightTab()}
          onTabChange={(next) => {
            userPickedRightTab = true;
            rightTab.set(next);
          }}
          captain={isCaptainConversation()}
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
          onOpenArtifact={(artifact, version) =>
            previewArtifact.set({ artifact, version })
          }
          onOpenCaptain={props.onNavigateCaptain}
          onMentionFile={(path) =>
            fileDraft.set({
              conversationId: props.conversationId,
              text: `@${path} `,
            })
          }
        />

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
          <QuickNewTaskModal
            conversationId={props.conversationId}
            projectId={project()?.id}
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
