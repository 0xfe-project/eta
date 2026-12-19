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
import { computed, effect, keymap, signal, View, windowSize } from "nsh";
import { uiText, useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { registerBackHandler } from "../../../shared/back-handler";
import {
  buildInboxItems,
  countInboxGroups,
  filterInboxItems,
  resolveInboxSelection,
  resolveRoutineDeepLink,
  stepInboxSelection,
} from "../../../shared/inbox-items";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { canHover } from "../../../shared/pointer";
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
  opacity,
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
  inboxKindSpec,
  NextInboxPreview,
} from "./inbox-preview";

const listColumnWidth = 312;
// design-value: concept v73 .tonal-list padding is 10px
const listPadding = 10;
// design-value: concept v73 .tonal-item horizontal padding is 10px
const itemPadX = 10;
// design-value: semantic kind dot inside calm 2-line inbox row
const kindDotSize = 6;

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
  const kind = () => inboxKindSpec(props.item, text, c());

  const prBadge = () =>
    props.item.variant === "review" || props.item.variant === "blocked"
      ? props.item.task.pullRequest
      : undefined;

  const checkGlyph = (checks: "pass" | "fail" | "pending" | "none") => {
    if (checks === "pass") return { sym: "✓", tone: "green" as const };
    if (checks === "fail") return { sym: "×", tone: "red" as const };
    if (checks === "pending") return { sym: "·", tone: "warningInk" as const };
    return null;
  };

  return (
    <View
      onMouseEnter={() => hovered.set(canHover)}
      onMouseLeave={() => hovered.set(false)}
      style={{ position: "relative" }}
    >
      <View
        testID={`next-inbox-row-${props.item.id}`}
        role="option"
        focusable
        accessibilityLabel={inboxItemTitle(props.item)}
        accessibilityState={{ selected: props.active }}
        onPress={props.onSelect}
        activeStyle={{ opacity: opacity.hover }}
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
                backgroundColor: hovered() ? c().selectedSoft : "transparent",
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
        {/* Line 1: 16px avatar + 6px semantic kind dot + bold title + tabular relativeTime */}
        <View style={{ ...row, gap: space[4], minWidth: 0 }}>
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
              width: kindDotSize,
              height: kindDotSize,
              borderRadius: radius.sm,
              backgroundColor: kind().dotColor,
              flexShrink: 0,
            }}
          />

          <NextText
            variant="small"
            weight={weight.strong}
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {inboxItemTitle(props.item)}
          </NextText>

          <View
            style={{
              flexShrink: 0,
              paddingLeft: space[4],
              opacity: hovered() ? 0 : 1,
            }}
          >
            <NextText variant="caption" tone="faint" mono tabular>
              {relativeTime(props.item.timestamp)}
            </NextText>
          </View>
        </View>

        {/* Line 2: provenance subtitle + compact deliverable PR chip */}
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            paddingLeft: space[20],
            minWidth: 0,
          }}
        >
          <NextText
            variant="caption"
            tone="muted"
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {props.subtitle}
          </NextText>

          <If when={prBadge()}>
            {(pr) => {
              const glyph = () => checkGlyph(pr().checks);
              return (
                <View
                  testID={`next-inbox-row-pr-${pr().number}`}
                  style={{
                    ...row,
                    gap: space[2],
                    paddingVertical: space[1],
                    paddingHorizontal: space[4],
                    borderRadius: radius.sm,
                    backgroundColor: props.active
                      ? nextElevation(c()).recessed
                      : c().selected,
                    flexShrink: 0,
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={weight.medium}
                    mono
                    tabular
                  >
                    {`#${pr().number}`}
                  </NextText>
                  <If when={glyph()}>
                    {(g) => (
                      <NextText
                        variant="caption"
                        tone={g().tone}
                        weight={weight.bold}
                        mono
                      >
                        {g().sym}
                      </NextText>
                    )}
                  </If>
                </View>
              );
            }}
          </If>
        </View>
      </View>

      {/* Sibling 24x24px quick-open trigger (never nested inside role="option") */}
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
          justifyContent: "center",
          position: "absolute",
          top: space[4],
          right: space[8],
          width: control.sm,
          height: control.sm,
          borderRadius: radius.md,
          ...nextElevation(c()).cardStyle,
          opacity: hovered() ? 1 : 0,
          pointerEvents: hovered() ? "auto" : "none",
          cursor: hovered() ? "pointer" : "default",
        }}
      >
        <KubaiIcon name="external" sm tone="mutedInk" />
      </View>
    </View>
  );
}

