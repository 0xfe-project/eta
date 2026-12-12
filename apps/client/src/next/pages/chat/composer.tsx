import type { MemberView } from "@eta/client-contracts";
import type { StickyTarget } from "@eta/client-contracts/composer-target";
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "@eta/client-contracts";
import { composerTarget } from "@eta/client-contracts/composer-target";
import { effect, Picker, signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  conversationUploads,
  createUploadQueue,
} from "../../../services/upload-queue";
import { toggleStickyRecipient } from "../../../shared/composer-recipients";
import { readUri } from "../../../shared/local-file";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText, WinkfoldAvatar } from "../../ui";

// design-value: concept v73 .composer max-width is 780px, .recip-chip avatar is 16px
const composerMaxWidth = 780;
const attachmentLabelMaxWidth = 320;
const recipientAvatarSize = 16;
const textareaMinHeight = 24;
const textareaMaxHeight = 96;
// design-value: concept v73 .comp-textarea is 13.5px (snapped to 14px)
const composerFontSize = 14;
const composerLineHeight = 20;

/**
 * Floating docked desktop Chat composer matching concept v73:
 * - Top recipient selector bar (Winkfold Bloom avatars)
 * - Elevated tonal composer card with clean send & attach controls (no fabricated stop/extra buttons)
 */
