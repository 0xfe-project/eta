import type {
  AttachmentView,
  MemberView,
  MessageView,
  ProjectResults,
} from "@eta/client-contracts";
import type { PasteRange } from "@eta/client-contracts/composer-draft";
import type { InputProps } from "nsh/base";
import type { ChatWidth } from "../../../shared/appearance-types";
import type { CompletionItem } from "../../../shared/composer-completion";
import type { Outgoing, PasteBlock } from "../../../shared/composer-draft";
import type { Delivery } from "../../../shared/outbox";
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "@eta/client-contracts";
import {
  classifyClipboard,
  lineCount,
} from "@eta/client-contracts/composer-doc";
import {
  charCount,
  MAX_MESSAGE_CHARS,
} from "@eta/client-contracts/composer-draft";
import { composerTarget } from "@eta/client-contracts/composer-target";
import { computed, effect, keymap, Picker, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { chatMaxWidth } from "../../../shared/appearance-types";
import {
  applyCompletionItem,
  detectCompletionTrigger,
  filterCompletionItems,
} from "../../../shared/composer-completion";
import {
  buildOutgoingPayload,
  draftToPlainParts,
  drainOutbox,
  openComposerDraft,
  placedNow,
  plainPartsToDoc,
  prependPlainMessage,
  retryOutgoing,
} from "../../../shared/composer-draft";
import { toggleStickyRecipient } from "../../../shared/composer-recipients";
import { readUri } from "../../../shared/local-file";
import { activeReply } from "../../../shared/member-status";
import { attachmentsOf, waitsForOf } from "../../../shared/outbox";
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
import { NextHeldMessages } from "./held-messages";

// design-value: concept v73 .recip-chip avatar is 16px
const attachmentLabelMaxWidth = 320;
const recipientAvatarSize = 16;
const textareaMinHeight = 24;
const textareaMaxHeight = 144;
// design-value: concept v73 .comp-textarea is 13.5px (snapped to 14px)
const composerFontSize = 14;
const composerLineHeight = 20;
const completionMaxHeight = 240;

type InputRef = Exclude<InputProps["ref"], ((node: never) => void) | undefined>;

export interface NextComposerProps {
  conversationId: string;
  chatWidth?: ChatWidth;
  members: MemberView[];
  steward?: string | null;
  group?: boolean;
  kind?: string;
  projectId?: string;
  blocked?: "archived" | "empty";
  onResolveBlock?: () => void;
  held?: MessageView[];
  sending?: Delivery[];
  disabled?: boolean;
}

/**
 * Floating docked desktop Chat composer matching concept v73:
 * - Blocked banner (archived / empty), NextHeldMessages queue/outbox bar, recipient bar
 * - `@mention` & `#file` autocomplete popovers, long-paste folding, per-conversation draft persistence
 */
export function NextComposer(props: NextComposerProps) {
  const host = useHost();
  const origin = () => host.address()?.origin ?? "local";

  return (
    <Each of={[props.conversationId]} key={(id) => id}>
      {(convId) => {
        const store = openComposerDraft(origin(), convId());
        return (
          <If when={store.ready()}>
            {() => (
              <NextComposerBody
                {...props}
                conversationId={convId()}
                store={store}
                origin={origin()}
              />
            )}
          </If>
        );
      }}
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
  const fonts = Fonts();
  const text = useText();
  const { store, origin, conversationId } = props;
  const isBlocked = () => Boolean(props.blocked || props.disabled);

  const initial = untracked(() => draftToPlainParts(store.value().doc));
  const draft = signal(initial.text);
  const pasteBlocks = signal<PasteBlock[]>(initial.pasteBlocks);
  const attached = signal<string[]>(initial.fileIds);
  const labels = signal<Record<string, string>>({});
  const cursor = signal(initial.text.length);
  const inputHeight = signal(textareaMinHeight);
  const focused = signal(false);
  const dismissed = signal(false);
  const activeIndex = signal(0);
  let inputRef: InputRef | undefined;

  const projectFiles = signal<string[]>([]);
  let filesAsked = false;
  function askFiles() {
    if (filesAsked || !props.projectId) return;
    filesAsked = true;
    void host
      .call<ProjectResults["files"]>(
        "projects",
        "files",
        { projectId: props.projectId },
        { silent: true },
      )
      .then((result) => projectFiles.set(result?.files ?? []))
      .catch(() => {
        filesAsked = false;
      });
  }

  const uploads = store.uploads(host, conversationId);
  const stateOf = (id: string) => store.states()[id];
  const doneUploads = (): AttachmentView[] =>
    attached().flatMap((id) => {
      const st = stateOf(id);
      return st?.state === "done" ? [st.attachment] : [];
    });
  const busyUploads = () =>
    attached().some((id) => {
      const st = stateOf(id)?.state;
      return st === "uploading" || st === "failed";
    });

  // Persist draft text, paste blocks, and uploaded attachments per conversation.
  effect(() => {
    const currentText = draft();
    const currentBlocks = pasteBlocks();
    const currentAttached = attached();
    const currentStates = store.states();
    const attachments: AttachmentView[] = currentAttached.flatMap((id) => {
      const st = currentStates[id];
      return st?.state === "done" ? [st.attachment] : [];
    });
    const doc = plainPartsToDoc({
      text: currentText,
      pasteBlocks: currentBlocks,
      attachments,
    });
    untracked(() => {
      void store.edit({ doc });
    });
  });

  function addFiles(list: readonly File[]) {
    for (const file of list) {
      if (attached().length >= MAX_ATTACHMENTS) break;
      const id = crypto.randomUUID();
      attached.update((all) => [...all, id]);
      labels.update((all) => ({ ...all, [id]: file.name || id }));
      uploads.start(id, file);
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
    if (isBlocked()) return;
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

  function removeAttachment(id: string) {
    attached.update((all) => all.filter((x) => x !== id));
    labels.update((all) => {
      const { [id]: _, ...rest } = all;
      return rest;
    });
    const remaining = attached().filter((x) => x !== id);
    const allSaved = Object.keys(store.value().uploads);
    const keep = allSaved.filter((x) => remaining.includes(x));
    if (stateOf(id)?.state === "done" && !keep.includes(id)) {
      store.forget(host, conversationId, keep);
    }
  }

  function removePasteBlock(id: string) {
    pasteBlocks.update((all) => all.filter((b) => b.id !== id));
  }

  // Members & routing via composerTarget
  const completionMembers = computed(() =>
    props.members.map((member) => ({
      id: member.agentId,
      name: host.agent(member.agentId)?.name ?? member.agentId,
      busy: activeReply(member.status),
    })),
  );

  const payload = computed(() =>
    buildOutgoingPayload({ text: draft(), pasteBlocks: pasteBlocks() }),
  );
  const tooLong = () => charCount(payload().text) > MAX_MESSAGE_CHARS;

  const target = computed(() =>
    composerTarget({
      text: payload().text,
      members: completionMembers(),
      sticky: store.value().sticky,
      steward: props.steward
        ? {
            id: props.steward,
            name: host.agent(props.steward)?.name ?? props.steward,
          }
        : undefined,
    }),
  );

  const isGroup = () => props.group ?? (props.kind ?? "group") === "group";

  const effectiveRecipients = () => target().ids;
  const recipientNames = () =>
    effectiveRecipients()
      .map((id) => host.agent(id)?.name ?? id)
      .join("、");

  const composerPlaceholder = () => {
    if (!isGroup() || props.members.length === 0)
      return text("nextMessagePlaceholder");
    const resolved = target();
    if (resolved.kind === "none") return text("nextMessagePlaceholder");
    if (resolved.kind === "everyone")
      return `${text("nextSendTo")} ${uiText("everyone")}…`;
    return `${text("nextSendTo")} ${recipientNames()}…`;
  };

  function toggleRecipient(agentId: string) {
    void store.edit({
      sticky: toggleStickyRecipient(target().ids, agentId),
    });
  }

  // @mention and #file autocomplete
  const trigger = computed(() => {
    if (isBlocked()) return null;
    return detectCompletionTrigger(draft(), cursor());
  });

  effect(() => {
    const t = trigger();
    if (t?.kind === "file" && props.projectId) {
      askFiles();
    }
  });

  const completionItems = computed(() => {
    const t = trigger();
    if (!t || dismissed()) return [];
    return filterCompletionItems(t, {
      members: completionMembers(),
      files: projectFiles(),
      hasProject: Boolean(props.projectId),
      everyoneLabel: uiText("everyone"),
    });
  });

  effect(() => {
    const items = completionItems();
    if (items.length === 0) {
      activeIndex.set(0);
    } else if (activeIndex() >= items.length) {
      activeIndex.set(items.length - 1);
    }
  });

  function acceptCompletion(item: CompletionItem) {
    const t = trigger();
    if (!t) return;
    const next = applyCompletionItem(draft(), t, item);
    draft.set(next.text);
    cursor.set(next.cursor);
    dismissed.set(false);
    activeIndex.set(0);
    inputRef?.focus();
    inputRef?.setSelection(next.cursor, next.cursor);
  }

  function moveSelection(delta: number) {
    const len = completionItems().length;
    if (len === 0) return;
    activeIndex.update((i) => (i + delta + len) % len);
  }

  // Bind keyboard navigation when autocomplete is open + Cmd/Ctrl+Enter send fallback
  effect(() => {
    if (!focused() && completionItems().length === 0) return;
    if (completionItems().length > 0) {
      return keymap.bind(
        {
          up: () => moveSelection(-1),
          down: () => moveSelection(1),
          enter: () => {
            const item = completionItems()[activeIndex()];
            if (item) acceptCompletion(item);
          },
          tab: () => {
            const item = completionItems()[activeIndex()];
            if (item) acceptCompletion(item);
          },
          escape: () => dismissed.set(true),
        },
        { when: "always" },
      );
    }
    return keymap.bind(
      {
        "mod+enter": () => void send(),
      },
      { when: "always" },
    );
  });

  const canSend = () =>
    !isBlocked() &&
    !tooLong() &&
    !busyUploads() &&
    (payload().text.length > 0 || doneUploads().length > 0);

  function send() {
    if (completionItems().length > 0) {
      const item = completionItems()[activeIndex()];
      if (item) acceptCompletion(item);
      return;
    }
    if (!canSend()) return;
    const targetAtSend = target();
    const out = payload();
    const attachments = doneUploads();
    const mentions = (props.group ?? true) ? targetAtSend.mentions : undefined;
    store.forget(
      host,
      conversationId,
      attachments.map((file) => file.id),
    );
    void store.edit({
      doc: null,
      sticky: (props.group ?? true) ? targetAtSend.sticky : undefined,
      outgoing: [
        ...store.value().outgoing,
        placedNow({
          id: crypto.randomUUID(),
          text: out.text,
          blocks: out.blocks,
          mentions,
          attachments,
          at: Date.now(),
          waitsFor: waitsForOf({
            kind: props.kind ?? "group",
            members: props.members,
            steward: props.steward,
            mentions,
          }),
        }),
      ],
    });
    draft.set("");
    pasteBlocks.set([]);
    attached.set([]);
    labels.set({});
    cursor.set(0);
    inputHeight.set(textareaMinHeight);
    void drainOutbox(store, host, origin, conversationId);
    inputRef?.focus();
  }

  function applyPulledMessage(message: {
    text: string;
    blocks?: [number, number][];
    attachments: readonly AttachmentView[];
  }) {
    store.remember(message.attachments);
    const next = prependPlainMessage(
      {
        text: draft(),
        pasteBlocks: pasteBlocks(),
        fileIds: attached(),
      },
      message,
    );
    draft.set(next.text);
    pasteBlocks.set(next.pasteBlocks);
    attached.set(next.fileIds);
    cursor.set(next.text.length);
    inputRef?.focus();
  }

  function restoreFailed(message: Outgoing) {
    void store.edit({
      outgoing: store.value().outgoing.filter((item) => item.id !== message.id),
    });
    applyPulledMessage(message);
  }

  effect(() => {
    const editingMsg = store.editing();
    if (!editingMsg) return;
    store.editing.set(undefined);
    untracked(() => restoreFailed(editingMsg));
  });

  const outgoing = () => store.value().outgoing;
  const shownSending = () => props.sending ?? [];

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
          conversationId={conversationId}
          onPullBack={(msg) =>
            applyPulledMessage({
              text: msg.text,
              blocks: msg.data.blocks as PasteRange[] | undefined,
              attachments: attachmentsOf(msg),
            })
          }
          onRetry={(id) =>
            retryOutgoing(store, host, origin, conversationId, id)
          }
          onEdit={restoreFailed}
          onDiscard={(id) => {
            void store.edit({
              outgoing: outgoing().filter((item) => item.id !== id),
            });
            inputRef?.focus();
          }}
          onSettled={() => inputRef?.focus()}
        />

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
                const active = () => target().ids.includes(member().agentId);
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

        <If when={tooLong()}>
          <NextText variant="caption" tone="warningInk">
            {uiText("composerTooLong")}
          </NextText>
        </If>

        <If when={completionItems().length > 0}>
          <View
            testID="next-composer-completion"
            role="listbox"
            style={{
              ...nextElevation(c()).popoverStyle,
              borderRadius: radius.md,
              padding: space[4],
              maxHeight: completionMaxHeight,
              gap: space[2],
            }}
          >
            <Each
              of={completionItems()}
              key={(item) => `${item.kind}:${item.id}`}
            >
              {(item, idx) => {
                const selected = () => idx() === activeIndex();
                return (
                  <View
                    testID={`next-completion-item-${item().id}`}
                    role="option"
                    accessibilityState={{ selected: selected() }}
                    onPress={() => acceptCompletion(item())}
                    hoverStyle={{ backgroundColor: c().selected }}
                    style={{
                      ...row,
                      gap: space[8],
                      paddingHorizontal: space[8],
                      paddingVertical: space[4],
                      borderRadius: radius.md,
                      backgroundColor: selected()
                        ? c().selected
                        : "transparent",
                      cursor: "pointer",
                    }}
                  >
                    <If when={item().kind === "member"}>
                      <WinkfoldAvatar
                        seed={item().id}
                        size={recipientAvatarSize}
                        shape="circle"
                      />
                    </If>
                    <If when={item().kind === "everyone"}>
                      <KubaiIcon name="chat" sm tone="muted" />
                    </If>
                    <If when={item().kind === "file"}>
                      <KubaiIcon name="file" sm tone="muted" />
                    </If>
                    <NextText
                      variant="small"
                      tone="ink"
                      weight={selected() ? weight.strong : weight.regular}
                      lines={1}
                      style={{ flex: 1 }}
                    >
                      {item().label}
                    </NextText>
                    <If
                      when={
                        item().kind === "member" &&
                        (item() as Extract<CompletionItem, { kind: "member" }>)
                          .busy
                      }
                    >
                      <NextText variant="caption" tone="muted">
                        {uiText("memberWorking")}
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
            opacity: isBlocked() ? opacity.disabled : 1,
          }}
        >
          <If when={pasteBlocks().length > 0 || attached().length > 0}>
            <View
              testID="next-composer-attachments"
              style={{ ...row, flexWrap: "wrap", gap: space[4] }}
            >
              <Each of={pasteBlocks()} key={(b) => b.id}>
                {(block) => {
                  const lines = () => lineCount(block().text);
                  const chars = () => charCount(block().text);
                  return (
                    <View
                      testID={`next-paste-block-${block().id}`}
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
                      <KubaiIcon name="file" sm tone="muted" />
                      <NextText variant="caption" tone="muted" lines={1}>
                        {lines() > 1 ? `${lines()} lines` : `${chars()} chars`}
                      </NextText>
                      <View
                        testID={`next-paste-remove-${block().id}`}
                        role="button"
                        accessibilityLabel={text("nextRemoveAttachment")}
                        onPress={() => removePasteBlock(block().id)}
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
                          onPress={() => uploads.retry(id())}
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
                        onPress={() => removeAttachment(id())}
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
            ref={(el) => {
              inputRef = el;
            }}
            testID="next-composer-input"
            accessibilityLabel={text("nextMessagePlaceholder")}
            value={draft()}
            onFocus={() => focused.set(true)}
            onBlur={() => focused.set(false)}
            onChange={({ value }) => {
              draft.set(value);
              dismissed.set(false);
              if (cursor() > value.length) cursor.set(value.length);
            }}
            onSelectionChange={({ start }) => {
              cursor.set(start);
              dismissed.set(false);
            }}
            onContentSizeChange={({ size }) => {
              const clamped = Math.max(
                textareaMinHeight,
                Math.min(textareaMaxHeight, Math.ceil(size.height)),
              );
              inputHeight.set(clamped);
            }}
            pasteBehavior="report"
            onPaste={({ text: pastedText, files: pastedFiles, uris }) => {
              const action = classifyClipboard(
                { text: pastedText, files: pastedFiles, uris },
                { files: true, rich: false },
              );
              if (action.kind === "files") {
                if (pastedFiles.length > 0) addFiles(pastedFiles);
                else if (uris.length > 0) void addUris(uris);
              } else if (action.kind === "textFile") {
                addFiles([
                  new File([action.text], "pasted.txt", { type: "text/plain" }),
                ]);
              } else if (action.kind === "block") {
                pasteBlocks.update((all) => [
                  ...all,
                  { id: crypto.randomUUID(), text: action.text },
                ]);
              } else if (action.kind === "text") {
                if (inputRef) {
                  inputRef.insertText(action.text);
                } else {
                  draft.update((prev) => prev + action.text);
                  cursor.set(draft().length);
                }
              }
            }}
            multiline
            submitBehavior="submit"
            onSubmit={() => void send()}
            placeholder={composerPlaceholder()}
            readonly={isBlocked()}
            style={{
              width: "100%",
              height: inputHeight(),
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
                accessibilityState={{ disabled: isBlocked() }}
                onPress={() => void pick()}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.sm,
                  height: control.sm,
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: isBlocked() ? "default" : "pointer",
                  opacity: isBlocked() ? opacity.disabled : 1,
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
                hoverStyle={canSend() ? { opacity: opacity.hover } : undefined}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().button,
                  opacity: canSend() ? 1 : opacity.disabled,
                  cursor: canSend() ? "pointer" : "default",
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
    </View>
  );
}
