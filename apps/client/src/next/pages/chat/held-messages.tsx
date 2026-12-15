import type {
  AttachmentView,
  ConversationResults,
  MessageView,
} from "@eta/client-contracts";
import type { ViewStyle } from "nsh";
import type { Outgoing } from "../../../shared/composer-draft";
import type { QueuedItem } from "../../../shared/held-queue";
import type { Delivery } from "../../../shared/outbox";
import type { light } from "../../../shared/theme";
import { fileSize } from "@eta/client-contracts/composer-draft";
import { computed, effect, keymap, signal, untracked, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { partitionHeldQueue } from "../../../shared/held-queue";
import { foldNext } from "../../../shared/motion";
import {
  attachmentsOf,
  formatWaitingNames,
  heldWokeIds,
} from "../../../shared/outbox";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextScroll, NextText } from "../../ui";

const MAX_NAMES = 3;
const expandedListMaxHeight = 280;

type Busy = "pull" | "drop";

export type HeldActionTone =
  | "secondary"
  | "destructive"
  | "destructiveOnTint"
  | "primary";

/**
 * Resting and hover button chrome for `NextHeldMessages` actions using Next tonal tokens.
 * Keeps `borderWidth: border.hair` constant across rest and hover so buttons never shift layout.
 */
export function heldActionButtonStyles(
  c: typeof light,
  tone: HeldActionTone,
  disabled = false,
): {
  style: ViewStyle;
  hoverStyle: ViewStyle | undefined;
  textTone: keyof typeof light;
  textWeight: number;
} {
  const el = nextElevation(c);
  const base: ViewStyle = {
    ...row,
    justifyContent: "center",
    height: control.sm,
    paddingHorizontal: space[8],
    borderRadius: radius.md,
    borderWidth: border.hair,
    opacity: disabled ? opacity.disabled : 1,
    cursor: disabled ? "default" : "pointer",
  };
  switch (tone) {
    case "primary":
      return {
        style: {
          ...base,
          backgroundColor: c.button,
          borderColor: c.button,
        },
        hoverStyle: disabled ? undefined : { opacity: opacity.hover },
        textTone: "buttonInk",
        textWeight: weight.strong,
      };
    case "destructive":
      return {
        style: {
          ...base,
          backgroundColor: c.redFill,
          borderColor: c.redFill,
        },
        hoverStyle: disabled ? undefined : { opacity: opacity.hover },
        textTone: "red",
        textWeight: weight.medium,
      };
    case "destructiveOnTint":
      // Failed outbox cards already use `backgroundColor: c.redFill`, so
      // Discard lifts onto the secondary tonal surface with red ink to keep
      // unmistakable button chrome instead of blending into the redFill card.
      return {
        style: {
          ...base,
          backgroundColor: el.isDark ? el.cardHover : c.surface,
          borderColor: el.isDark ? el.cardBorder : c.border,
        },
        hoverStyle: disabled
          ? undefined
          : { backgroundColor: el.isDark ? el.cardActive : c.selected },
        textTone: "red",
        textWeight: weight.medium,
      };
    case "secondary":
      return {
        style: {
          ...base,
          backgroundColor: el.isDark ? el.cardHover : c.surface,
          borderColor: el.isDark ? el.cardBorder : c.border,
        },
        hoverStyle: disabled
          ? undefined
          : { backgroundColor: el.isDark ? el.cardActive : c.selected },
        textTone: "ink",
        textWeight: weight.medium,
      };
  }
}

function dividerColor(c: typeof light): string {
  const el = nextElevation(c);
  return el.isDark ? el.cardBorder : c.border;
}

function collapseToggleStyles(
  c: typeof light,
  collapsed: boolean,
): {
  style: ViewStyle;
  hoverStyle: ViewStyle;
} {
  const el = nextElevation(c);
  return {
    style: {
      ...row,
      justifyContent: "space-between",
      gap: space[8],
      height: control.md,
      paddingHorizontal: space[12],
      backgroundColor: el.recessed,
      borderTopWidth: collapsed ? border.hair : 0,
      borderBottomWidth: collapsed ? 0 : border.hair,
      borderColor: dividerColor(c),
      cursor: "pointer",
    },
    hoverStyle: {
      backgroundColor: el.isDark ? el.cardHover : c.selected,
    },
  };
}

