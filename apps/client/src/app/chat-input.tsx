import type {
  AttachmentView,
  MemberView,
  MessageView,
  TimelineSection,
} from "@eta/client-contracts";
import type { DocNode } from "@eta/client-contracts/composer-doc";
import type { PasteRange } from "@eta/client-contracts/composer-draft";
import type { MenuItem } from "@eta/client-contracts/composer-menu";
import type {
  ComposerTarget,
  StickyTarget,
} from "@eta/client-contracts/composer-target";
import type { ViewStyle } from "nsh";
import type { Outgoing } from "../shared/composer-draft";
import type { EditorStyle } from "../shared/editor-skin-types";
import { MAX_ATTACHMENTS } from "@eta/client-contracts";
import { DOC_NODES, isBlankDoc } from "@eta/client-contracts/composer-doc";
import {
  composerTarget,
  mentionLabel,
} from "@eta/client-contracts/composer-target";
import { computed, effect, Keyboard, signal, untracked } from "nsh";
import { useQuery, useQueryClientAccessor } from "tanstack-query-nsh";
import { conversationsApi } from "../api/domains/conversations";
import { projectsApi } from "../api/domains/projects";
import { queryKeys } from "../api/keys";
import { useTransport } from "../api/transport";
import {
  attachment,
  chatText,
  draft,
  limit,
  mention,
  quote,
  serialize,
  submitKeys,
} from "../components/eta-editor";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import {
  drainOutbox,
  openComposerDraft,
  placedNow,
  retryOutgoing,
} from "../shared/composer-draft";
import { toggleStickyRecipient } from "../shared/composer-recipients";
import { activeReply } from "../shared/member-status";
import {
  attachmentsOf,
  deliveries,
  shownMessageIds,
  waitsForOf,
} from "../shared/outbox";
import { EditorSurfaceSkin } from "./editor-skin";

export { openComposerDraft, retryOutgoing };

/** Quotes already put in a draft: a composer made again (the chat opened again) skips them. */
const quoted = new WeakSet<object>();

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameSticky(
  a: StickyTarget | undefined,
  b: StickyTarget | undefined,
): boolean {
  if (a === b) return true;
  if (typeof a === "string" || typeof b === "string" || !a || !b) {
    return false;
  }
  return sameStrings(a, b);
}

function sameComposerTarget(a: ComposerTarget, b: ComposerTarget): boolean {
  return (
    a.kind === b.kind &&
    sameSticky(a.sticky, b.sticky) &&
    sameStrings(a.ids, b.ids) &&
    sameStrings(a.mentions, b.mentions)
  );
}

export interface ChatInputOptions {
  conversationId: string;
  origin: string;
  store: ReturnType<typeof openComposerDraft>;
  members: () => MemberView[];
  steward: () => string | null | undefined;
  group: () => boolean;
  kind: () => string;
  projectId: () => string | undefined;
  wide: () => boolean;
  writing: () => boolean;
  blocked: () => boolean;
  offline: () => boolean;
  held: () => MessageView[];
  widgetDraft?: () => { conversationId: string; text: string } | undefined;
  quote?: () => { conversationId: string; text: string } | undefined;
}

/**
 * Shared chat composer controller used by both Minimalist and Colorful UIs.
 * Wires eta-editor (chatText.Editor, Markdown list continuation, code blocks,
 * submitKeys, @/# mentions, quotes, file attachments, draft & outbox persistence).
 */
