import type { MemberView, MessageView } from "@eta/client-contracts";
import { keyboardFrame, platform, View, windowSize } from "nsh";
import { ChatInputField, createChatInput } from "../../app/chat-input";
import {
  Button,
  colors,
  focusRing,
  Icon,
  Label,
  row,
  textFaces,
} from "../../components";
import { pickerTarget } from "../../components/element-picker";
import { canHover } from "../../components/menu";
import { control, icon, opacity, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { filterRegularMembers } from "../../shared/member-status";
import { openComposerDraft, retryOutgoing } from "./composer-draft";
import { ComposerRecipients } from "./composer-recipients";
import { HeldMessages } from "./held-messages";

interface ComposerProps {
  id: string;
  name: string;
  members: MemberView[];
  steward?: string | null;
  group: boolean;
  /** The conversation's kind (`group` by default, `captain`): who a message goes to follows from it. */
  kind?: string;
  projectId?: string;
  tablet: boolean;
  writing: boolean;
  blocked?: "archived" | "empty";
  onResolveBlock?: () => void;
  phone: boolean;
  alignWithContent?: boolean;
  held: MessageView[];
  widgetDraft?: { conversationId: string; text: string } | undefined;
  /** Text the reader selected in a reply: it goes after the draft as a quote. */
  quote?: { conversationId: string; text: string } | undefined;
}

/** The chat's composer: its outbox and queue above, the shared editor (`ChatInputField`) and its bar. */
export function Composer(props: ComposerProps) {
  const host = useHost();
  const origin = host.address()?.origin ?? "";
  const store = openComposerDraft(origin, props.id);
  return (
    <If when={store.ready()} else={<ComposerShell phone={props.phone} />}>
      {() => <ComposerBody {...props} store={store} origin={origin} />}
    </If>
  );
}

/** The editor's padding: with one line of body text it is 38 tall, as in a task's comment box. */
const editorPad = { top: space[8], bottom: space[8], left: space[12] };
/** The foot under the editor off phones (attach, Send), as tall as the comment box's. */
const footHeight = space[32];
/** A phone's box is one row, the editor beside its 32px buttons. */
const phoneRowHeight = space[40];

/** The box while the saved draft loads: its outline at the empty box's height, so the layout
 * does not jump. */
function ComposerShell(props: { phone: boolean }) {
  const c = colors();
  const type = textFaces();
  // The editor's one line over the foot, or the phone's row; and the 1px border round it.
  const height = () =>
    (props.phone
      ? phoneRowHeight
      : type("body").prose + editorPad.top + editorPad.bottom + footHeight) + 2;
  return (
    <View
      style={{
        paddingVertical: space[12],
        paddingHorizontal: props.phone ? space[12] : space[16],
        paddingTop: space[8],
        flexShrink: 0,
      }}
    >
      <View
        style={{
          height: height(),
          borderWidth: 1,
          borderColor: c().border,
        }}
      />
    </View>
  );
}

function ComposerBody(
  props: ComposerProps & {
    store: ReturnType<typeof openComposerDraft>;
    origin: string;
  },
) {
  const host = useHost();
  const c = colors();
  const picker = pickerTarget(
    "Composer",
    "apps/client/src/pages/chat/composer.tsx",
    { touch: false },
  );
  const { store, origin } = props;
  const conversationId = props.id;
  const offline = () => props.phone && host.disconnected();
  const regularMembers = () =>
    props.group
      ? filterRegularMembers(props.members, {
          captainAgentId: host.captain()?.id,
          agents: host.agents(),
        })
      : props.members;
  const input = createChatInput({
    conversationId,
    origin,
    store,
    members: regularMembers,
    steward: () => props.steward,
    group: () => props.group,
    kind: () => props.kind ?? "group",
    projectId: () => props.projectId,
    wide: () => props.tablet,
    writing: () => props.writing,
    blocked: () => Boolean(props.blocked),
    offline,
    held: () => props.held,
    widgetDraft: () => props.widgetDraft,
    quote: () => props.quote,
  });

  return (
    <View
      {...picker}
      testID="conversation-composer"
      style={{
        position: "relative",
        // design-value: order inside the conversation, so the composer's popovers draw over the transcript
        zIndex: 2,
        paddingVertical: space[12],
        paddingHorizontal: props.phone
          ? space[12]
          : props.alignWithContent
            ? 0
            : space[16],
        paddingTop: space[8],
        gap: space[8],
        flexShrink: 0,
        borderTopWidth: props.phone ? 1 : 0,
        borderColor: c().border,
        backgroundColor: c().canvas,
      }}
    >
      <If when={props.blocked}>
        <View style={{ ...row, gap: space[4] }}>
          <Label variant="small">
            {uiText(
              props.blocked === "archived"
                ? "archivedComposer"
                : "emptyComposer",
            )}
          </Label>
          <Button
            label={uiText(
              props.blocked === "archived" ? "unarchive" : "members",
            )}
            onPress={() => props.onResolveBlock?.()}
          />
        </View>
      </If>
      <HeldMessages
        messages={props.held}
        sending={input.queuing()}
        onRetry={(id) => retryOutgoing(store, host, origin, conversationId, id)}
        onEdit={input.restore}
        onDiscard={(id) => {
          store.edit({ outgoing: input.removeOutgoing(id) });
          input.editor.focus();
        }}
        onSettled={() => input.editor.focus()}
        conversationId={conversationId}
        phone={props.phone}
        onPullBack={input.pullBack}
      />
      <If when={props.group}>
        <ComposerRecipients
          conversationId={props.id}
          phone={props.phone}
          members={regularMembers()}
          steward={props.steward}
          tablet={props.tablet}
          mentions={
            input.target().kind === "everyone"
              ? regularMembers().map((member) => member.agentId)
              : null
          }
          recipients={input.target().ids}
          running={input
            .members()
            .filter((member) => member.busy)
            .map((member) => member.id)}
          names={input.names()}
          waitsFor={input.waitsFor()}
          onChangeMentions={(mentions) =>
            input.setStickyEveryone(Boolean(mentions))
          }
          onToggleRecipient={input.toggleRecipient}
        />
      </If>
      <If when={input.tooLong()}>
        <Label tone="warning" variant="small">
          {uiText("composerTooLong")}
        </Label>
      </If>
      <View
        accessibilityState={{ disabled: offline() }}
        style={{
          position: "relative",
          borderWidth: 1,
          borderColor: input.editor.focused() ? c().ink : c().border,
          opacity: offline() ? opacity.disabled : 1,
          pointerEvents: offline() ? "none" : undefined,
        }}
      >
        <View
          style={{
            flexDirection: props.phone ? "row" : "column",
            alignItems: props.phone ? "center" : "stretch",
          }}
        >
          <ChatInputField
            controller={input}
            placeholder={uiText("messageWithCount", { name: props.name })}
            editable={!props.blocked && !offline()}
            autoFocus={input.resume}
            maxHeight={
              // Of the screen above the keyboard while it is up.
              (windowSize().height - keyboardFrame().height) * 0.4
            }
            padding={{
              ...editorPad,
              right: props.phone ? space[4] : space[12],
            }}
            style={{ flex: props.phone ? 1 : undefined }}
          />
          <View
            style={{
              ...row,
              height: props.phone ? phoneRowHeight : footHeight,
              paddingLeft: props.phone ? 0 : space[12],
              paddingRight: space[4],
              gap: props.phone ? space[4] : space[12],
            }}
          >
            <View
              role="button"
              accessibilityLabel={uiText("attachFiles")}
              accessibilityState={{ disabled: input.attachDisabled() }}
              onPress={input.pickFiles}
              hitSlop={
                props.phone ? (control.touch - control.lg) / 2 : undefined
              }
              hoverStyle={
                canHover && !input.attachDisabled()
                  ? { opacity: opacity.muted }
                  : undefined
              }
              activeStyle={
                input.attachDisabled() ? undefined : { opacity: opacity.muted }
              }
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                justifyContent: "center",
                width: props.phone ? control.lg : icon.md,
                height: props.phone ? control.lg : icon.md,
                flexShrink: 0,
                opacity: input.attachDisabled() ? opacity.disabled : 1,
                cursor: input.attachDisabled() ? "default" : "pointer",
              }}
            >
              <Icon name="plus" size={icon.md} tone="muted" />
            </View>
            <If
              when={
                props.phone &&
                (platform.os === "ios" || platform.os === "android")
              }
            >
              <View
                testID="legacy-composer-photos-btn"
                role="button"
                accessibilityLabel={uiText("pickPhotos")}
                accessibilityState={{ disabled: input.attachDisabled() }}
                onPress={input.pickPhotos}
                hitSlop={
                  props.phone ? (control.touch - control.lg) / 2 : undefined
                }
                hoverStyle={
                  canHover && !input.attachDisabled()
                    ? { opacity: opacity.muted }
                    : undefined
                }
                activeStyle={
                  input.attachDisabled()
                    ? undefined
                    : { opacity: opacity.muted }
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  justifyContent: "center",
                  width: props.phone ? control.lg : icon.md,
                  height: props.phone ? control.lg : icon.md,
                  flexShrink: 0,
                  opacity: input.attachDisabled() ? opacity.disabled : 1,
                  cursor: input.attachDisabled() ? "default" : "pointer",
                }}
              >
                <Icon name="artifact" size={icon.md} tone="muted" />
              </View>
            </If>
            <View style={{ flex: props.phone ? 0 : 1 }} />
            <Button
              label={uiText("send")}
              icon={props.phone ? "arrowUp" : undefined}
              iconOnly={props.phone}
              end={props.phone || !input.enterSends ? undefined : "return"}
              size={props.phone ? control.lg : control.sm}
              iconSize={props.phone ? icon.md : undefined}
              labelWeight={weight.regular}
              style={
                props.phone
                  ? undefined
                  : { paddingHorizontal: space[12], gap: space[8] }
              }
              tone="primary"
              dimDisabled={
                input.state().uploading > 0 ||
                input.state().failed > 0 ||
                Boolean(props.blocked)
              }
              disabled={!input.sendable()}
              onPress={input.send}
            />
          </View>
        </View>
      </View>
    </View>
  );
}
