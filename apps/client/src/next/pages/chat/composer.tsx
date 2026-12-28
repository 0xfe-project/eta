import type { MemberView, MessageView } from "@eta/client-contracts";
import type { ChatWidth } from "../../../shared/appearance-types";
import type { Delivery } from "../../../shared/outbox";
import { computed, keyboardFrame, platform, View, windowSize } from "nsh";
import {
  ChatInputField,
  createChatInput,
  openComposerDraft,
  retryOutgoing,
} from "../../../app/chat-input";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { chatMaxWidth } from "../../../shared/appearance-types";
import { filterRegularMembers } from "../../../shared/member-status";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { canHover } from "../../../shared/pointer";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  createComposerAccessoryId,
  KubaiIcon,
  NextComposerAccessory,
  NextText,
  WinkfoldAvatar,
} from "../../ui";
import { NextHeldMessages } from "./held-messages";

// design-value: concept v73 .recip-chip avatar is 16px
const recipientAvatarSize = 16;
const editorMinHeight = 24;
const editorPad = { top: space[4], bottom: space[4], left: 0, right: 0 };

export interface NextComposerProps {
  conversationId: string;
  chatWidth?: ChatWidth;
  name?: string;
  members: MemberView[];
  steward?: string | null;
  group?: boolean;
  kind?: string;
  projectId?: string;
  writing?: boolean;
  blocked?: "archived" | "empty";
  onResolveBlock?: () => void;
  held?: MessageView[];
  sending?: Delivery[];
  widgetDraft?: { conversationId: string; text: string } | undefined;
  quote?: { conversationId: string; text: string } | undefined;
  disabled?: boolean;
}

function NextComposerSession(props: NextComposerProps) {
  const host = useHost();
  const origin = host.address()?.origin ?? "";
  const store = openComposerDraft(origin, props.conversationId);
  return (
    <If when={store.ready()}>
      {() => <NextComposerBody {...props} store={store} origin={origin} />}
    </If>
  );
}

/**
 * Floating docked desktop Chat composer matching concept v73:
 * - Blocked banner (archived / empty), NextHeldMessages queue/outbox card, recipient bar
 * - Elevated tonal composer card backed by shared eta-editor (`ChatInputField`)
 *   with Markdown list continuation, code blocks, @/# mentions, quotes, drafts, and + attachments.
 */
export function NextComposer(props: NextComposerProps) {
  return (
    <Each
      of={props.conversationId ? [props.conversationId] : []}
      key={(id) => id}
    >
      {(id) => <NextComposerSession {...props} conversationId={id()} />}
    </Each>
  );
}

