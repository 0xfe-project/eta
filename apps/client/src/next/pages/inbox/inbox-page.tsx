import type {
  CaptainOperationView,
  MessageView,
  RoutineSummary,
} from "@eta/client-contracts";
import type {
  InboxFilterGroup,
  NextInboxItem,
  RoutineDeepLink,
} from "../../../shared/inbox-items";
import {
  computed,
  effect,
  keymap,
  Scroll,
  signal,
  View,
  windowSize,
} from "nsh";
import { uiText, useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import {
  buildInboxItems,
  countInboxGroups,
  filterInboxItems,
  resolveInboxSelection,
  resolveRoutineDeepLink,
  stepInboxSelection,
} from "../../../shared/inbox-items";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { pendingTaskRunConfirm } from "../../../shared/task-run-confirm";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  NextDetailSkeleton,
  NextEmptyState,
  NextListSkeleton,
  NextScroll,
  NextText,
  SegControl,
  WinkfoldAvatar,
} from "../../ui";
import { NextTaskRunConfirm } from "../tasks/task-run-confirm";
import {
  inboxItemSubtitle,
  inboxItemTitle,
  NextInboxPreview,
  pillSpec,
} from "./inbox-preview";

const listColumnWidth = 312;
// design-value: concept v73 .tonal-list padding is 10px
const listPadding = 10;
// design-value: concept v73 .tonal-item horizontal padding is 10px
const itemPadX = 10;

function InboxListRow(props: {
  item: NextInboxItem;
  active: boolean;
  keyboardFocused: boolean;
  subtitle: string;
  onSelect: () => void;
  onOpenTarget: () => void;
}) {
  const c = colors();
  const text = useText();
  const hovered = signal(false);
  const pill = () => pillSpec(props.item, text);

  return (
    <View
      testID={`next-inbox-row-${props.item.id}`}
      role="button"
      accessibilityLabel={inboxItemTitle(props.item)}
      accessibilityState={{ selected: props.active }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={props.onSelect}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        paddingVertical: space[8],
        paddingHorizontal: itemPadX,
        borderRadius: radius.lg,
        gap: space[4],
        ...(props.active
          ? nextElevation(c()).cardStyle
          : {
              ...nextElevation(c()).cardGhostStyle,
              backgroundColor: hovered()
                ? nextElevation(c()).cardHover
                : "transparent",
            }),
        ...(props.active && props.keyboardFocused
          ? {
              outlineWidth: border.thick,
              outlineOffset: -border.thick,
              outlineColor: c().ring,
            }
          : {}),
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <View style={{ ...row, gap: space[8] }}>
          <If
            when={props.item.variant !== "proposal" ? props.item.agentId : null}
            else={
              <If
                when={props.item.variant === "routine"}
                else={<CaptainBloomAvatar size={avatar.sm} />}
              >
                <KubaiIcon name="routines" sm />
              </If>
            }
          >
            {(aid) => (
              <WinkfoldAvatar id={aid()} size={avatar.sm} shape="circle" />
            )}
          </If>
          <View
            style={{
              paddingVertical: space[1],
              paddingHorizontal: space[4],
              borderRadius: radius.sm,
              backgroundColor: c()[pill().bg],
            }}
          >
            <NextText
              variant="caption"
              tone={pill().tone}
              weight={weight.strong}
              mono
            >
              {pill().label}
            </NextText>
          </View>
        </View>

        <View style={{ ...row, gap: space[8] }}>
          <View
            testID={`next-inbox-row-open-${props.item.id}`}
            role="button"
            focusable={hovered() || props.active}
            accessibilityLabel={text("nextOpen")}
            onPress={() => {
              if (hovered() || props.active) props.onOpenTarget();
            }}
            hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[2],
              paddingVertical: space[2],
              paddingHorizontal: space[4],
              borderRadius: radius.md,
              ...nextElevation(c()).cardStyle,
              opacity: hovered() || props.active ? 1 : 0,
              pointerEvents: hovered() || props.active ? "auto" : "none",
              cursor: hovered() || props.active ? "pointer" : "default",
            }}
          >
            <NextText variant="caption" tone="mutedInk" weight={weight.medium}>
              {text("nextOpen")}
            </NextText>
            <KubaiIcon name="external" sm />
          </View>
          <NextText variant="caption" tone="faint" mono>
            {relativeTime(props.item.timestamp)}
          </NextText>
        </View>
      </View>

      <NextText variant="small" weight={weight.strong} lines={2}>
        {inboxItemTitle(props.item)}
      </NextText>
      <NextText variant="caption" tone="muted" lines={1}>
        {props.subtitle}
      </NextText>
    </View>
  );
}

