import type {
  AttachmentView,
  ConversationResults,
  MessageView,
} from "@eta/client-contracts";
import type { MentionRef } from "@eta/client-contracts/composer-markdown";
import type { ViewStyle } from "nsh";
import type { light } from "../../../shared/theme";
import { pasteBlocksOf } from "@eta/client-contracts/composer-draft";
import { effect, signal, View } from "nsh";
import { Input, Popover } from "nsh/base";
import { uiText } from "../../../i18n";
import { clock, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import { border, opacity, radius, space, weight } from "../../../shared/tokens";
import { NextMarkdown, NextText } from "../../ui";

// design-value: matching legacy insert popoverWidth (288px)
const popoverWidth = 288;
// design-value: matching legacy insert editorHeight bounds (72px..160px)
const editorMinHeight = 72;
// design-value: matching legacy insert editorHeight bounds (72px..160px)
const editorMaxHeight = 160;
// design-value: concept v73 .comp-textarea is 13.5px (snapped to 14px)
const inputFontSize = 14;
const inputLineHeight = 20;

function insertDraftKey(
  origin: string | undefined,
  conversationId: string,
  messageId: string,
): string {
  return JSON.stringify([origin ?? "", conversationId, messageId]);
}

/**
 * Next UI steer/insert popover composer: displays target agent name(s), preserves per-message
 * draft across close/reopen, submits on Enter or button press with idempotent `clientId`, and
 * surfaces wire errors inline.
 */
function NextInsertPopover(props: {
  message: MessageView;
  recipients: () => string[];
  initialRecipients: string[];
  drafts: Map<string, string>;
  onClose: () => void;
  onLate?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const key = insertDraftKey(
    host.address()?.origin,
    props.message.conversationId,
    props.message.id,
  );
  const draft = signal(props.drafts.get(key) ?? "");
  const sending = signal(false);
  const error = signal("");
  const targets = signal(props.initialRecipients);

  effect(() => {
    const live = props.recipients();
    if (live.length > 0) targets.set(live);
  });

  /** One id per wording, so a retry of the same words is the same message. */
  let attempt: { text: string; id: string } | undefined;

  async function send() {
    const content = draft().trim();
    if (!content || sending() || host.state().status !== "open") return;
    if (attempt?.text !== content) {
      attempt = { text: content, id: crypto.randomUUID() };
    }
    sending.set(true);
    error.set("");
    try {
      const result = await host.call<ConversationResults["send"]>(
        "conversations",
        "send",
        {
          conversationId: props.message.conversationId,
          text: content,
          into: props.message.id,
          mentions: targets(),
          mode: "steer",
          clientId: attempt.id,
        },
      );
      props.drafts.delete(key);
      draft.set("");
      attempt = undefined;
      if (result.message.data.into !== props.message.id) props.onLate?.();
      props.onClose();
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      sending.set(false);
    }
  }

  const names = () =>
    targets()
      .map((id) => host.agent(id)?.name ?? id)
      .join(", ");

  const canSend = () =>
    draft().trim().length > 0 && host.state().status === "open";

  return (
    <View
      testID="next-insert-popover"
      style={{
        width: popoverWidth,
        padding: space[8],
        gap: space[8],
      }}
    >
      <Input
        testID="next-insert-input"
        accessibilityLabel={uiText("insertMessage")}
        value={draft()}
        onChange={({ value }) => {
          props.drafts.set(key, value);
          draft.set(value);
          error.set("");
        }}
        multiline
        submitBehavior="submit"
        onSubmit={() => void send()}
        autoFocus
        placeholder={uiText("addToThisTurn")}
        style={{
          minHeight: editorMinHeight,
          maxHeight: editorMaxHeight,
          paddingVertical: space[8],
          paddingHorizontal: space[8],
          borderRadius: radius.md,
          ...nextElevation(c()).surfaceStyle,
          fontFamily: fontFamily(fonts().interface, nextSansFont),
          fontSize: inputFontSize,
          lineHeight: inputLineHeight,
          color: c().ink,
          placeholderColor: c().faint,
        }}
      />

      <If when={error()}>
        <View testID="next-insert-error">
          <NextText variant="caption" tone="red">
            {error()}
          </NextText>
        </View>
      </If>

      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <View testID="next-insert-targets" style={{ flex: 1, minWidth: 0 }}>
          <NextText variant="caption" tone="muted" lines={1}>
            {uiText("insertHint", { names: names() })}
          </NextText>
        </View>
        <View
          testID="next-insert-submit-btn"
          role="button"
          accessibilityLabel={uiText("insert")}
          accessibilityState={{ disabled: !canSend() || sending() }}
          onPress={() => void send()}
          hoverStyle={canSend() ? { opacity: opacity.muted } : undefined}
          focusVisibleStyle={focusRing(c())}
          style={{
            paddingVertical: space[4],
            paddingHorizontal: space[12],
            borderRadius: radius.md,
            backgroundColor: canSend() ? c().button : c().selected,
            opacity: sending() ? opacity.disabled : 1,
            cursor: canSend() ? "pointer" : "default",
            flexShrink: 0,
          }}
        >
          <NextText
            variant="caption"
            tone={canSend() ? "buttonInk" : "muted"}
            weight={weight.strong}
          >
            {uiText("insert")}
          </NextText>
        </View>
      </View>
    </View>
  );
}

/**
 * Insert ("插话") trigger button and anchored popover for an active anchor message.
 */
export function NextInsertTrigger(props: {
  message: MessageView;
  recipients: string[];
  open: boolean;
  align?: "start" | "end";
  drafts: Map<string, string>;
  onOpen: () => void;
  onClose: () => void;
  onLate?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const canInsert = () =>
    host.state().status === "open" && props.recipients.length > 0;

  return (
    <If when={canInsert() || props.open}>
      <Popover
        open={props.open}
        placement="bottom"
        align={props.align ?? "end"}
        offset={space[4]}
        margin={space[8]}
        onOpenChange={(event) => {
          if (event.open) props.onOpen();
          else props.onClose();
        }}
        popupStyle={{
          borderRadius: radius.lg,
          ...nextElevation(c()).cardStyle,
          boxShadow: [...nextElevation(c()).shadow.float],
        }}
        trigger={
          <View
            testID={`next-insert-btn-${props.message.id}`}
            role="button"
            accessibilityLabel={uiText("insert")}
            accessibilityState={{ expanded: props.open }}
            hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              paddingVertical: space[2],
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              ...nextElevation(c()).surfaceStyle,
              ...(props.open
                ? { backgroundColor: nextElevation(c()).cardActive }
                : {}),
              cursor: "pointer",
            }}
          >
            <NextText
              variant="caption"
              tracking="caps"
              tone={props.open ? "ink" : "muted"}
              weight={weight.medium}
              style={{ textTransform: "uppercase" }}
            >
              {uiText("insert")}
            </NextText>
          </View>
        }
      >
        <NextInsertPopover
          message={props.message}
          initialRecipients={props.recipients}
          recipients={() => props.recipients}
          drafts={props.drafts}
          onClose={props.onClose}
          onLate={props.onLate}
        />
      </Popover>
    </If>
  );
}

/**
 * Layout and hairline divider styles for each folded `data.into` addition row.
 * Inline mode (inside a user bubble) always separates rows from the message above;
 * standalone mode adds a hairline `c.border` divider only between subsequent rows.
 */
export function insertedAdditionRowStyle(
  c: typeof light,
  opts: { inline: boolean; index: number },
): ViewStyle {
  const showDivider = opts.inline || opts.index > 0;
  return {
    gap: space[2],
    ...(showDivider
      ? {
          ...(opts.inline ? { marginTop: space[8] } : {}),
          paddingTop: space[8],
          borderTopWidth: border.hair,
          borderColor: c.border,
        }
      : {}),
  };
}

/**
 * Folded `data.into` inserted messages rendered either inline inside a user bubble
 * or as a standalone tonal block underneath an agent/review/proposal anchor.
 */
export function NextInsertedAdditions(props: {
  additions: MessageView[];
  mentionRefs: MentionRef[];
  attachedFiles: (message: MessageView) => AttachmentView[];
  inline?: boolean;
}) {
  const c = colors();
  return (
    <If when={props.additions.length > 0}>
      <View
        testID="next-inserted-additions"
        style={
          props.inline
            ? { width: "100%" }
            : {
                ...nextElevation(c()).surfaceStyle,
                borderRadius: radius.md,
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                gap: space[8],
              }
        }
      >
        <Each of={props.additions} key={(addition) => addition.id}>
          {(addition, index) => (
            <View
              testID={`next-inserted-addition-${addition().id}`}
              style={insertedAdditionRowStyle(c(), {
                inline: Boolean(props.inline),
                index: index(),
              })}
            >
              <NextText variant="caption" tone="muted">
                {uiText("inserted", {
                  clock: clock(addition().createdAt),
                })}
              </NextText>
              <NextMarkdown
                text={{
                  text: addition().text ?? "",
                  blocks: pasteBlocksOf(
                    addition().data ?? {},
                    addition().text ?? "",
                  ),
                  mentions: props.mentionRefs,
                  files: props.attachedFiles(addition()),
                }}
              />
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}
