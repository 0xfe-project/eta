import type {
  CaptainOperationView,
  RoutineSummary,
} from "@eta/client-contracts";
import type {
  InboxFilterGroup,
  NextInboxItem,
} from "../../../shared/inbox-items";
import { signal, View } from "nsh";
import { useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import { buildInboxItems, filterInboxItems } from "../../../shared/inbox-items";
import {
  colors,
  focusRing,
  grow,
  isDarkCanvas,
  row,
} from "../../../shared/theme";
import {
  avatar,
  border,
  nextShadow,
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
  onSelect: () => void;
  onOpenTarget: () => void;
}) {
  const c = colors();
  const text = useText();
  const hovered = signal(false);

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;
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
        backgroundColor: props.active
          ? c().canvas
          : hovered()
            ? c().selectedSoft
            : "transparent",
        boxShadow: props.active ? [...shadowSet().btn] : [],
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <View style={{ ...row, gap: space[8] }}>
          <If
            when={props.item.variant !== "proposal" ? props.item.agentId : null}
            else={<CaptainBloomAvatar size={avatar.sm} />}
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
              hoverStyle={{ backgroundColor: c().canvas }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[2],
                paddingVertical: space[2],
                paddingHorizontal: space[4],
                borderRadius: radius.md,
                backgroundColor: c().surface,
                boxShadow: [...shadowSet().btn],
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
        {inboxItemSubtitle(props.item, text)}
      </NextText>
    </View>
  );
}

/**
 * Desktop Inbox (待处理) page matching concept v73:
 * - Dual-sidebar preview layout (`1px solid var(--border)` divider between adjacent `surface` panes)
 * - Clean interactive resolution controls for all 5 real host variants
 * - Fast one-click `打开` jump to group chat + docked task right sidebar
 */
export function NextInboxPage(props: {
  onOpenTaskInChat: (conversationId: string | null, taskId: string) => void;
  onOpenConversation: (conversationId: string) => void;
  onOpenTaskPage: (taskId: string) => void;
  onOpenRoutines: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const filter = signal<InboxFilterGroup>("all");
  const selectedId = signal("");

  follow(() => "routines");

  const allItems = () =>
    buildInboxItems({
      pending: host.pending(),
      tasks: host.tasks(),
      operations: host.list<CaptainOperationView>("captain", "operations"),
      routines: host.list<RoutineSummary>("routines"),
    });

  const filtered = () => filterInboxItems(allItems(), filter());

  const current = (): NextInboxItem | undefined => {
    const list = filtered();
    if (!list.length) return undefined;
    const sel = selectedId();
    return list.find((it) => it.id === sel) ?? list[0];
  };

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
          backgroundColor: c().surface,
          borderLeftWidth: border.hair,
          borderColor: c().border,
          padding: listPadding,
          gap: space[8],
        }}
      >
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            paddingVertical: space[2],
            paddingHorizontal: space[4],
            flexShrink: 0,
          }}
        >
          <NextText variant="body" weight={weight.bold}>
            {text("pending")}
          </NextText>
          <SegControl<InboxFilterGroup>
            testID="next-inbox-filter"
            value={filter()}
            options={[
              { value: "all", label: text("nextAll") },
              { value: "question", label: text("nextInboxQuestionTab") },
              { value: "task", label: text("nextInboxTaskTab") },
              { value: "other", label: text("nextInboxOtherTab") },
            ]}
            onChange={filter.set}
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
                  }}
                >
                  <NextText variant="small" tone="muted">
                    {text("nextInboxAllDone")}
                  </NextText>
                </View>
              }
            >
              <Each of={filtered()} key={(it) => it.id}>
                {(it) => (
                  <InboxListRow
                    item={it()}
                    active={current()?.id === it().id}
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
            }}
          >
            <NextText variant="body" tone="muted">
              {text("nextInboxEmpty")}
            </NextText>
          </View>
        }
      >
        {(item) => (
          <NextInboxPreview
            item={item()}
            onOpenTarget={openTarget}
            onOpenTaskPage={props.onOpenTaskPage}
          />
        )}
      </If>
    </View>
  );
}