/**
 * Desktop Inbox (待处理) page matching concept v73:
 * - Dual-sidebar preview layout (`1px solid var(--border)` divider between adjacent `surface` panes)
 * - Category filter tabs with live item counts & smooth in-place selection continuity
 * - Real loading / error + retry / empty-filter / all-caught-up states
 * - Clean interactive resolution controls for all 5 real host variants
 * - Fast one-click `打开` jump to group chat + docked task right sidebar
 */
export function NextInboxPage(props: {
  initialFocus?: string;
  onOpenTaskInChat: (conversationId: string | null, taskId: string) => void;
  onOpenConversation: (
    conversationId: string,
    focus?: { messageId?: string; seq?: number; cardKey?: string },
  ) => void;
  onOpenTaskPage: (taskId: string) => void;
  onOpenRoutines: (target?: RoutineDeepLink) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const filter = signal<InboxFilterGroup>("all");
  const selectedId = signal(props.initialFocus ?? "");
  const keyboardFocused = signal(false);
  const previewModalOpen = signal(false);

  effect(() => {
    const focus = props.initialFocus;
    if (focus) selectedId.set(focus);
  });

  follow(() => "routines");
  const load = useLoadState({ targets: () => ["inbox", "tasks"] });

  const allItems = () =>
    buildInboxItems({
      pending: host.pending(),
      tasks: host.tasks(),
      drafts: host.list<MessageView>("tasks", "drafts"),
      operations: host.list<CaptainOperationView>("captain", "operations"),
      routines: host.list<RoutineSummary>("routines"),
    });

  const counts = () => countInboxGroups(allItems());
  const filtered = () => filterInboxItems(allItems(), filter());

  // Preserve in-place selection when the currently selected item is resolved and leaves the list.
  let lastIndex = 0;
  effect(() => {
    const list = filtered();
    const { selected, nextIndex } = resolveInboxSelection(
      list,
      selectedId(),
      lastIndex,
    );
    lastIndex = nextIndex;
    if (selected && selected.id !== selectedId()) {
      selectedId.set(selected.id);
    }
  });

  const current = (): NextInboxItem | undefined => {
    const list = filtered();
    return resolveInboxSelection(list, selectedId(), lastIndex).selected;
  };

  const modalBlocked = computed(
    () => Boolean(pendingTaskRunConfirm()) || previewModalOpen(),
  );

  function moveSelection(delta: -1 | 1) {
    if (modalBlocked()) return;
    const next = stepInboxSelection(
      filtered(),
      current()?.id ?? selectedId(),
      delta,
    );
    if (!next) return;
    keyboardFocused.set(true);
    selectedId.set(next);
  }

  keymap.bind(
    {
      up: () => moveSelection(-1),
      down: () => moveSelection(1),
    },
    { repeat: true, when: "notEditing" },
  );

  keymap.bind(
    "enter",
    () => {
      if (modalBlocked()) return;
      const item = current();
      if (item) openTarget(item);
    },
    { when: "notEditing" },
  );

  function tabLabel(label: string, count: number): string {
    return count > 0 ? `${label} ${count}` : label;
  }

  function rowSubtitle(item: NextInboxItem): string {
    const convName = item.conversationId
      ? host.conversation(item.conversationId)?.name
      : undefined;
    const agentName = item.agentId ? host.agent(item.agentId)?.name : undefined;
    return inboxItemSubtitle(item, text, { agentName, convName });
  }

  function openTarget(item: NextInboxItem) {
    if (item.taskId) {
      props.onOpenTaskInChat(item.conversationId, item.taskId);
      return;
    }
    if (item.variant === "draft") {
      props.onOpenConversation(item.message.conversationId, {
        messageId: item.message.id,
        seq: item.message.seq,
        cardKey: `d:${item.message.id}`,
      });
      return;
    }
    if (item.variant === "question" && item.conversationId) {
      props.onOpenConversation(item.conversationId, {
        messageId:
          item.interaction.replyId ?? `tail:question:${item.interaction.id}`,
        cardKey: `q:${item.interaction.id}`,
      });
      return;
    }
    if (item.variant === "proposal") {
      const convId = item.conversationId ?? host.captainConversation()?.id;
      if (convId) {
        const msgId = item.operation.payload.messageId;
        props.onOpenConversation(convId, {
          messageId:
            typeof msgId === "string" && msgId.trim()
              ? msgId.trim()
              : `tail:proposal:${item.operation.id}`,
          cardKey: `p:${item.operation.id}`,
        });
      }
      return;
    }
    if (item.conversationId) {
      props.onOpenConversation(item.conversationId);
      return;
    }
    if (item.routineId) {
      props.onOpenRoutines(
        resolveRoutineDeepLink(item) ?? { routineId: item.routineId },
      );
    }
  }

  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const phoneDetailOpen = signal(Boolean(props.initialFocus));
  const showPhonePreview = () =>
    isPhone() && phoneDetailOpen() && Boolean(current());

  return (
    <View
      testID="next-inbox-page"
      style={{
        ...row,
        ...grow,
        alignItems: "stretch",
        backgroundColor: c().canvas,
        overflow: "hidden",
      }}
    >
      {/* Left tonal list column (full-width push root on phone) */}
      <If when={!showPhonePreview()}>
        <View
          testID="next-inbox-list"
          style={{
            width: isPhone() ? undefined : listColumnWidth,
            flex: isPhone() ? 1 : undefined,
            flexShrink: isPhone() ? undefined : 0,
            backgroundColor: isPhone()
              ? c().canvas
              : nextElevation(c()).recessed,
            borderLeftWidth: isPhone() ? 0 : border.hair,
            borderRightWidth:
              !isPhone() && nextElevation(c()).isDark ? border.hair : 0,
            borderColor: nextElevation(c()).isDark
              ? nextElevation(c()).railBorder
              : c().border,
            padding: listPadding,
            gap: space[8],
          }}
        >
          <View style={{ gap: space[8], flexShrink: 0 }}>
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                paddingVertical: space[2],
                paddingHorizontal: space[4],
              }}
            >
              <View style={{ ...row, gap: space[8] }}>
                <NextText variant="body" weight={weight.bold}>
                  {text("pending")}
                </NextText>
                <If when={allItems().length > 0}>
                  <View
                    testID="next-inbox-total-count"
                    style={{
                      paddingVertical: space[1],
                      paddingHorizontal: space[4],
                      borderRadius: radius.sm,
                      backgroundColor: c().selected,
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="mutedInk"
                      weight={weight.strong}
                      mono
                    >
                      {String(allItems().length)}
                    </NextText>
                  </View>
                </If>
              </View>
            </View>

            <Scroll horizontal scrollbar={false}>
              <SegControl<InboxFilterGroup>
                testID="next-inbox-filter"
                value={filter()}
                options={[
                  {
                    value: "all",
                    label: tabLabel(text("nextAll"), counts().all),
                  },
                  {
                    value: "question",
                    label: tabLabel(
                      text("nextInboxQuestionTab"),
                      counts().question,
                    ),
                  },
                  {
                    value: "proposal",
                    label: tabLabel(
                      text("nextInboxProposalTab"),
                      counts().proposal,
                    ),
                  },
                  {
                    value: "task",
                    label: tabLabel(text("nextInboxTaskTab"), counts().task),
                  },
                  {
                    value: "routine",
                    label: tabLabel(
                      text("nextInboxRoutineTab"),
                      counts().routine,
                    ),
                  },
                ]}
                onChange={(next) => {
                  filter.set(next);
                  selectedId.set("");
                }}
              />
            </Scroll>
          </View>

          <NextScroll
            style={{ ...grow, marginHorizontal: -listPadding }}
            scrollbar={false}
          >
            <View
              style={{
                gap: space[4],
                paddingHorizontal: listPadding,
                paddingTop: space[2],
                paddingBottom: space[8],
              }}
            >
              <If
                when={filtered().length > 0}
                else={
                  <NextEmptyState
                    testID="next-inbox-list-empty"
                    size="card"
                    load={load}
                    status={allItems().length > 0 ? "empty" : load.shown()}
                    loading={
                      <NextListSkeleton
                        label={uiText("loadingPending")}
                        compact
                        rows={4}
                      />
                    }
                    empty={{
                      title:
                        allItems().length > 0
                          ? uiText("pendingNoneOfKind")
                          : text("nextInboxAllDone"),
                      actions:
                        allItems().length > 0 && filter() !== "all"
                          ? [
                              {
                                label: text("nextAll"),
                                testID: "next-inbox-reset-filter",
                                onPress: () => {
                                  filter.set("all");
                                  selectedId.set("");
                                },
                              },
                            ]
                          : undefined,
                    }}
                  />
                }
              >
                <Each of={filtered()} key={(it) => it.id}>
                  {(it) => (
                    <InboxListRow
                      item={it()}
                      active={current()?.id === it().id}
                      keyboardFocused={keyboardFocused()}
                      subtitle={rowSubtitle(it())}
                      onSelect={() => {
                        keyboardFocused.set(false);
                        selectedId.set(it().id);
                        if (isPhone()) phoneDetailOpen.set(true);
                      }}
                      onOpenTarget={() => openTarget(it())}
                    />
                  )}
                </Each>
              </If>
            </View>
          </NextScroll>
        </View>
      </If>

      {/* Right Preview Pane (pushed full-width on phone) */}
      <If when={!isPhone() || showPhonePreview()}>
        <View style={{ ...grow, backgroundColor: c().canvas, minHeight: 0 }}>
          <If when={showPhonePreview()}>
            <View
              testID="next-inbox-phone-back-bar"
              style={{
                ...row,
                height: control.touch,
                paddingHorizontal: space[8],
                backgroundColor: c().canvas,
                borderBottomWidth: border.hair,
                borderColor: nextElevation(c()).railBorder,
                flexShrink: 0,
              }}
            >
              <View
                role="button"
                focusable
                accessibilityLabel={text("back")}
                onPress={() => phoneDetailOpen.set(false)}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.touch,
                  paddingHorizontal: space[8],
                  gap: space[4],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="back" sm />
                <NextText variant="small" weight={weight.medium}>
                  {text("pending")}
                </NextText>
              </View>
            </View>
          </If>
          <If
            when={current()}
            else={
              <View
                testID="next-inbox-empty"
                style={{
                  ...grow,
                  backgroundColor: c().canvas,
                }}
              >
                <NextEmptyState
                  testID="next-inbox-empty-state"
                  size="page"
                  load={load}
                  status={allItems().length > 0 ? "empty" : load.shown()}
                  loading={
                    <NextDetailSkeleton label={uiText("loadingPending")} />
                  }
                  error={{
                    title: uiText("pendingDidNotLoad"),
                    description: load.why(),
                    retry: () => load.retry(),
                    retrying: load.retrying(),
                  }}
                  empty={{
                    icon: "bell",
                    title:
                      allItems().length > 0
                        ? uiText("pendingNoneOfKind")
                        : uiText("pendingAllDone"),
                    description:
                      allItems().length === 0
                        ? uiText("pendingAllDoneDescription")
                        : undefined,
                  }}
                />
              </View>
            }
          >
            {(item) => (
              <NextInboxPreview
                item={item()}
                onOpenTarget={openTarget}
                onOpenTaskPage={props.onOpenTaskPage}
                onOpenRoutines={props.onOpenRoutines}
                onModalOpenChange={previewModalOpen.set}
              />
            )}
          </If>
        </View>
      </If>

      <NextTaskRunConfirm />
    </View>
  );
}
