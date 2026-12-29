import type {
  AttachmentView,
  BoardTaskDetail,
  TaskActivityView,
} from "@eta/client-contracts";
import type { ViewStyle } from "nsh";
import type { EditorStyle } from "../shared/editor-skin-types";
import { MAX_ATTACHMENTS } from "@eta/client-contracts";
import { isBlankDoc } from "@eta/client-contracts/composer-doc";
import { cleanup, computed, effect, Keyboard, signal, untracked } from "nsh";
import { useQuery, useQueryClientAccessor } from "tanstack-query-nsh";
import { conversationsApi } from "../api/domains/conversations";
import { queryKeys } from "../api/keys";
import { useTransport } from "../api/transport";
import {
  attachment,
  chatText,
  draft,
  limit,
  mention,
  openDocDraft,
  serialize,
  submitKeys,
} from "../components/eta-editor";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { openCommentFiles } from "../shared/comment-files";
import {
  commentDraftKey,
  commentFilesKey,
  taskMentionMembers,
} from "../shared/comment-route";
import { isTouchIme } from "../shared/pointer";
import { randomUUID } from "../shared/random-uuid";
import { EditorSurfaceSkin } from "./editor-skin";

export { commentFilesKey, openCommentFiles };

/** Opens the persisted `EtaEditor` draft document for a task's comment box. */
export function openTaskCommentDraft(
  origin: string | undefined,
  taskId: string,
) {
  return openDocDraft(commentDraftKey(origin, taskId));
}

export interface CommentPostHooks {
  /** Called as the comment leaves the box (optimistic clear). */
  sent?: () => void;
  /** Called if the host refuses the comment (restores draft & files). */
  failed?: () => void;
  /** Called once the host confirms receipt. */
  done?: () => void;
}

export interface TaskCommentInputOptions {
  taskId: string;
  store: ReturnType<typeof openTaskCommentDraft>;
  files: ReturnType<typeof openCommentFiles>;
  task: () => BoardTaskDetail | undefined;
  activity: () => readonly TaskActivityView[];
  /** Sent as a note: wakes nobody (#790). */
  note: () => boolean;
  /** Stretches the mention popover across the full editor box (narrow sidebars). */
  wide?: () => boolean;
  /** External posting signal (used by Legacy `TaskDetailState`). */
  posting?: () => boolean;
  /** Optional custom post handler (used by Legacy `TaskDetailState`). */
  post?: (
    text: string,
    mentions: string[],
    attachments: readonly AttachmentView[],
    hooks: CommentPostHooks,
    wake?: false,
  ) => Promise<boolean>;
}

/**
 * Shared task comment composer controller used by both Minimalist and Colorful UIs.
 * Wires `chatText.createEditor` (`richText`, `codeBlock`, `pasteBlock`, `pictures`,
 * `submitKeys`, `mention`, `attachment`, `draft`, `limit`, `serialize`) with shared
 * `commentDraftKey` / `commentFilesKey` persistence and failed-send recovery.
 */
