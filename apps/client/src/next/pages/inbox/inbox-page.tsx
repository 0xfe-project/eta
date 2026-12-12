import type {
  CaptainOperationView,
  RoutineSummary,
} from "@eta/client-contracts";
import type {
  InboxFilterGroup,
  NextInboxItem,
} from "../../../shared/inbox-items";
import { effect, signal, View } from "nsh";
import { uiText, useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import {
  buildInboxItems,
  countInboxGroups,
  filterInboxItems,
  resolveInboxSelection,
} from "../../../shared/inbox-items";
import {
  colors,
  focusRing,
  grow,
  isDarkCanvas,
  nextElevation,
  row,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  NextScroll,
  NextText,
  SegControl,
  WinkfoldAvatar,
} from "../../ui";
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
              backgroundColor: hovered()
                ? nextElevation(c()).cardHover
                : "transparent",
            }),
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
              <WinkfoldAvatar seed={aid()} size={avatar.sm} shape="circle" />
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
          <If when={hovered() || props.active}>
            <View
              testID={`next-inbox-row-open-${props.item.id}`}
              role="button"
              accessibilityLabel={text("nextOpen")}
              onPress={() => {
                props.onOpenTarget();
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
                cursor: "pointer",
              }}
            >
              <NextText
                variant="caption"
                tone="mutedInk"
                weight={weight.medium}
              >
                {text("nextOpen")}
              </NextText>
              <KubaiIcon name="external" sm />
            </View>
          </If>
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
  onOpenConversation: (conversationId: string) => void;
  onOpenTaskPage: (taskId: string) => void;
  onOpenRoutines: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const filter = signal<InboxFilterGroup>("all");
  const selectedId = signal(props.initialFocus ?? "");

  effect(() => {
    const focus = props.initialFocus;
    if (focus) selectedId.set(focus);
  });

  follow(() => "routines");
  const load = useLoadState({ targets: () => ["inbox", "tasks"] });

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const allItems = () =>
    buildInboxItems({
      pending: host.pending(),
      tasks: host.tasks(),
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
    if (item.conversationId) {
      props.onOpenConversation(item.conversationId);
      return;
    }
    if (item.routineId) {
      props.onOpenRoutines();
    }
  }

  const emptyStatus = () => (allItems().length > 0 ? "empty" : load.shown());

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
      {/* Left tonal list column (`surface` with 1px border separating from left sidebar) */}
      <View
        testID="next-inbox-list"
        style={{
          width: listColumnWidth,
          flexShrink: 0,
          backgroundColor: nextElevation(c()).recessed,
          borderLeftWidth: border.hair,
          borderRightWidth: nextElevation(c()).isDark ? border.hair : 0,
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
                value: "task",
                label: tabLabel(text("nextInboxTaskTab"), counts().task),
              },
              {
                value: "other",
                label: tabLabel(text("nextInboxOtherTab"), counts().other),
              },
            ]}
            onChange={(next) => {
              filter.set(next);
              selectedId.set("");
            }}
          />
        </View>

        <NextScroll style={grow} scrollbar={false}>
          <View style={{ gap: space[4], paddingBottom: space[8] }}>
            <If
              when={filtered().length > 0}
              else={
                <View
                  style={{
                    paddingVertical: space[32],
                    paddingHorizontal: space[12],
                    alignItems: "center",
                    gap: space[8],
                  }}
                >
                  <NextText variant="small" tone="muted">
                    {allItems().length > 0
                      ? uiText("pendingNoneOfKind")
                      : emptyStatus() === "loading"
                        ? uiText("loadingPending")
                        : emptyStatus() === "error"
                          ? uiText("pendingDidNotLoad")
                          : text("nextInboxAllDone")}
                  </NextText>
                  <If when={allItems().length > 0 && filter() !== "all"}>
                    <View
                      testID="next-inbox-reset-filter"
                      role="button"
                      onPress={() => {
                        filter.set("all");
                        selectedId.set("");
                      }}
                      hoverStyle={{ backgroundColor: c().canvas }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().canvas,
                        boxShadow: [...shadowSet().btn],
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption" weight={weight.medium}>
                        {text("nextAll")}
                      </NextText>
                    </View>
                  </If>
                </View>
              }
            >
              <Each of={filtered()} key={(it) => it.id}>
                {(it) => (
                  <InboxListRow
                    item={it()}
                    active={current()?.id === it().id}
                    subtitle={rowSubtitle(it())}
                    onSelect={() => selectedId.set(it().id)}
                    onOpenTarget={() => openTarget(it())}
                  />
                )}
              </Each>
            </If>
          </View>
        </NextScroll>
      </View>

      {/* Right Preview Pane */}
      <If
        when={current()}
        else={
          <View
            testID="next-inbox-empty"
            style={{
              ...grow,
              backgroundColor: c().canvas,
              alignItems: "center",
              justifyContent: "center",
              padding: space[24],
              gap: space[8],
            }}
          >
            <If when={emptyStatus() === "error"}>
              <KubaiIcon name="warning" />
            </If>
            <NextText variant="body" weight={weight.medium} tone="mutedInk">
              {allItems().length > 0
                ? uiText("pendingNoneOfKind")
                : emptyStatus() === "loading"
                  ? uiText("loadingPending")
                  : emptyStatus() === "error"
                    ? uiText("pendingDidNotLoad")
                    : uiText("pendingAllDone")}
            </NextText>
            <If when={emptyStatus() === "error" && load.why()}>
              <NextText variant="small" tone="muted">
                {load.why()}
              </NextText>
            </If>
            <If when={allItems().length === 0 && emptyStatus() === "empty"}>
              <NextText variant="small" tone="muted">
                {uiText("pendingAllDoneDescription")}
              </NextText>
            </If>
            <If when={emptyStatus() === "error"}>
              <View
                testID="next-inbox-retry-btn"
                role="button"
                accessibilityState={{ busy: load.retrying() }}
                onPress={() => load.retry()}
                hoverStyle={{ opacity: opacity.hover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  height: control.md,
                  paddingHorizontal: space[12],
                  marginTop: space[4],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  boxShadow: [...shadowSet().primary],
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
          </View>
        }
      >
        {(item) => (
          <NextInboxPreview
            item={item()}
            onOpenTarget={openTarget}
            onOpenTaskPage={props.onOpenTaskPage}
            onOpenRoutines={props.onOpenRoutines}
          />
        )}
      </If>
    </View>
  );
}