export function NextComposer(props: {
  conversationId: string;
  members: MemberView[];
  steward?: string | null;
  kind?: string;
  disabled?: boolean;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const draft = signal("");
  const sending = signal(false);
  const sticky = signal<StickyTarget | undefined>(undefined);

  let lastConversationId = props.conversationId;
  effect(() => {
    if (props.conversationId !== lastConversationId) {
      lastConversationId = props.conversationId;
      sticky.set(undefined);
    }
  });

  // Attachments: files picked with "+" or pasted into the input, uploaded in chunks as
  // `conversations.attach`; the finished ids go with `send` as `attachments`.
  const attached = signal<string[]>([]);
  const labels = signal<Record<string, string>>({});
  const target = conversationUploads(host, props.conversationId);
  const uploads = createUploadQueue({
    onDone: (id) => {
      // Removed while it was still uploading: take it back off the host.
      if (!attached().includes(id)) void target.unattach(id).catch(() => {});
    },
  });
  const files = uploads.uploads(host, target);

  const stateOf = (id: string) => uploads.states()[id];
  const doneIds = () =>
    attached().filter((id) => stateOf(id)?.state === "done");
  const busyUploads = () =>
    attached().some((id) => {
      const state = stateOf(id)?.state;
      return state === "uploading" || state === "failed";
    });

  function addFiles(list: readonly File[]) {
    for (const file of list) {
      if (attached().length >= MAX_ATTACHMENTS) break;
      const id = crypto.randomUUID();
      attached.update((all) => [...all, id]);
      labels.update((all) => ({ ...all, [id]: file.name || id }));
      files.start(id, file);
    }
  }

  async function addUris(uris: readonly string[]) {
    for (const uri of uris) {
      const read = await readUri(uri, MAX_ATTACHMENT_BYTES).catch(
        () => undefined,
      );
      if (read?.kind === "file") addFiles([read.file]);
    }
  }

  async function pick() {
    if (props.disabled) return;
    const chosen = await Picker.pickFiles({
      multiple: true,
      maxSize: MAX_ATTACHMENT_BYTES,
    });
    addFiles(
      chosen
        .map((item) => item.file)
        .filter((file): file is File => file !== undefined),
    );
  }

  function remove(id: string) {
    if (stateOf(id)?.state === "done") void target.unattach(id).catch(() => {});
    attached.update((all) => all.filter((x) => x !== id));
    labels.update((all) => {
      const { [id]: _, ...rest } = all;
      return rest;
    });
    uploads.states.update((all) => {
      const { [id]: _, ...rest } = all;
      return rest;
    });
  }

  const shadowSet = () => nextElevation(c()).shadow;

  const isGroup = () => (props.kind ?? "group") === "group";

  const targetMembers = () =>
    props.members.map((m) => ({
      id: m.agentId,
      name: host.agent(m.agentId)?.name ?? m.agentId,
    }));

  const resolvedTarget = () =>
    composerTarget({
      text: draft(),
      members: targetMembers(),
      steward: props.steward
        ? {
            id: props.steward,
            name: host.agent(props.steward)?.name ?? props.steward,
          }
        : undefined,
      sticky: sticky(),
    });

  function toggleRecipient(agentId: string) {
    sticky.set(toggleStickyRecipient(resolvedTarget().ids, agentId));
  }

  const recipientNames = () =>
    resolvedTarget()
      .ids.map((id) => host.agent(id)?.name ?? id)
      .join("、");

  const composerPlaceholder = () => {
    if (!isGroup() || props.members.length === 0)
      return text("nextMessagePlaceholder");
    const resolved = resolvedTarget();
    if (resolved.kind === "none") return text("nextMessagePlaceholder");
    if (resolved.kind === "everyone")
      return `${text("nextSendTo")} ${uiText("everyone")}…`;
    return `${text("nextSendTo")} ${recipientNames()}…`;
  };

  const canSend = () =>
    !props.disabled &&
    !sending() &&
    !busyUploads() &&
    (draft().trim().length > 0 || doneIds().length > 0);

  async function send() {
    const content = draft().trim();
    const attachments = doneIds();
    if (
      (!content && attachments.length === 0) ||
      sending() ||
      props.disabled ||
      busyUploads()
    )
      return;
    sending.set(true);
    const targetAtSend = resolvedTarget();
    const mentions = isGroup() ? targetAtSend.mentions : undefined;
    const carried = attached();
    draft.set("");
    attached.set([]);
    if (isGroup()) sticky.set(targetAtSend.sticky);
    const result = await host.action(() =>
      host.call("conversations", "send", {
        conversationId: props.conversationId,
        text: content,
        ...(mentions?.length ? { mentions } : {}),
        ...(attachments.length ? { attachments } : {}),
      }),
    );
    if (result === undefined) {
      draft.set(content);
      attached.set(carried);
    } else {
      // Sent: every upload went with the message, so only the local states go.
      uploads.clear(host, target, []);
      labels.set({});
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
        <If when={isGroup() && props.members.length > 0}>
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
                  resolvedTarget().ids.includes(member().agentId);
                const isSteward = () => member().agentId === props.steward;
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
                      active()
                        ? undefined
                        : { backgroundColor: nextElevation(c()).cardHover }
                    }
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      paddingVertical: space[2],
                      paddingLeft: space[4],
                      paddingRight: space[8],
                      borderRadius: radius.md,
                      ...(active()
                        ? nextElevation(c()).cardStyle
                        : nextElevation(c()).surfaceStyle),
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
                    <If when={isSteward()}>
                      <NextText variant="caption" tone="faint">
                        {uiText("steward")}
                      </NextText>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>

        <View
          style={{
            ...nextElevation(c()).popoverStyle,
            borderRadius: radius.lg,
            paddingTop: space[8],
            paddingHorizontal: space[12],
            paddingBottom: space[8],
            gap: space[8],
          }}
        >
          <If when={attached().length > 0}>
            <View
              testID="next-composer-attachments"
              style={{ ...row, flexWrap: "wrap", gap: space[4] }}
            >
              <Each of={attached()} key={(id) => id}>
                {(id) => {
                  const state = () => stateOf(id());
                  const name = () => {
                    const current = state();
                    return current?.state === "done"
                      ? current.attachment.name
                      : (labels()[id()] ?? id());
                  };
                  return (
                    <View
                      testID={`next-attachment-${id()}`}
                      style={{
                        ...row,
                        gap: space[4],
                        paddingVertical: space[2],
                        paddingLeft: space[8],
                        paddingRight: space[4],
                        borderRadius: radius.md,
                        ...nextElevation(c()).surfaceStyle,
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone={state()?.state === "failed" ? "red" : "muted"}
                        lines={2}
                        style={{ maxWidth: attachmentLabelMaxWidth }}
                      >
                        {(() => {
                          const current = state();
                          if (current?.state === "uploading")
                            return `${name()} …`;
                          if (current?.state === "failed")
                            return `${name()} — ${current.error}`;
                          return name();
                        })()}
                      </NextText>
                      <If when={state()?.state === "failed"}>
                        <View
                          role="button"
                          accessibilityLabel={text("nextRetry")}
                          onPress={() => files.retry(id())}
                          style={{
                            width: control.sm,
                            height: control.sm,
                            alignItems: "center",
                            justifyContent: "center",
                            borderRadius: radius.md,
                            cursor: "pointer",
                          }}
                        >
                          <KubaiIcon name="refresh" sm tone="muted" />
                        </View>
                      </If>
                      <View
                        role="button"
                        accessibilityLabel={text("nextRemoveAttachment")}
                        onPress={() => remove(id())}
                        style={{
                          width: control.sm,
                          height: control.sm,
                          alignItems: "center",
                          justifyContent: "center",
                          borderRadius: radius.md,
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon name="close" sm tone="muted" />
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>

          <Input
            testID="next-composer-input"
            accessibilityLabel={text("nextMessagePlaceholder")}
            value={draft()}
            onChange={({ value }) => draft.set(value)}
            onPaste={({ files: pasted, uris }) => {
              // Pasted pictures and files become attachments; the text (if any)
              // still inserts as usual.
              if (pasted.length > 0) addFiles(pasted);
              else if (uris.length > 0) void addUris(uris);
            }}
            multiline
            submitBehavior="submit"
            onSubmit={() => void send()}
            placeholder={composerPlaceholder()}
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
                testID="next-composer-attach-btn"
                role="button"
                accessibilityLabel={text("nextAttach")}
                accessibilityState={{ disabled: props.disabled }}
                onPress={() => void pick()}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.sm,
                  height: control.sm,
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: props.disabled ? "default" : "pointer",
                  opacity: props.disabled ? opacity.disabled : 1,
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