export function createTaskCommentInput(options: TaskCommentInputOptions) {
  const host = useHost();
  const { store, files } = options;
  const takesFiles = () => host.can("tasks.attach");
  const uploads = files.uploads(host, options.taskId);
  const files$ = attachment({ uploads, blocked: () => !takesFiles() });
  const drafts = draft({ save: store.save });
  const limits = limit();
  const out = serialize(uploads);

  // Upload states change without the document changing: re-read them for the Send button.
  effect(() => {
    files.queue.states();
    out.refresh();
  });

  // The task's own agents first (its executor, who ran in it, who spoke on it), then the others.
  const members = () => {
    const item = options.task();
    const conversation = item?.conversationId
      ? host.conversation(item.conversationId)
      : undefined;
    return taskMentionMembers({
      task: item,
      activity: options.activity(),
      agents: host.agents(),
      projects: host.projects(),
      conversation,
    });
  };

  const transport = useTransport();
  const getQueryClient = useQueryClientAccessor();
  const conversationId = () => options.task()?.conversationId ?? "";
  const skillsEnabled = signal(false);
  const skillsQuery = useQuery(() => {
    const id = conversationId();
    return conversationsApi.queries.skills(transport, id, {
      enabled: Boolean(id) && skillsEnabled(),
    });
  });
  const skills = computed(() =>
    conversationId() ? (skillsQuery.data()?.skills ?? []) : [],
  );
  function askSkills() {
    const id = conversationId();
    if (!id) return;
    if (!skillsEnabled()) {
      skillsEnabled.set(true);
      return;
    }
    void untracked(getQueryClient).invalidateQueries({
      queryKey: queryKeys.conversations.skills(id),
    });
  }

  const enterSends = !isTouchIme();
  const editor = chatText.createEditor({
    doc: untracked(() => store.doc()),
    plugins: [
      submitKeys({
        enter: enterSends ? "send" : "newline",
        onSubmit: () => void submit(),
      }),
      mention({
        members,
        skills,
        onSkills: askSkills,
        tasks: () => host.tasks(),
        groupId: untracked(() => options.task()?.conversationId ?? undefined),
        describe: (item) =>
          item.kind === "task"
            ? item.label
            : item.kind === "skill"
              ? item.description
              : uiText("askForAReply"),
        wide: options.wide,
      }),
      files$,
      drafts,
      limits,
      out,
    ],
  });

  const localPosting = signal(false);
  const posting = options.posting ?? localPosting;
  let attempt: { key: string; id: string } | undefined;

  async function defaultPost(
    text: string,
    commentMentions: string[],
    attachments: readonly AttachmentView[],
    hooks: CommentPostHooks,
    wake?: false,
  ): Promise<boolean> {
    const body = text.trim();
    if ((!body && !attachments.length) || localPosting()) return false;
    localPosting.set(true);
    const key = JSON.stringify([
      body,
      attachments.map((file) => file.id),
      wake ?? null,
    ]);
    if (attempt?.key !== key) attempt = { key, id: randomUUID() };
    const clientId = attempt.id;
    hooks.sent?.();
    try {
      const result = await host.action(() =>
        host.call("tasks", "comment", {
          taskId: options.taskId,
          body,
          clientId,
          ...(commentMentions.length ? { mentions: commentMentions } : {}),
          ...(attachments.length
            ? { attachments: attachments.map((file) => file.id) }
            : {}),
          ...(wake === false ? { wake: false } : {}),
        }),
      );
      if (result === undefined) {
        hooks.failed?.();
        return false;
      }
      attempt = undefined;
      hooks.done?.();
      return true;
    } finally {
      localPosting.set(false);
    }
  }

  const post = options.post ?? defaultPost;

  const disabled = () => {
    const now = out.state();
    return (
      posting() ||
      now.blank ||
      now.uploading > 0 ||
      now.failed > 0 ||
      now.files > MAX_ATTACHMENTS ||
      limits.tooLong()
    );
  };

  let alive = true;
  cleanup(() => {
    alive = false;
  });

  /**
   * Posts what is in the box, and empties it as the comment goes (its draft and files with it).
   * If the host refuses it, the box takes it back as it was (words, mentions, files): alone if the
   * box is still empty, else above what was written since, which stays.
   */
  async function submit() {
    if (disabled()) return;
    drafts.flush();
    const sent = out.read();
    const doc = editor.doc();
    let inBox = true;
    let returned: string | undefined;
    await post(
      sent.text,
      sent.mentions,
      sent.attachments,
      {
        sent() {
          if (!inBox) return;
          if (!alive) {
            if (JSON.stringify(store.doc()) === JSON.stringify(doc)) {
              store.save({ type: "doc", content: [{ type: "paragraph" }] });
              inBox = false;
            }
            return;
          }
          if (
            returned !== undefined &&
            JSON.stringify(editor.doc()) !== returned
          ) {
            return;
          }
          editor.clear();
          drafts.flush();
          inBox = false;
        },
        failed() {
          if (inBox) return;
          inBox = true;
          if (!alive) {
            const saved = store.doc();
            if (!saved || isBlankDoc(saved)) store.save(doc);
            return;
          }
          if (isBlankDoc(editor.doc())) editor.setDoc(doc);
          else editor.insert(doc.content ?? [], 0);
          drafts.flush();
          returned = JSON.stringify(editor.doc());
        },
        done() {
          if (!alive) return;
          const now = out.state();
          if (now.uploading > 0 || now.failed > 0) return;
          files.sent(
            host,
            options.taskId,
            sent.attachments.map((file) => file.id),
            out.read().attachments,
          );
        },
      },
      options.note() ? false : undefined,
    );
  }

  /** ＋: pick files from the device. */
  const pick = () => void host.action(() => files$.pick(editor));
  /** Pick photos from the device's library. */
  const pickPhotos = () => void host.action(() => files$.pickImages(editor));
  const insertTrigger = (char: "@" | "#" | "/") => editor.insertTrigger(char);
  const dismissKeyboard = () => {
    editor.blur();
    Keyboard.dismiss();
  };

  /** The agents the draft @mentions now, read again as it changes. */
  const mentions = out.mentions;

  return {
    editor,
    enterSends,
    submit,
    disabled,
    posting,
    tooLong: limits.tooLong,
    pick,
    pickPhotos,
    insertTrigger,
    dismissKeyboard,
    takesFiles,
    mentions,
  };
}

export type TaskCommentInputController = ReturnType<
  typeof createTaskCommentInput
>;

/** Shared rich editor surface wrapping `chatText.Editor` for task comment boxes. */
export function TaskCommentInputField(props: {
  controller: TaskCommentInputController;
  surface?: EditorStyle;
  testID?: string;
  label?: string;
  placeholder: string;
  editable?: boolean;
  autoFocus?: boolean;
  minHeight?: number;
  maxHeight?: number;
  clip?: boolean;
  padding?: { top: number; bottom: number; left: number; right: number };
  variant?: "body" | "small";
  inputAccessoryViewID?: string;
  style?: ViewStyle;
}) {
  return (
    <EditorSurfaceSkin surface={props.surface}>
      <chatText.Editor
        editor={props.controller.editor}
        testID={props.testID}
        label={props.label ?? uiText("comment")}
        placeholder={props.placeholder}
        editable={props.editable}
        autoFocus={props.autoFocus}
        minHeight={props.minHeight}
        maxHeight={props.maxHeight}
        clip={props.clip}
        padding={props.padding}
        variant={props.variant}
        inputAccessoryViewID={props.inputAccessoryViewID}
        style={props.style}
      />
    </EditorSurfaceSkin>
  );
}
