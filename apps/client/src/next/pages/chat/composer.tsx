import type { MemberView, MessageView } from "@eta/client-contracts";
import { View, windowSize } from "nsh";
import {
  ChatInputField,
  createChatInput,
  openComposerDraft,
} from "../../../app/chat-input";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { colors, focusRing, isDarkCanvas, row } from "../../../shared/theme";
import {
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText, WinkfoldAvatar } from "../../ui";

// design-value: concept v73 .composer max-width is 780px, .recip-chip avatar is 16px
const composerMaxWidth = 780;
const recipientAvatarSize = 16;
const editorMinHeight = 24;
const editorPad = { top: space[4], bottom: space[4], left: 0, right: 0 };

export interface NextComposerProps {
  conversationId: string;
  name?: string;
  members: MemberView[];
  steward?: string | null;
  group?: boolean;
  kind?: string;
  projectId?: string;
  writing?: boolean;
  held?: MessageView[];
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
 * - Top recipient selector bar (Winkfold Bloom avatars + `所有人` toggle)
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
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const input = createChatInput({
    conversationId: props.conversationId,
    origin: props.origin,
    store: props.store,
    members: () => props.members,
    steward: () => props.steward,
    group: () => props.group ?? true,
    kind: () => props.kind ?? "group",
    projectId: () => props.projectId,
    wide: () => false,
    writing: () => Boolean(props.writing),
    blocked: () => Boolean(props.disabled),
    offline: () => false,
    held: () => props.held ?? [],
    quote: () => props.quote,
  });

  const isAllSelected = () =>
    props.members.length > 0 &&
    (input.target().kind === "everyone" ||
      input.target().ids.length === props.members.length);

  const recipientNames = () =>
    input
      .target()
      .ids.map((id) => host.agent(id)?.name ?? id)
      .join("、");

  return (
    <View
      testID="next-chat-composer"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        // design-value: keep composer popovers (@/# menus) above the chat stream
        zIndex: 2,
        paddingTop: space[8],
        paddingHorizontal: space[20],
        paddingBottom: space[12],
        alignItems: "center",
        backgroundColor: c().canvas,
      }}
    >
      <View
        style={{ width: "100%", maxWidth: composerMaxWidth, gap: space[8] }}
      >
        <If when={props.members.length > 0 && (props.group ?? true)}>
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

            <Each of={props.members} key={(m) => m.agentId}>
              {(member) => {
                const active = () =>
                  input.target().ids.includes(member().agentId);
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
                      active() ? undefined : { backgroundColor: c().selected }
                    }
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      paddingVertical: space[2],
                      paddingLeft: space[4],
                      paddingRight: space[8],
                      borderRadius: radius.md,
                      backgroundColor: active() ? c().canvas : c().surface,
                      boxShadow: active() ? [...shadowSet().btn] : undefined,
                      cursor: "pointer",
                    }}
                  >
                    <WinkfoldAvatar
                      seed={member().agentId}
                      size={recipientAvatarSize}
                      shape="circle"
                    />
                    <NextText
                      variant="caption"
                      tone={active() ? "ink" : "muted"}
                      weight={active() ? weight.strong : weight.medium}
                    >
                      {name()}
                    </NextText>
                  </View>
                );
              }}
            </Each>

            <View
              testID="next-recipient-all"
              role="button"
              accessibilityLabel={text("nextEveryone")}
              accessibilityState={{ selected: isAllSelected() }}
              onPress={() => input.setStickyEveryone(!isAllSelected())}
              hoverStyle={
                isAllSelected() ? undefined : { backgroundColor: c().selected }
              }
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: isAllSelected() ? c().canvas : c().surface,
                boxShadow: isAllSelected() ? [...shadowSet().btn] : undefined,
                cursor: "pointer",
              }}
            >
              <NextText
                variant="caption"
                tone={isAllSelected() ? "ink" : "muted"}
                weight={isAllSelected() ? weight.strong : weight.medium}
              >
                {text("nextEveryone")}
              </NextText>
            </View>
          </View>
        </If>

        <If when={input.tooLong()}>
          <NextText variant="small" tone="warning">
            {uiText("composerTooLong")}
          </NextText>
        </If>

        <View
          style={{
            position: "relative",
            backgroundColor: c().canvas,
            borderRadius: radius.lg,
            boxShadow: [...shadowSet().float],
            paddingTop: space[8],
            paddingHorizontal: space[12],
            paddingBottom: space[8],
            gap: space[8],
          }}
        >
          <ChatInputField
            controller={input}
            testID="next-composer-input"
            label={text("nextMessagePlaceholder")}
            placeholder={
              props.members.length > 0 && recipientNames()
                ? `${text("nextSendTo")} ${recipientNames()}…`
                : props.name
                  ? uiText("messageWithCount", { name: props.name })
                  : text("nextMessagePlaceholder")
            }
            editable={!props.disabled}
            autoFocus={input.resume}
            minHeight={editorMinHeight}
            maxHeight={windowSize().height * 0.35}
            padding={editorPad}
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
                hoverStyle={
                  input.attachDisabled()
                    ? undefined
                    : { backgroundColor: c().selected }
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.sm,
                  height: control.sm,
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: input.attachDisabled() ? opacity.disabled : 1,
                  cursor: input.attachDisabled() ? "default" : "pointer",
                }}
              >
                <KubaiIcon name="plus" sm />
              </View>
            </View>

            <View style={{ ...row, gap: space[8] }}>
              <NextText variant="caption" tone="faint" mono>
                {`↵ ${text("nextSend")}`}
              </NextText>
              <View
                testID="next-composer-send-btn"
                role="button"
                accessibilityLabel={text("nextSend")}
                accessibilityState={{ disabled: !input.sendable() }}
                onPress={input.send}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  boxShadow: [...shadowSet().primary],
                  opacity: input.sendable() ? 1 : opacity.disabled,
                  cursor: input.sendable() ? "pointer" : "default",
                }}
              >
                <NextText
                  variant="small"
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
    </View>
  );
}