function spoken(
  key:
    | "queueLabel"
    | "queuePullBackLabel"
    | "queueDropLabel"
    | "sendFailedLabel"
    | "sendingQueuedLabel",
  text: string,
  files: readonly AttachmentView[],
) {
  const label = uiText(key, { text });
  return files.length
    ? label +
        uiText("queueFiles", {
          files: files.map((file) => file.name).join(uiText("queueSeparator")),
        })
    : label;
}

function AttachmentChips(props: { files: readonly AttachmentView[] }) {
  const c = colors();
  return (
    <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
      <Each of={props.files} key={(file) => file.id}>
        {(file) => (
          <View
            accessibilityLabel={uiText("queueFile", {
              name: file().name,
              size: fileSize(file().size),
            })}
            style={{
              ...row,
              gap: space[4],
              paddingVertical: space[2],
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              ...nextElevation(c()).surfaceStyle,
            }}
          >
            <KubaiIcon name="file" sm tone="muted" />
            <NextText variant="caption" tone="muted" lines={1}>
              {`${file().name} · ${fileSize(file().size)}`}
            </NextText>
          </View>
        )}
      </Each>
    </View>
  );
}

function HeldMessageCard(props: {
  id: string;
  message: MessageView;
  index: number;
  total: number;
  divider: boolean;
  busy: { id: string; kind: Busy } | undefined;
  formatNames: (ids: readonly string[]) => string;
  onTake: (message: MessageView, kind: Busy) => void;
}) {
  const c = colors();
  const id = props.id;
  const focused = signal(false);
  const mine = () =>
    props.busy?.id === id ? props.busy.kind : (undefined as Busy | undefined);
  const names = () => props.formatNames(heldWokeIds(props.message));
  const files = () => attachmentsOf(props.message);

  effect(() => {
    if (!focused()) return;
    return keymap.bind(
      {
        e: () => props.onTake(props.message, "pull"),
        delete: () => props.onTake(props.message, "drop"),
      },
      { when: "always" },
    );
  });

  const head = () => {
    const kind = mine();
    const where =
      props.index === 0
        ? uiText("queueWaitsFor", { names: names() })
        : uiText("queueAfterPrevious");
    const doing =
      kind === "pull"
        ? ` · ${uiText("queuePulling")}`
        : kind === "drop"
          ? ` · ${uiText("queueDropping")}`
          : "";
    return `${uiText("queueQueued")} · ${where}${doing}`;
  };

  const actionBtn = (
    testID: string,
    label: string,
    a11y: string,
    tone: HeldActionTone,
    press: () => void,
  ) => {
    const chrome = () => heldActionButtonStyles(c(), tone, Boolean(mine()));
    return (
      <View
        testID={testID}
        role="button"
        accessibilityLabel={a11y}
        accessibilityState={{ disabled: !!mine() }}
        onPress={() => {
          if (!mine()) press();
        }}
        hoverStyle={chrome().hoverStyle}
        focusVisibleStyle={focusRing(c())}
        style={chrome().style}
      >
        <NextText
          variant="caption"
          tone={chrome().textTone}
          weight={chrome().textWeight}
        >
          {label}
        </NextText>
      </View>
    );
  };

  return (
    <View
      testID={`next-held-item-${id}`}
      focusable
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      accessibilityLabel={spoken("queueLabel", props.message.text, files())}
      accessibilityState={{ busy: !!mine() }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        paddingHorizontal: space[12],
        paddingVertical: space[12],
        gap: space[4],
        backgroundColor: "transparent",
        borderTopWidth: props.divider ? border.hair : 0,
        borderColor: dividerColor(c()),
      }}
    >
      <View style={{ ...row, gap: space[8] }}>
        <NextText variant="caption" tone="muted" lines={1} style={{ flex: 1 }}>
          {head()}
        </NextText>
        <If when={props.total > 1 && !mine()}>
          <NextText variant="caption" tone="faint">
            {`${props.index + 1} / ${props.total}`}
          </NextText>
        </If>
      </View>
      <NextText variant="small" tone="ink" lines={2}>
        {props.message.text}
      </NextText>
      <If when={files().length > 0}>
        <AttachmentChips files={files()} />
      </If>
      <View style={{ ...row, paddingTop: space[4], gap: space[8] }}>
        {actionBtn(
          `next-held-pull-${id}`,
          uiText("queuePullBack"),
          spoken("queuePullBackLabel", props.message.text, files()),
          "secondary",
          () => props.onTake(props.message, "pull"),
        )}
        <View style={{ flex: 1 }} />
        {actionBtn(
          `next-held-drop-${id}`,
          uiText("queueDrop"),
          spoken("queueDropLabel", props.message.text, files()),
          "destructive",
          () => props.onTake(props.message, "drop"),
        )}
      </View>
    </View>
  );
}