export function createChatInput(options: ChatInputOptions) {
  const host = useHost();
  const { store, origin, conversationId } = options;
  const { edit } = store;
  const flush = () => void drainOutbox(store, host, origin, conversationId);

  const members = computed(() =>
    options.members().map((member) => ({
      id: member.agentId,
      name: host.agent(member.agentId)?.name ?? member.agentId,
      busy: activeReply(member.status),
    })),
  );

  const captainExtra = computed(() => {
    if (!options.group()) return [];
    const captain = host.captain();
    return captain ? [{ id: captain.id, name: captain.name }] : [];
  });

  const mentionable = computed(() => {
    const current = members();
    if (!options.group()) return current;
    const captain = host.captain();
    if (!captain || current.some((member) => member.id === captain.id))
      return current;
    return [...current, { id: captain.id, name: captain.name, busy: false }];
  });

  const transport = useTransport();
  const getQueryClient = useQueryClientAccessor();

  const filesEnabled = signal(false);
  const filesQuery = useQuery(() =>
    projectsApi.queries.files(transport, options.projectId() ?? "", {
      enabled: filesEnabled(),
    }),
  );
  const files = computed(() =>
    options.projectId() ? (filesQuery.data()?.files ?? []) : [],
  );
  function askFiles() {
    const projectId = options.projectId();
    if (!projectId) return;
    if (!filesEnabled()) {
      filesEnabled.set(true);
      return;
    }
    const queryKey = queryKeys.projects.files(projectId);
    const client = untracked(getQueryClient);
    void client.cancelQueries({ queryKey }, { revert: false, silent: true });
    void client.invalidateQueries({ queryKey });
  }

  const skillsEnabled = signal(false);
  const skillsQuery = useQuery(() =>
    conversationsApi.queries.skills(transport, conversationId, {
      enabled: skillsEnabled(),
    }),
  );
  const skills = computed(() => skillsQuery.data()?.skills ?? []);
  function askSkills() {
    if (!skillsEnabled()) {
      skillsEnabled.set(true);
      return;
    }
    void untracked(getQueryClient).invalidateQueries({
      queryKey: queryKeys.conversations.skills(conversationId),
    });
  }

  function describe(item: MenuItem) {
    if (item.kind === "task") return item.label;
    if (item.kind === "skill") return item.description;
    if (item.kind === "file") return uiText("projectFile");
    return uiText(item.hint ? "memberWorking" : "askForAReply");
  }

  const uploads = store.uploads(host, conversationId);
  const files$ = attachment({ uploads, blocked: options.blocked });
  const drafts = draft({ save: (doc) => edit({ doc }) });
  const limits = limit();
  const out = serialize(uploads);
  const quotes = quote();

  // Upload states change without the document changing: re-read them for the Send button.
  effect(() => {
    store.states();
    out.refresh();
  });

  /** The members as `@` names them, for reading a message's mentions back. */
  const mentionRefs = () => {
    const list = mentionable();
    return list.map((member) => ({
      id: member.id,
      label: mentionLabel(member, list),
    }));
  };

  function stopConversation() {
    void host.action(() =>
      host.call("conversations", "stop", { conversationId }),
    );
  }

  const editor = chatText.createEditor({
    doc: untracked(() => store.doc()),
    plugins: [
      submitKeys({
        onSubmit: () => send(),
        escape: () =>
          options.writing() && out.state().blank ? stopConversation : undefined,
      }),
      mention({
        members: () => {
          if (!options.group()) return [];
          const list = mentionable();
          return list.map((member) => ({
            ...member,
            name: mentionLabel(member, list),
          }));
        },
        skills,
        onSkills: askSkills,
        files,
        onFiles: askFiles,
        tasks: () => host.tasks(),
        groupId: conversationId,
        describe,
        wide: options.wide,
      }),
      files$,
      drafts,
      limits,
      quotes,
      out,
    ],
  });

  const resume =
    untracked(() => !isBlankDoc(editor.doc())) && !options.blocked();

  const text = computed(() => {
    editor.revision();
    return out.text();
  });

  const target = computed(
    () => {
      const steward = options.steward();
      return composerTarget({
        text: text(),
        members: members(),
        extra: captainExtra(),
        sticky: store.sticky(),
        steward: steward
          ? {
              id: steward,
              name: host.agent(steward)?.name ?? steward,
            }
          : undefined,
      });
    },
    { equals: sameComposerTarget },
  );

  const names = () =>
    target()
      .ids.map((id) => host.agent(id)?.name ?? id)
      .join(", ");

  const waitsFor = () =>
    members()
      .filter((member) => member.busy && target().ids.includes(member.id))
      .map((member) => member.name)
      .join(", ");

  const blocksOf = (doc: DocNode) => doc.content ?? [];

  function messageNodes(message: {
    text: string;
    blocks?: PasteRange[];
    attachments: readonly AttachmentView[];
  }) {
    const nodes = blocksOf(
      chatText.read({
        text: message.text,
        blocks: message.blocks,
        mentions: mentionRefs(),
      }),
    );
    if (message.attachments.length)
      nodes.push({
        type: DOC_NODES.paragraph,
        content: message.attachments.map((file) => ({
          type: DOC_NODES.file,
          attrs: {
            id: file.id,
            name: file.name,
            contentType: file.contentType,
            size: file.size,
          },
        })),
      });
    return nodes;
  }

  function prepend(value: string) {
    const nodes = blocksOf(
      chatText.read({ text: value, mentions: mentionRefs() }),
    );
    if (isBlankDoc(editor.doc())) editor.insert(nodes);
    else editor.insert([...nodes, { type: DOC_NODES.paragraph }], 0);
    editor.focus();
  }

  function pullBack(message: MessageView) {
    const pulled = attachmentsOf(message);
    store.remember(pulled);
    const nodes = messageNodes({
      text: message.text,
      blocks: message.data.blocks as PasteRange[] | undefined,
      attachments: pulled,
    });
    if (isBlankDoc(editor.doc()))
      editor.setDoc({ type: DOC_NODES.doc, content: nodes });
    else
      editor.insert(
        pulled.length ? nodes : [...nodes, { type: DOC_NODES.paragraph }],
        0,
      );
    editor.focus();
  }

  let appliedWidgetDraft: { conversationId: string; text: string } | undefined;
  effect(() => {
    const suggestion = options.widgetDraft?.();
    if (
      !suggestion ||
      suggestion === appliedWidgetDraft ||
      suggestion.conversationId !== conversationId
    )
      return;
    appliedWidgetDraft = suggestion;
    untracked(() => prepend(suggestion.text));
  });

  effect(() => {
    const selected = options.quote?.();
    if (
      options.blocked() ||
      !selected ||
      quoted.has(selected) ||
      selected.conversationId !== conversationId
    )
      return;
    quoted.add(selected);
    untracked(() => quotes.append(selected.text));
  });

  const state = () => out.state();
  const sendable = () =>
    !limits.tooLong() &&
    !options.offline() &&
    !state().blank &&
    !state().uploading &&
    !state().failed &&
    !options.blocked() &&
    state().files <= MAX_ATTACHMENTS;

  const outgoing = () => store.outgoing();
  const queuing = computed(() =>
    deliveries({
      outgoing: outgoing(),
      landed: store.landed(),
      shown: shownMessageIds(
        host.section<TimelineSection>(
          `conversations.${conversationId}`,
          "timeline",
        )?.messages ?? [],
        options.held(),
      ),
    }).filter((entry) => entry.waitsFor.length),
  );

  function removeOutgoing(id: string) {
    return outgoing().filter((item) => item.id !== id);
  }

  function send() {
    if (!sendable()) return;
    drafts.flush();
    const targetAtSend = target();
    const sent = out.read();
    store.forget(
      host,
      conversationId,
      sent.attachments.map((file) => file.id),
    );
    const mentions = options.group() ? targetAtSend.mentions : undefined;
    edit({
      sticky: options.group() ? targetAtSend.sticky : undefined,
      outgoing: [
        ...outgoing(),
        placedNow({
          id: crypto.randomUUID(),
          text: sent.text,
          blocks: sent.blocks,
          mentions,
          attachments: sent.attachments,
          at: Date.now(),
          waitsFor: waitsForOf({
            kind: options.kind(),
            members: options.members(),
            steward: options.steward(),
            mentions,
            captainId: host.captain()?.id,
          }),
        }),
      ],
    });
    editor.clear();
    drafts.flush();
    flush();
    editor.focus();
  }

  function restore(message: Outgoing) {
    store.remember(message.attachments);
    const nodes = messageNodes(message);
    edit({ outgoing: removeOutgoing(message.id) });
    if (isBlankDoc(editor.doc()))
      editor.setDoc({ type: DOC_NODES.doc, content: nodes });
    else editor.insert(nodes, 0);
    editor.focus();
  }

  effect(() => {
    const message = store.editing();
    if (!message) return;
    store.editing.set(undefined);
    untracked(() => restore(message));
  });

  function toggleRecipient(id: string) {
    edit({ sticky: toggleStickyRecipient(target().ids, id) });
  }

  function setStickyEveryone(everyone: boolean) {
    edit({ sticky: everyone ? "everyone" : undefined });
  }

  const attachDisabled = () => options.blocked() || options.offline();

  function pickFiles() {
    if (!attachDisabled()) void host.action(() => files$.pick(editor));
  }

  function insertTrigger(char: "@" | "#" | "/") {
    if (!options.blocked()) editor.insertTrigger(char);
  }

  function dismissKeyboard() {
    editor.blur();
    Keyboard.dismiss();
  }

  return {
    editor,
    resume,
    members,
    target,
    names,
    waitsFor,
    state,
    tooLong: limits.tooLong,
    sendable,
    queuing,
    attachDisabled,
    send,
    pickFiles,
    insertTrigger,
    dismissKeyboard,
    pullBack,
    restore,
    removeOutgoing,
    toggleRecipient,
    setStickyEveryone,
  };
}

export type ChatInputController = ReturnType<typeof createChatInput>;

/** Shared rich editor surface wrapping `chatText.Editor` for both UI versions. */
export function ChatInputField(props: {
  controller: ChatInputController;
  surface?: EditorStyle;
  testID?: string;
  label?: string;
  placeholder: string;
  editable: boolean;
  autoFocus?: boolean;
  maxHeight?: number;
  minHeight?: number;
  padding?: { top: number; bottom: number; left: number; right: number };
  inputAccessoryViewID?: string;
  style?: ViewStyle;
}) {
  return (
    <EditorSurfaceSkin surface={props.surface}>
      <chatText.Editor
        editor={props.controller.editor}
        testID={props.testID}
        label={props.label ?? uiText("message")}
        placeholder={props.placeholder}
        editable={props.editable}
        autoFocus={props.autoFocus}
        maxHeight={props.maxHeight}
        minHeight={props.minHeight}
        padding={props.padding}
        inputAccessoryViewID={props.inputAccessoryViewID}
        style={props.style}
      />
    </EditorSurfaceSkin>
  );
}
