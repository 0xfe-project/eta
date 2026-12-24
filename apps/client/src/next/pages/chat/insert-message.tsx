import type { AttachmentView, MessageView } from "@eta/client-contracts";
import type { MentionRef } from "@eta/client-contracts/composer-markdown";
import type { ViewStyle } from "nsh";
import type { light } from "../../../shared/theme";
import { pasteBlocksOf } from "@eta/client-contracts/composer-draft";
import { View } from "nsh";
import { Popover } from "nsh/base";
import {
  createInsertInput,
  InsertInputField,
  openInsertDraft,
} from "../../../app/insert-input";
import { uiText } from "../../../i18n";
import { clock, useHost } from "../../../services/host";
import { registerBackHandler } from "../../../shared/back-handler";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { border, opacity, radius, space, weight } from "../../../shared/tokens";
import { NextChromeText, NextMarkdown, NextText } from "../../ui";

// design-value: matching legacy insert popoverWidth (288px)
const popoverWidth = 288;
const placeholderHeight = 120;
// design-value: matching legacy insert editorHeight bounds (72px..160px)
const editorMinHeight = 72;
// design-value: matching legacy insert editorHeight bounds (72px..160px)
const editorMaxHeight = 160;
const editorPad = {
  top: space[8],
  bottom: space[8],
  left: space[8],
  right: space[8],
};

/**
 * Next UI steer/insert popover composer: backed by shared `EtaEditor` (`createInsertInput`),
 * displays target agent name(s), folds long pastes, preserves per-message `eta.insert.v1.*` draft
 * across close/reopen, submits on Enter or button press with idempotent `clientId` and `blocks`.
 */
function NextInsertPopover(props: {
  message: MessageView;
  recipients: () => string[];
  initialRecipients: string[];
  onClose: () => void;
  onLate?: () => void;
}) {
  const host = useHost();
  const store = openInsertDraft(
    host.address()?.origin,
    props.message.conversationId,
    props.message.id,
  );
  return (
    <If
      when={store.ready()}
      else={<View style={{ width: popoverWidth, height: placeholderHeight }} />}
    >
      {() => <NextInsertBody {...props} store={store} />}
    </If>
  );
}

function NextInsertBody(props: {
  message: MessageView;
  recipients: () => string[];
  initialRecipients: string[];
  store: ReturnType<typeof openInsertDraft>;
  onClose: () => void;
  onLate?: () => void;
}) {
  const c = colors();
  const input = createInsertInput({
    message: props.message,
    recipients: props.recipients,
    initialRecipients: props.initialRecipients,
    store: props.store,
    onClose: props.onClose,
    onLate: props.onLate,
  });

  const canSend = () => input.canSend() && !input.sending();

  return (
    <View
      testID="next-insert-popover"
      style={{
        width: popoverWidth,
        padding: space[8],
        gap: space[8],
      }}
    >
      <If when={input.tooLong()}>
        <NextText variant="caption" tone="warningInk">
          {uiText("composerTooLong")}
        </NextText>
      </If>

      <InsertInputField
        controller={input}
        surface="next"
        testID="next-insert-input"
        label={uiText("insertMessage")}
        placeholder={uiText("addToThisTurn")}
        autoFocus
        variant="small"
        minHeight={editorMinHeight}
        maxHeight={editorMaxHeight}
        clip
        padding={editorPad}
        style={{
          borderRadius: radius.md,
          ...nextElevation(c()).surfaceStyle,
        }}
      />

      <If when={input.error()}>
        <View testID="next-insert-error">
          <NextText variant="caption" tone="red">
            {input.error()}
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
            {input.enterSends
              ? uiText("insertHint", { names: input.names() })
              : uiText("to", { join: input.names() })}
          </NextText>
        </View>
        <View
          testID="next-insert-submit-btn"
          role="button"
          accessibilityLabel={uiText("insert")}
          accessibilityState={{
            disabled: !canSend(),
            busy: input.sending(),
          }}
          onPress={() => void input.send()}
          hoverStyle={canSend() ? { opacity: opacity.muted } : undefined}
          focusVisibleStyle={focusRing(c())}
          style={{
            paddingVertical: space[4],
            paddingHorizontal: space[12],
            borderRadius: radius.md,
            backgroundColor: canSend() ? c().button : c().selected,
            opacity: input.sending() ? opacity.disabled : 1,
            cursor: canSend() ? "pointer" : "default",
            flexShrink: 0,
          }}
        >
          <NextChromeText>
            <NextText
              variant="caption"
              tone={canSend() ? "buttonInk" : "muted"}
              weight={weight.strong}
            >
              {uiText("insert")}
            </NextText>
          </NextChromeText>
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
  onOpen: () => void;
  onClose: () => void;
  onLate?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const canInsert = () =>
    host.state().status === "open" && props.recipients.length > 0;
  registerBackHandler({
    priority: "overlay",
    enabled: () => props.open,
    onBack: () => {
      props.onClose();
      return true;
    },
  });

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
            <NextChromeText>
              <NextText
                variant="caption"
                tracking="caps"
                tone={props.open ? "ink" : "muted"}
                weight={weight.medium}
                style={{ textTransform: "uppercase" }}
              >
                {uiText("insert")}
              </NextText>
            </NextChromeText>
          </View>
        }
      >
        <NextInsertPopover
          message={props.message}
          initialRecipients={props.recipients}
          recipients={() => props.recipients}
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
function insertedAdditionRowStyle(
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
            ? { width: "100%", minWidth: 0, overflow: "hidden" }
            : {
                ...nextElevation(c()).surfaceStyle,
                minWidth: 0,
                overflow: "hidden",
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