function OutboxDeliveryCard(props: {
  id: string;
  delivery: Delivery;
  divider: boolean;
  formatNames: (ids: readonly string[]) => string;
  onRetry: (id: string) => void;
  onEdit: (message: Outgoing) => void;
  onDiscard: (id: string) => void;
}) {
  const c = colors();
  const id = props.id;
  const names = () => props.formatNames(props.delivery.waitsFor);
  const head = () => {
    if (props.delivery.failure) {
      return uiText("sendFailed", { reason: props.delivery.failure });
    }
    if (props.delivery.landed) {
      return `${uiText("queueQueued")} · ${uiText("queueWaitsFor", { names: names() })}`;
    }
    if (props.delivery.waitsFor.length > 0) {
      return `${uiText("sendingQueued")} · ${uiText("sendingWillQueue", { names: names() })}`;
    }
    return uiText("sendingMessage");
  };

  const actionLink = (
    testID: string,
    label: string,
    tone: HeldActionTone,
    press: () => void,
  ) => {
    const chrome = () => heldActionButtonStyles(c(), tone);
    return (
      <View
        testID={testID}
        role="button"
        accessibilityLabel={label}
        onPress={press}
        hoverStyle={chrome().hoverStyle}
        focusVisibleStyle={focusRing(c())}
        style={chrome().style}
      >
        <NextText
          variant="caption"
          tone={chrome().textTone}
          weight={chrome().textWeight}
        >
          {label}
        </NextText>
      </View>
    );
  };

  return (
    <View
      testID={`next-outbox-item-${id}`}
      accessibilityLabel={spoken(
        props.delivery.failure
          ? "sendFailedLabel"
          : props.delivery.landed
            ? "queueLabel"
            : "sendingQueuedLabel",
        props.delivery.message.text,
        props.delivery.message.attachments,
      )}
      style={{
        paddingHorizontal: space[12],
        paddingVertical: space[12],
        gap: space[4],
        backgroundColor: props.delivery.failure ? c().redFill : "transparent",
        borderTopWidth: props.divider ? border.hair : 0,
        borderColor: dividerColor(c()),
      }}
    >
      <NextText
        variant="caption"
        tone={props.delivery.failure ? "red" : "muted"}
        lines={1}
      >
        {head()}
      </NextText>
      <View
        style={{
          gap: space[4],
          opacity:
            props.delivery.failure || props.delivery.landed ? 1 : opacity.muted,
        }}
      >
        <NextText variant="small" tone="ink" lines={2}>
          {props.delivery.message.text}
        </NextText>
        <If when={props.delivery.message.attachments.length > 0}>
          <AttachmentChips files={props.delivery.message.attachments} />
        </If>
      </View>
      <If when={props.delivery.failure}>
        <View style={{ ...row, paddingTop: space[4], gap: space[8] }}>
          {actionLink(
            `next-outbox-retry-${id}`,
            uiText("retry"),
            "primary",
            () => props.onRetry(id),
          )}
          {actionLink(
            `next-outbox-edit-${id}`,
            uiText("edit"),
            "secondary",
            () => props.onEdit(props.delivery.message),
          )}
          {actionLink(
            `next-outbox-discard-${id}`,
            uiText("discard"),
            "destructiveOnTint",
            () => props.onDiscard(id),
          )}
        </View>
      </If>
    </View>
  );
}