/**
 * Desktop Inbox (待处理) page:
 * - Calm 312px recessed `role="listbox"` rail with short filter tabs & tabular counts
 * - 2-line rows without 5-hue pill boxes, sibling 24×24px `↗` quick-open trigger
 * - Keyboard-first `j`/`k` + `↑`/`↓` + `Enter` triage with in-place focus continuity
 * - Full-width push navigation on phone viewports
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
  const markingRoutinesRead = signal(false);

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

  const unseenRoutines = () =>
    allItems().filter(
      (item): item is Extract<NextInboxItem, { variant: "routine" }> =>
        item.variant === "routine",
    );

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

  const currentSelection = () =>
    resolveInboxSelection(filtered(), selectedId(), lastIndex);

  const current = (): NextInboxItem | undefined => currentSelection().selected;
  const currentIndex = (): number => currentSelection().nextIndex;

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
      k: () => moveSelection(-1),
      j: () => moveSelection(1),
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

  async function markAllRoutinesRead() {
    const routines = unseenRoutines();
    if (!routines.length || markingRoutinesRead()) return;
    markingRoutinesRead.set(true);
    try {
      await host.action(async () => {
        for (const item of routines) {
          await host.call("routines", "seen", { routineId: item.routine.id });
        }
      });
    } finally {
      markingRoutinesRead.set(false);
    }
  }

  function tabLabel(label: string, count: number): string {
    if (count <= 0) return label;
    return `${label} ${count > 99 ? "99+" : count}`;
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
  registerBackHandler({
    priority: "detail",
    enabled: showPhonePreview,
    onBack: () => {
      phoneDetailOpen.set(false);
      return true;
    },
  });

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
            borderRightWidth: isPhone() ? 0 : border.hair,
            borderColor: nextElevation(c()).isDark
              ? nextElevation(c()).railBorder
              : c().border,
            paddingHorizontal: listPadding,
            paddingBottom: listPadding,
            gap: space[8],
          }}
        >
          <View style={{ gap: space[4], flexShrink: 0 }}>
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                height: control.touch,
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
                      tabular
                    >
                      {String(allItems().length)}
                    </NextText>
                  </View>
                </If>
              </View>

              <If when={unseenRoutines().length > 0}>
                <View
                  testID="next-inbox-mark-routines-read"
                  role="button"
                  focusable
                  accessibilityLabel={text("nextInboxMarkRoutinesRead")}
                  accessibilityState={{
                    disabled: markingRoutinesRead(),
                    busy: markingRoutinesRead(),
                  }}
                  onPress={() => void markAllRoutinesRead()}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    justifyContent: "center",
                    width: control.sm,
                    height: control.sm,
                    borderRadius: radius.md,
                    opacity: markingRoutinesRead() ? opacity.disabled : 1,
                    cursor: markingRoutinesRead() ? "default" : "pointer",
                  }}
                >
                  <KubaiIcon name="check" sm tone="mutedInk" />
                </View>
              </If>
            </View>

            <SegControl<InboxFilterGroup>
              testID="next-inbox-filter"
              value={filter()}
              options={[
                {
                  value: "all",
                  label: text("nextAll"),
                  meta: counts().all > 0 ? counts().all : undefined,
                },
                {
                  value: "question",
                  label: text("nextInboxQuestionTab"),
                  meta: counts().question > 0 ? counts().question : undefined,
                },
                {
                  value: "task",
                  label: text("nextInboxTaskTab"),
                  meta: counts().task > 0 ? counts().task : undefined,
                },
                {
                  value: "other",
                  label: text("nextInboxOtherTab"),
                  meta: counts().other > 0 ? counts().other : undefined,
                },
              ]}
              onChange={(next) => {
                filter.set(next);
                selectedId.set("");
              }}
              style={{ alignSelf: "stretch" }}
            />
          </View>

          <NextScroll
            style={{ ...grow, marginHorizontal: -listPadding }}
            scrollbar={false}
          >
            <View
              role="listbox"
              accessibilityLabel={text("pending")}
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
                index={currentIndex()}
                total={filtered().length}
                onPrev={() => moveSelection(-1)}
                onNext={() => moveSelection(1)}
                onOpenTarget={openTarget}
                onOpenTaskPage={props.onOpenTaskPage}
                onOpenRoutines={props.onOpenRoutines}
                onModalOpenChange={(open) => previewModalOpen.set(open)}
              />
            )}
          </If>
        </View>
      </If>

      {/* Shared confirmation dialog for Quick Mark Done / Quick Rerun */}
      <NextTaskRunConfirm />
    </View>
  );
}