function NextComposerBody(
  props: NextComposerProps & {
    store: ReturnType<typeof openComposerDraft>;
    origin: string;
  },
) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const isGroup = () => props.group ?? true;
  const isBlocked = () => Boolean(props.disabled || props.blocked);
  const regularMembers = () =>
    isGroup()
      ? filterRegularMembers(props.members, {
          captainAgentId: host.captain()?.id,
          agents: host.agents(),
        })
      : props.members;

  const input = createChatInput({
    conversationId: props.conversationId,
    origin: props.origin,
    store: props.store,
    members: regularMembers,
    steward: () => props.steward,
    group: isGroup,
    kind: () => props.kind ?? "group",
    projectId: () => props.projectId,
    wide: () => false,
    writing: () => Boolean(props.writing),
    blocked: isBlocked,
    offline: () => false,
    held: () => props.held ?? [],
    widgetDraft: () => props.widgetDraft,
    quote: () => props.quote,
  });

  const recipientNames = computed(() =>
    input
      .target()
      .ids.map((id) => host.agent(id)?.name ?? id)
      .join("、"),
  );

  const everyoneActive = () => input.target().kind === "everyone";

  const shownSending = () => props.sending ?? input.queuing();
  const accessoryId = createComposerAccessoryId("next-chat-composer-accessory");

  return (
    <View
      testID="next-chat-composer"
      style={{
        position: "relative",
        // design-value: order inside the conversation, so the composer's popovers draw over the transcript
        zIndex: 2,
        flexShrink: 0,
        paddingTop: space[8],
        paddingHorizontal: space[20],
        paddingBottom: space[12],
        alignItems: "center",
        backgroundColor: c().canvas,
      }}
    >
      <View
        testID="next-composer-col"
        style={{
          position: "relative",
          width: "100%",
          maxWidth: chatMaxWidth(props.chatWidth ?? "standard"),
          gap: space[8],
        }}
      >
        <If when={props.blocked}>
          <View
            testID="next-composer-blocked"
            style={{
              ...row,
              gap: space[8],
              paddingHorizontal: space[12],
              paddingVertical: space[8],
              borderRadius: radius.md,
              ...nextElevation(c()).cardStyle,
            }}
          >
            <NextText variant="small" tone="mutedInk" style={{ flex: 1 }}>
              {uiText(
                props.blocked === "archived"
                  ? "archivedComposer"
                  : "emptyComposer",
              )}
            </NextText>
            <If when={props.onResolveBlock}>
              <View
                testID="next-composer-blocked-action"
                role="button"
                accessibilityLabel={uiText(
                  props.blocked === "archived" ? "unarchive" : "inviteAgents",
                )}
                onPress={() => props.onResolveBlock?.()}
                hoverStyle={{ opacity: opacity.hover }}
                activeStyle={{ opacity: opacity.muted }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  cursor: "pointer",
                }}
              >
                <NextText
                  variant="caption"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {uiText(
                    props.blocked === "archived" ? "unarchive" : "inviteAgents",
                  )}
                </NextText>
              </View>
            </If>
          </View>
        </If>

        <NextHeldMessages
          messages={props.held ?? []}
          sending={shownSending()}
          conversationId={props.conversationId}
          onPullBack={input.pullBack}
          onRetry={(id) =>
            retryOutgoing(
              props.store,
              host,
              props.origin,
              props.conversationId,
              id,
            )
          }
          onEdit={input.restore}
          onDiscard={(id) => {
            void props.store.edit({ outgoing: input.removeOutgoing(id) });
            input.editor.focus();
          }}
          onSettled={() => input.editor.focus()}
        />

        <If when={isGroup() && regularMembers().length > 0}>
          <View
            testID="next-recipient-bar"
            style={{
              ...row,
              flexWrap: "wrap",
              gap: space[4],
            }}
          >
            <NextText
              variant="caption"
              tone="faint"
              style={{ marginRight: space[2] }}
            >
              {text("nextSendTo")}
            </NextText>

            <View
              testID="next-recipient-everyone"
              role="button"
              accessibilityLabel={text("everyone")}
              accessibilityState={{ selected: everyoneActive() }}
              onPress={() => input.setStickyEveryone(!everyoneActive())}
              hoverStyle={
                everyoneActive()
                  ? undefined
                  : { backgroundColor: nextElevation(c()).cardHover }
              }
              activeStyle={{ opacity: opacity.hover }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                paddingVertical: space[2],
                paddingLeft: space[4],
                paddingRight: space[8],
                borderRadius: radius.md,
                ...(everyoneActive()
                  ? nextElevation(c()).cardStyle
                  : nextElevation(c()).surfaceStyle),
                cursor: "pointer",
              }}
            >
              <KubaiIcon
                name={everyoneActive() ? "check" : "plus"}
                sm
                tone={everyoneActive() ? "blue" : undefined}
              />
              <NextText
                variant="caption"
                tone={everyoneActive() ? "ink" : "muted"}
                weight={weight.medium}
              >
                {text("everyone")}
              </NextText>
            </View>

            <Each of={regularMembers()} key={(m) => m.agentId}>
              {(member) => {
                const active = computed(() =>
                  input.target().ids.includes(member().agentId),
                );
                const isSteward = () => member().agentId === props.steward;
                const name = () =>
                  host.agent(member().agentId)?.name ?? member().agentId;
                return (
                  <View
                    testID={`next-recipient-${member().agentId}`}
                    role="button"
                    accessibilityLabel={name()}
                    accessibilityState={{ selected: active() }}
                    onPress={() => input.toggleRecipient(member().agentId)}
                    hoverStyle={
                      active()
                        ? undefined
                        : { backgroundColor: nextElevation(c()).cardHover }
                    }
                    activeStyle={{ opacity: opacity.hover }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      paddingVertical: space[2],
                      paddingLeft: space[4],
                      paddingRight: space[8],
                      borderRadius: radius.md,
                      maxWidth: "100%",
                      minWidth: 0,
                      ...(active()
                        ? nextElevation(c()).cardStyle
                        : nextElevation(c()).surfaceStyle),
                      cursor: "pointer",
                    }}
                  >
                    <WinkfoldAvatar
                      id={member().agentId}
                      size={recipientAvatarSize}
                      shape="circle"
                    />
                    <NextText
                      variant="caption"
                      tone={active() ? "ink" : "muted"}
                      weight={weight.medium}
                      lines={1}
                      style={{ flexShrink: 1, minWidth: 0 }}
                    >
                      {name()}
                    </NextText>
                    <If when={isSteward()}>
                      <NextText
                        variant="caption"
                        tone="faint"
                        style={{ flexShrink: 0 }}
                      >
                        {uiText("steward")}
                      </NextText>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>

        <If when={input.tooLong()}>
          <NextText variant="caption" tone="warningInk">
            {uiText("composerTooLong")}
          </NextText>
        </If>

        <View
          style={{
            position: "relative",
            ...nextElevation(c()).composerStyle,
            borderRadius: radius.lg,
            paddingTop: space[8],
            paddingHorizontal: space[12],
            paddingBottom: space[8],
            gap: space[8],
            opacity: isBlocked() ? opacity.disabled : 1,
          }}
        >
          <ChatInputField
            controller={input}
            surface="next"
            testID="next-composer-input"
            label={text("nextMessagePlaceholder")}
            placeholder={
              regularMembers().length > 0 && recipientNames()
                ? `${text("nextSendTo")} ${recipientNames()}…`
                : props.name
                  ? uiText("messageWithCount", { name: props.name })
                  : text("nextMessagePlaceholder")
            }
            editable={!isBlocked()}
            autoFocus={input.resume}
            minHeight={editorMinHeight}
            maxHeight={Math.max(
              editorMinHeight,
              (windowSize().height - keyboardFrame().height) * 0.35,
            )}
            padding={editorPad}
            inputAccessoryViewID={accessoryId}
          />

          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
            }}
          >
            <View style={{ ...row, gap: space[4] }}>
              <View
                testID="next-composer-attach-btn"
                role="button"
                accessibilityLabel={uiText("attachFiles")}
                accessibilityState={{ disabled: input.attachDisabled() }}
                onPress={input.pickFiles}
                hitSlop={
                  windowSize().width < NEXT_PHONE_WIDTH
                    ? (control.touch - control.lg) / 2
                    : undefined
                }
                hoverStyle={
                  canHover && !input.attachDisabled()
                    ? { backgroundColor: c().selected }
                    : undefined
                }
                activeStyle={
                  input.attachDisabled()
                    ? undefined
                    : { backgroundColor: c().selected, opacity: opacity.hover }
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  width:
                    windowSize().width < NEXT_PHONE_WIDTH
                      ? control.lg
                      : control.sm,
                  height:
                    windowSize().width < NEXT_PHONE_WIDTH
                      ? control.lg
                      : control.sm,
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: input.attachDisabled() ? opacity.disabled : 1,
                  cursor: input.attachDisabled() ? "default" : "pointer",
                }}
              >
                <KubaiIcon name="plus" sm />
              </View>
              <If
                when={
                  windowSize().width < NEXT_PHONE_WIDTH &&
                  (platform.os === "ios" || platform.os === "android")
                }
              >
                <View
                  testID="next-composer-photos-btn"
                  role="button"
                  accessibilityLabel={text("nextPickPhotos")}
                  accessibilityState={{ disabled: input.attachDisabled() }}
                  onPress={input.pickPhotos}
                  hitSlop={
                    windowSize().width < NEXT_PHONE_WIDTH
                      ? (control.touch - control.lg) / 2
                      : undefined
                  }
                  hoverStyle={
                    canHover && !input.attachDisabled()
                      ? { backgroundColor: c().selected }
                      : undefined
                  }
                  activeStyle={
                    input.attachDisabled()
                      ? undefined
                      : {
                          backgroundColor: c().selected,
                          opacity: opacity.hover,
                        }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    width:
                      windowSize().width < NEXT_PHONE_WIDTH
                        ? control.lg
                        : control.sm,
                    height:
                      windowSize().width < NEXT_PHONE_WIDTH
                        ? control.lg
                        : control.sm,
                    borderRadius: radius.md,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: input.attachDisabled() ? opacity.disabled : 1,
                    cursor: input.attachDisabled() ? "default" : "pointer",
                  }}
                >
                  <KubaiIcon name="artifact" sm />
                </View>
              </If>
            </View>

            <View style={{ ...row, gap: space[8] }}>
              <If when={input.enterSends}>
                <NextText variant="caption" tone="faint" mono>
                  {`↵ ${text("nextSend")}`}
                </NextText>
              </If>
              <View
                testID="next-composer-send-btn"
                role="button"
                accessibilityLabel={text("nextSend")}
                accessibilityState={{ disabled: !input.sendable() }}
                onPress={input.send}
                hitSlop={
                  windowSize().width < NEXT_PHONE_WIDTH
                    ? (control.touch - control.lg) / 2
                    : undefined
                }
                hoverStyle={
                  canHover && input.sendable()
                    ? { opacity: opacity.hover }
                    : undefined
                }
                activeStyle={
                  input.sendable() ? { opacity: opacity.muted } : undefined
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height:
                    windowSize().width < NEXT_PHONE_WIDTH
                      ? control.lg
                      : control.sm,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  opacity: input.sendable() ? 1 : opacity.disabled,
                  cursor: input.sendable() ? "pointer" : "default",
                }}
              >
                <NextText
                  variant="caption"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {text("nextSend")}
                </NextText>
              </View>
            </View>
          </View>
        </View>
      </View>
      <NextComposerAccessory
        nativeID={accessoryId}
        testIDPrefix="next-composer-accessory"
        disabled={isBlocked()}
        attachDisabled={input.attachDisabled()}
        showPhotos={
          windowSize().width < NEXT_PHONE_WIDTH &&
          (platform.os === "ios" || platform.os === "android")
        }
        photosDisabled={input.attachDisabled()}
        onMention={() => input.insertTrigger("@")}
        onTask={() => input.insertTrigger("#")}
        onSkill={() => input.insertTrigger("/")}
        onAttach={input.pickFiles}
        onPhotos={input.pickPhotos}
        onDismiss={input.dismissKeyboard}
      />
    </View>
  );
}