function QueuedCards(props: {
  items: readonly QueuedItem[];
  heldTotal: number;
  busy: { id: string; kind: Busy } | undefined;
  formatNames: (ids: readonly string[]) => string;
  onTake: (message: MessageView, kind: Busy) => void;
  onRetry: (id: string) => void;
  onEdit: (message: Outgoing) => void;
  onDiscard: (id: string) => void;
}) {
  return (
    <Each of={props.items} key={(item) => `${item.kind}:${item.id}`}>
      {(item, idx) => {
        const initial = item();
        if (initial.kind === "held") {
          const heldItem = () => {
            const next = item();
            return next.kind === "held" ? next : initial;
          };
          return (
            <HeldMessageCard
              id={initial.id}
              message={heldItem().message}
              index={heldItem().heldIndex}
              total={props.heldTotal}
              divider={idx() > 0}
              busy={props.busy}
              formatNames={props.formatNames}
              onTake={props.onTake}
            />
          );
        }
        const sendingItem = () => {
          const next = item();
          return next.kind === "sending" ? next : initial;
        };
        return (
          <OutboxDeliveryCard
            id={initial.id}
            delivery={sendingItem().delivery}
            divider={idx() > 0}
            formatNames={props.formatNames}
            onRetry={props.onRetry}
            onEdit={props.onEdit}
            onDiscard={props.onDiscard}
          />
        );
      }}
    </Each>
  );
}

function CollapseToggle(props: {
  collapsed: boolean;
  count: number;
  onToggle: () => void;
}) {
  const c = colors();
  const chrome = () => collapseToggleStyles(c(), props.collapsed);
  const label = () =>
    props.collapsed
      ? uiText("queueMoreCollapsed", { count: props.count })
      : uiText("queueExpandedHeader", { count: props.count });
  const action = () =>
    uiText(props.collapsed ? "queueExpand" : "queueCollapse");
  return (
    <View
      testID="next-held-collapse-toggle"
      role="button"
      accessibilityLabel={`${label()} · ${action()}`}
      accessibilityState={{ expanded: !props.collapsed }}
      onPress={props.onToggle}
      hoverStyle={chrome().hoverStyle}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={chrome().style}
    >
      <NextText
        variant="caption"
        tone="mutedInk"
        weight={weight.medium}
        lines={1}
        style={{ flex: 1 }}
      >
        {label()}
      </NextText>
      <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
        <NextText variant="caption" tone="muted" weight={weight.medium}>
          {action()}
        </NextText>
        <KubaiIcon
          name="down"
          sm
          tone="muted"
          rotateDeg={props.collapsed ? 0 : 180}
        />
      </View>
    </View>
  );
}

/**
 * Next UI in-flow queue & outbox card above the composer:
 * - Held messages waiting on busy agents (`timeline.held`) with Pull back to edit & Delete
 * - Outgoing / failed deliveries (`deliveries`) with waitsFor status, Retry, Edit, and Discard
 * - Auto-collapses when 2+ queued/in-flight items accumulate while keeping failed cards visible
 */
