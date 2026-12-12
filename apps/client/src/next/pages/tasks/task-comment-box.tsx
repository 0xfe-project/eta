import type {
  AttachmentView,
  BoardTaskDetail,
  TaskActivityView,
} from "@eta/client-contracts";
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "@eta/client-contracts";
import { cleanup, effect, keymap, Picker, signal, Storage, View } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { openCommentFiles } from "../../../shared/comment-files";
import {
  activeMentionQuery,
  applyMentionSelection,
  commentFilesKey,
  extractMentionsFromText,
  taskMentionMembers,
  useCommentRoute,
} from "../../../shared/comment-route";
import { readUri } from "../../../shared/local-file";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  isDarkCanvas,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  avatar,
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText, WinkfoldAvatar } from "../../ui";

const composerFontSize = 13;
const composerLineHeight = 20;
const textareaMinHeight = 24;
const textareaMaxHeight = 96;
const attachmentLabelMaxWidth = 240;

interface DraftEntry {
  text: ReturnType<typeof signal<string>>;
  noteOnly: ReturnType<typeof signal<boolean>>;
  loaded: boolean;
}

const drafts = new Map<string, DraftEntry>();

const nextDraftStorageKey = (origin: string | undefined, taskId: string) =>
  `eta.next-task-comment.v1.${JSON.stringify([origin, taskId])}`;

function openTaskDraft(key: string): DraftEntry {
  let entry = drafts.get(key);
  if (!entry) {
    entry = {
      text: signal(""),
      noteOnly: signal(false),
      loaded: false,
    };
    drafts.set(key, entry);
    void Storage.getItem(key)
      .then((raw) => {
        if (!raw || (entry!.text() ?? "") !== "") return;
        const parsed = JSON.parse(raw) as {
          text?: string;
          noteOnly?: boolean;
        };
        if (typeof parsed.text === "string") entry!.text.set(parsed.text);
        if (typeof parsed.noteOnly === "boolean")
          entry!.noteOnly.set(parsed.noteOnly);
      })
      .catch(() => {})
      .finally(() => {
        entry!.loaded = true;
      });
  }
  return entry;
}

function saveTaskDraft(key: string, text: string, noteOnly: boolean) {
  if (!text && !noteOnly) {
    void Storage.removeItem(key).catch(() => {});
  } else {
    void Storage.setItem(key, JSON.stringify({ text, noteOnly })).catch(
      () => {},
    );
  }
}

/**
 * Unified Next UI Task Comment Composer used by both `NextTaskDetailPane` and `DockedTaskDetail`:
 * - `@mention` autocomplete for the task's agents (keyboard + click, `mentionLabel` disambiguation)
 * - File attachments via `tasks.attach` (picker + paste + progress + remove)
 * - Per-task draft persistence (survives switching tasks/tabs)
 * - Live wake-routing preview + Note only toggle + failed-send draft recovery
 */
