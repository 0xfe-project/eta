import type { MemberView } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  isDarkCanvas,
  nextSansFont,
  row,
} from "../../../shared/theme";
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
const textareaMinHeight = 24;
const textareaMaxHeight = 96;
// design-value: concept v73 .comp-textarea is 13.5px (snapped to 14px)
const composerFontSize = 14;
const composerLineHeight = 20;

/**
 * Floating docked desktop Chat composer matching concept v73:
 * - Top recipient selector bar (Winkfold Bloom avatars + `所有人` toggle)
 * - Elevated tonal composer card with clean send & attach controls (no fabricated stop/extra buttons)
 */
export function NextComposer(props: {
  conversationId: string;
  members: MemberView[];
  disabled?: boolean;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const draft = signal("");
  const sending = signal(false);
  /** null = default / all members; string[] = explicit selected agentIds */
  const selectedIds = signal<string[] | null>(null);

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const memberIds = () => props.members.map((m) => m.agentId);

  const effectiveRecipients = () => {
    const chosen = selectedIds();
    if (!chosen || chosen.length === 0) return memberIds();
    const valid = chosen.filter((id) => memberIds().includes(id));
    return valid.length > 0 ? valid : memberIds();
  };

  const isAllSelected = () =>
    memberIds().length > 0 &&
    effectiveRecipients().length === memberIds().length;

  function toggleRecipient(agentId: string) {
    const current = effectiveRecipients();
    if (isAllSelected()) {
      selectedIds.set([agentId]);
      return;
    }
    if (current.includes(agentId)) {
      const next = current.filter((id) => id !== agentId);
      selectedIds.set(next.length === 0 ? null : next);
    } else {
      selectedIds.set([...current, agentId]);
    }
  }

  function toggleAll() {
    selectedIds.set(null);
  }

  const recipientNames = () =>
    effectiveRecipients()
      .map((id) => host.agent(id)?.name ?? id)
      .join("、");

  const canSend = () =>
    !props.disabled && !sending() && draft().trim().length > 0;

  async function send() {
    const content = draft().trim();
    if (!content || sending() || props.disabled) return;
    sending.set(true);
    const mentions = isAllSelected() ? undefined : effectiveRecipients();
    draft.set("");
    const result = await host.action(() =>
      host.call("conversations", "send", {
        conversationId: props.conversationId,
        text: content,
        ...(mentions?.length ? { mentions } : {}),
      }),
    );
    if (result === undefined) {
      draft.set(content);
    }
    sending.set(false);
  }

  return (
    <View
      testID="next-chat-composer"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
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
        <If when={props.members.length > 0}>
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
                  effectiveRecipients().includes(member().agentId);
                const name = () =>
                  host.agent(member().agentId)?.name ?? member().agentId;
                return (
                  <View
                    testID={`next-recipient-${member().agentId}`}
                    role="button"
                    accessibilityLabel={name()}
                    accessibilityState={{ selected: active() }}
                    onPress={() => toggleRecipient(member().agentId)}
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
              onPress={toggleAll}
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

        <View
          style={{
            backgroundColor: c().canvas,
            borderRadius: radius.lg,
            boxShadow: [...shadowSet().float],
            paddingTop: space[8],
            paddingHorizontal: space[12],
            paddingBottom: space[8],
            gap: space[8],
          }}
        >
          <Input
            testID="next-composer-input"
            accessibilityLabel={text("nextMessagePlaceholder")}
            value={draft()}
            onChange={({ value }) => draft.set(value)}
            multiline
            submitBehavior="submit"
            onSubmit={() => void send()}
            placeholder={
              props.members.length > 0
                ? `${text("nextSendTo")} ${recipientNames()}…`
                : text("nextMessagePlaceholder")
            }
            readonly={props.disabled}
            style={{
              width: "100%",
              minHeight: textareaMinHeight,
              maxHeight: textareaMaxHeight,
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              fontSize: composerFontSize,
              lineHeight: composerLineHeight,
              color: c().ink,
              placeholderColor: c().faint,
              backgroundColor: "transparent",
              padding: 0,
            }}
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
                role="button"
                accessibilityLabel={text("nextAttach")}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.sm,
                  height: control.sm,
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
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
                accessibilityState={{ disabled: !canSend() }}
                onPress={() => void send()}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  boxShadow: [...shadowSet().primary],
                  opacity: canSend() ? 1 : opacity.disabled,
                  cursor: canSend() ? "pointer" : "default",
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