export function NextHeldMessages(props: {
  messages: MessageView[];
  sending: Delivery[];
  conversationId: string;
  onPullBack: (message: MessageView) => void;
  onRetry: (id: string) => void;
  onEdit: (message: Outgoing) => void;
  onDiscard: (id: string) => void;
  onSettled?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const busy = signal<{ id: string; kind: Busy } | undefined>(undefined);
  const notice = signal("");
  const expanded = signal(false);

  effect(() => {
    if (!notice()) return;
    const timer = setTimeout(() => notice.set(""), 6000);
    return () => clearTimeout(timer);
  });

  const partition = computed(() =>
    partitionHeldQueue(props.messages, props.sending, expanded()),
  );

  let lastConversationId = props.conversationId;
  effect(() => {
    const convChanged = props.conversationId !== lastConversationId;
    if (convChanged) lastConversationId = props.conversationId;
    const canCollapse = partition().collapsible;
    if (convChanged || !canCollapse) {
      untracked(() => {
        if (expanded()) expanded.set(false);
        if (convChanged) notice.set("");
      });
    }
  });

  const nameOf = (agentId: string) => host.agent(agentId)?.name ?? agentId;
  const formatNames = (ids: readonly string[]) =>
    formatWaitingNames(ids, nameOf, {
      maxNames: MAX_NAMES,
      themLabel: uiText("queueThem"),
      separator: uiText("queueSeparator"),
    });

  const inFlight = new Set<string>();

  async function take(message: MessageView, kind: Busy) {
    if (inFlight.has(message.id)) return;
    inFlight.add(message.id);
    busy.set({ id: message.id, kind });
    notice.set("");
    try {
      const answer = await host.call<ConversationResults["recall"]>(
        "conversations",
        "recall",
        { conversationId: props.conversationId, messageId: message.id },
      );
      if (!answer.recalled) {
        notice.set(
          uiText("queueTaken", { names: formatNames(heldWokeIds(message)) }),
        );
      } else if (kind === "pull") {
        props.onPullBack(message);
      }
    } catch (error) {
      notice.set(
        uiText(kind === "pull" ? "queuePullFailed" : "queueDropFailed", {
          reason: problemText(error),
        }),
      );
    } finally {
      inFlight.delete(message.id);
      busy.set(undefined);
      props.onSettled?.();
    }
  }

  const hasFollowingItems = () =>
    partition().queuedCount > 0 || partition().failed.length > 0;

  return (
    <If
      when={props.messages.length > 0 || props.sending.length > 0 || notice()}
    >
      <View
        testID="next-held-messages"
        role="list"
        accessibilityLabel={uiText("queueLane")}
        style={{
          ...nextElevation(c()).cardStyle,
          borderRadius: radius.lg,
          overflow: "hidden",
        }}
      >
        <If when={notice()}>
          <View
            testID="next-held-notice"
            role="alert"
            style={{
              ...row,
              gap: space[8],
              paddingHorizontal: space[12],
              paddingVertical: space[8],
              backgroundColor: c().warningFill,
              borderBottomWidth: hasFollowingItems() ? border.hair : 0,
              borderColor: dividerColor(c()),
            }}
          >
            <KubaiIcon name="warning" sm tone="warningInk" />
            <NextText variant="small" tone="warningInk" style={{ flex: 1 }}>
              {notice()}
            </NextText>
          </View>
        </If>

        <If when={partition().queuedCount > 0}>
          <If
            when={partition().collapsible && expanded()}
            else={
              <View>
                <QueuedCards
                  items={partition().visibleQueued}
                  heldTotal={props.messages.length}
                  busy={busy()}
                  formatNames={formatNames}
                  onTake={(message, kind) => void take(message, kind)}
                  onRetry={props.onRetry}
                  onEdit={props.onEdit}
                  onDiscard={props.onDiscard}
                />
                <If when={partition().collapsible}>
                  <CollapseToggle
                    collapsed
                    count={partition().hiddenCount}
                    onToggle={() => {
                      foldNext();
                      expanded.set(true);
                    }}
                  />
                </If>
              </View>
            }
          >
            <View>
              <CollapseToggle
                collapsed={false}
                count={partition().queuedCount}
                onToggle={() => {
                  foldNext();
                  expanded.set(false);
                }}
              />
              <NextScroll
                testID="next-held-scroll"
                style={{ maxHeight: expandedListMaxHeight }}
                scrollbar={false}
              >
                <QueuedCards
                  items={partition().visibleQueued}
                  heldTotal={props.messages.length}
                  busy={busy()}
                  formatNames={formatNames}
                  onTake={(message, kind) => void take(message, kind)}
                  onRetry={props.onRetry}
                  onEdit={props.onEdit}
                  onDiscard={props.onDiscard}
                />
              </NextScroll>
            </View>
          </If>
        </If>

        <Each of={partition().failed} key={(entry) => entry.message.id}>
          {(entry, idx) => (
            <OutboxDeliveryCard
              id={entry().message.id}
              delivery={entry()}
              divider={partition().queuedCount > 0 || idx() > 0}
              formatNames={formatNames}
              onRetry={props.onRetry}
              onEdit={props.onEdit}
              onDiscard={props.onDiscard}
            />
          )}
        </Each>
      </View>
    </If>
  );
}