export function NextTaskCommentBox(props: {
  taskId: string;
  task: BoardTaskDetail | undefined;
  activity: readonly TaskActivityView[];
  assigneeName: string;
  compact?: boolean;
  inputTestID?: string;
  sendTestID?: string;
  noteOnlyTestID?: string;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();

  const origin = () => host.address()?.origin;
  const draftKey = () => nextDraftStorageKey(origin(), props.taskId);
  const filesKey = () => commentFilesKey(origin(), props.taskId);

  const sending = signal(false);
  const mentionIdx = signal(0);
  const dismissedAt = signal<number | undefined>(undefined);
  const attached = signal<string[]>([]);
  const labels = signal<Record<string, string>>({});

  const draft = () => openTaskDraft(draftKey());
  const commentText = () => draft().text() ?? "";
  const noteOnly = () => draft().noteOnly() ?? false;

  const setCommentText = (value: string) => {
    const entry = draft();
    entry.text.set(value);
    saveTaskDraft(draftKey(), value, entry.noteOnly() ?? false);
    dismissedAt.set(undefined);
    mentionIdx.set(0);
  };

  const setNoteOnly = (value: boolean) => {
    const entry = draft();
    entry.noteOnly.set(value);
    saveTaskDraft(draftKey(), entry.text() ?? "", value);
  };

  const filesStore = () => openCommentFiles(filesKey());
  const takesFiles = () => host.can("tasks.attach");
  const uploads = () => filesStore().uploads(host, props.taskId);

  // Sync persisted attachments when switching tasks or when Storage finishes loading.
  effect(() => {
    const store = filesStore();
    if (!store.ready()) return;
    const states = store.queue.states();
    const persisted = Object.entries(states)
      .filter(([, s]) => s.state === "done")
      .map(([id, s]) => ({
        id,
        name: s.state === "done" ? s.attachment.name : id,
      }));
    if (persisted.length > 0 && attached().length === 0) {
      attached.set(persisted.map((p) => p.id));
      labels.set(Object.fromEntries(persisted.map((p) => [p.id, p.name])));
    }
  });

  const stateOf = (id: string) => filesStore().queue.states()[id];
  const doneAttachments = (): AttachmentView[] =>
    attached()
      .map((id) => stateOf(id))
      .filter(
        (s): s is { state: "done"; attachment: AttachmentView } =>
          s?.state === "done",
      )
      .map((s) => s.attachment);

  const busyUploads = () =>
    attached().some((id) => {
      const s = stateOf(id)?.state;
      return s === "uploading" || s === "failed";
    });

  function addFiles(list: readonly File[]) {
    if (!takesFiles()) return;
    const store = filesStore();
    const uploader = uploads();
    for (const file of list) {
      if (attached().length >= MAX_ATTACHMENTS) break;
      const id = crypto.randomUUID();
      attached.update((all) => [...all, id]);
      labels.update((all) => ({ ...all, [id]: file.name || id }));
      uploader.start(id, file);
    }
    void store;
  }

  async function addUris(uris: readonly string[]) {
    for (const uri of uris) {
      const read = await readUri(uri, MAX_ATTACHMENT_BYTES).catch(
        () => undefined,
      );
      if (read?.kind === "file") addFiles([read.file]);
    }
  }

  async function pickFiles() {
    if (!takesFiles() || sending()) return;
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
    const store = filesStore();
    store.queue.clear(
      host,
      {
        attach: (args) =>
          host.call("tasks", "attach", { ...args, taskId: props.taskId }),
        unattach: (attachId) =>
          host.call("tasks", "unattach", {
            taskId: props.taskId,
            id: attachId,
          }),
      },
      [id],
    );
    attached.update((all) => all.filter((x) => x !== id));
    labels.update((all) => {
      const { [id]: _, ...rest } = all;
      return rest;
    });
  }

  const members = () => {
    const item = props.task;
    const conversation = item?.conversationId
      ? host.conversation(item.conversationId)
      : undefined;
    return taskMentionMembers({
      task: item,
      activity: props.activity,
      agents: host.agents(),
      projects: host.projects(),
      conversation,
    });
  };

  const activeQuery = () => activeMentionQuery(commentText());
  const mentionSuggestions = () => {
    const q = activeQuery();
    if (!q || dismissedAt() === q.start) return [];
    const needle = q.query.toLowerCase();
    return members().filter((m) => m.name.toLowerCase().includes(needle));
  };
  const mentionOpen = () => mentionSuggestions().length > 0;

  function selectMention(name: string) {
    const q = activeQuery();
    if (!q) return;
    setCommentText(applyMentionSelection(commentText(), q.start, name));
  }

  effect(() => {
    if (!mentionOpen()) return;
    cleanup(
      keymap.bind(
        {
          down: () =>
            mentionIdx.update(
              (i) => (i + 1) % Math.max(1, mentionSuggestions().length),
            ),
          up: () =>
            mentionIdx.update((i) => {
              const len = Math.max(1, mentionSuggestions().length);
              return (i - 1 + len) % len;
            }),
          tab: () => {
            const list = mentionSuggestions();
            const picked = list[mentionIdx()] ?? list[0];
            if (picked) selectMention(picked.name);
          },
          escape: () => {
            const q = activeQuery();
            if (q) dismissedAt.set(q.start);
          },
        },
        { when: "always" },
      ),
    );
  });

  const mentions = () => extractMentionsFromText(commentText(), members());

  const preview = useCommentRoute(
    {
      id: () => props.taskId,
      task: () => props.task,
      executorName: () => {
        const execId =
          props.task?.assigneeAgentId ?? props.task?.createdBy.agentId;
        return execId ? host.agent(execId)?.name : undefined;
      },
    },
    mentions,
    noteOnly,
  );

  const wakeHint = () => {
    const line = preview.line();
    if (line) return line;
    return noteOnly()
      ? text("nextNoteOnlyHint")
      : `${text("nextWakeExecutorHint")} ${props.assigneeName}`;
  };

  const canSend = () =>
    !sending() &&
    !busyUploads() &&
    attached().length <= MAX_ATTACHMENTS &&
    (commentText().trim().length > 0 || doneAttachments().length > 0);

  async function postComment() {
    if (mentionOpen()) {
      const list = mentionSuggestions();
      const picked = list[mentionIdx()] ?? list[0];
      if (picked) {
        selectMention(picked.name);
        return;
      }
    }
    const content = commentText().trim();
    const files = doneAttachments();
    if ((!content && files.length === 0) || sending() || busyUploads()) return;

    const prevText = commentText();
    const prevAttached = attached();
    const prevLabels = labels();
    const commentMentions = mentions();
    const isNote = noteOnly();

    sending.set(true);
    setCommentText("");
    attached.set([]);
    labels.set({});

    const res = await host.action(() =>
      host.call("tasks", "comment", {
        taskId: props.taskId,
        body: content,
        ...(commentMentions.length ? { mentions: commentMentions } : {}),
        ...(files.length ? { attachments: files.map((f) => f.id) } : {}),
        ...(isNote ? { wake: false } : {}),
      }),
    );

    if (res === undefined) {
      setCommentText(prevText);
      attached.set(prevAttached);
      labels.set(prevLabels);
    } else {
      filesStore().sent(
        host,
        props.taskId,
        files.map((f) => f.id),
        [],
      );
    }
    sending.set(false);
  }

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  return (
    <View testID="next-task-comment-box" style={{ gap: space[4] }}>
      {/* @mention autocomplete menu */}
      <If when={mentionOpen()}>
        <View
          testID="next-task-mention-menu"
          style={{
            ...nextElevation(c()).popoverStyle,
            borderRadius: radius.lg,
            padding: space[4],
            gap: space[2],
          }}
        >
          <Each of={mentionSuggestions()} key={(m) => m.id}>
            {(member, index) => {
              const active = () => index() === mentionIdx();
              return (
                <View
                  testID={`next-task-mention-opt-${member().id}`}
                  role="button"
                  accessibilityLabel={member().name}
                  accessibilityState={{ selected: active() }}
                  onPress={() => selectMention(member().name)}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[8],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor: active() ? c().selected : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <WinkfoldAvatar
                    seed={member().id}
                    size={avatar.sm}
                    shape="circle"
                  />
                  <NextText
                    variant="caption"
                    weight={active() ? weight.strong : weight.medium}
                    style={{ flex: 1 }}
                  >
                    {member().name}
                  </NextText>
                  <NextText variant="caption" tone="faint">
                    {uiText("askForAReply")}
                  </NextText>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      {/* Main Composer Card */}
      <View
        style={{
          ...nextElevation(c()).popoverStyle,
          borderRadius: radius.lg,
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          gap: space[8],
        }}
      >
        <If when={attached().length > 0}>
          <View
            testID="next-task-comment-attachments"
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
                    testID={`next-task-attachment-${id()}`}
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
                      lines={1}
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
                        onPress={() => uploads().retry(id())}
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
                      testID={`next-task-attachment-remove-${id()}`}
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
          testID={props.inputTestID ?? "next-task-detail-comment-input"}
          accessibilityLabel={text("nextCommentPlaceholder")}
          value={commentText()}
          onChange={({ value }) => setCommentText(value)}
          onPaste={({ files: pasted, uris }) => {
            if (!takesFiles()) return;
            if (pasted.length > 0) addFiles(pasted);
            else if (uris.length > 0) void addUris(uris);
          }}
          multiline
          submitBehavior="submit"
          onSubmit={() => void postComment()}
          placeholder={text("nextCommentPlaceholder")}
          style={{
            width: "100%",
            minHeight: textareaMinHeight,
            maxHeight: textareaMaxHeight,
            backgroundColor: "transparent",
            fontFamily: fontFamily(fonts().interface, nextSansFont),
            fontSize: composerFontSize,
            lineHeight: composerLineHeight,
            color: c().ink,
            placeholderColor: c().faint,
          }}
        />

        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
          }}
        >
          <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
            <If when={takesFiles()}>
              <View
                testID="next-task-comment-attach-btn"
                role="button"
                accessibilityLabel={text("nextAttach")}
                onPress={() => void pickFiles()}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  width: control.sm,
                  height: control.sm,
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="plus" sm />
              </View>
            </If>
            <View
              testID="next-task-comment-wake-preview"
              style={{ flex: 1, minWidth: 0 }}
            >
              <NextText
                variant="caption"
                tone={noteOnly() ? "ink" : "muted"}
                lines={1}
              >
                {wakeHint()}
              </NextText>
            </View>
          </View>

          <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
            <View
              testID={props.noteOnlyTestID ?? "next-task-detail-note-only-btn"}
              role="button"
              accessibilityLabel={text("nextNoteOnly")}
              accessibilityState={{ checked: noteOnly() }}
              onPress={() => setNoteOnly(!noteOnly())}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: noteOnly() ? c().selected : "transparent",
                cursor: "pointer",
              }}
            >
              <NextText
                variant="caption"
                tone={noteOnly() ? "ink" : "muted"}
                weight={noteOnly() ? weight.medium : weight.regular}
              >
                {text("nextNoteOnly")}
              </NextText>
            </View>
            <View
              testID={props.sendTestID ?? "next-task-detail-send-btn"}
              role="button"
              accessibilityLabel={text("nextSend")}
              accessibilityState={{ disabled: !canSend() }}
              onPress={() => void postComment()}
              hoverStyle={canSend() ? { opacity: opacity.hover } : undefined}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: canSend() ? c().button : c().selected,
                boxShadow: canSend() ? [...shadowSet().primary] : [],
                opacity: canSend() ? 1 : opacity.disabled,
                cursor: canSend() ? "pointer" : "default",
              }}
            >
              <KubaiIcon
                name="send"
                sm
                tone={canSend() ? "buttonInk" : "muted"}
              />
              <If when={!props.compact}>
                <NextText
                  variant="caption"
                  tone={canSend() ? "buttonInk" : "muted"}
                  weight={weight.strong}
                >
                  {text("nextSend")}
                </NextText>
              </If>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}
