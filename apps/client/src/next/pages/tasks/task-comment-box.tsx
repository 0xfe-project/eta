import type { BoardTaskDetail, TaskActivityView } from "@eta/client-contracts";
import { signal, View, windowSize } from "nsh";
import {
  commentFilesKey,
  createTaskCommentInput,
  openCommentFiles,
  openTaskCommentDraft,
  TaskCommentInputField,
} from "../../../app/task-comment-input";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { shouldShowMobilePhotoPicker } from "../../../shared/mobile-photo-picker";
import { useCommentRoute } from "../../../shared/comment-route";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { canHover } from "../../../shared/pointer";
import { isActiveRunStatus } from "../../../shared/task-runs";
import {
  colors,
  focusRing,
  nextElevation,
  nextShadowFor,
  row,
} from "../../../shared/theme";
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
} from "../../ui";

const textareaMinHeight = 24;
const textareaMaxHeight = 96;
const editorPad = { top: space[4], bottom: space[4], left: 0, right: 0 };

export interface NextTaskCommentBoxProps {
  taskId: string;
  task: BoardTaskDetail | undefined;
  activity: readonly TaskActivityView[];
  assigneeName: string;
  compact?: boolean;
  inputTestID?: string;
  sendTestID?: string;
  noteOnlyTestID?: string;
}

/**
 * Unified Next UI Task Comment Composer used by both `NextTaskDetailPane` and `DockedTaskDetail`.
 * Keyed per `taskId` and backed by shared `EtaEditor` (`createTaskCommentInput`).
 */
export function NextTaskCommentBox(props: NextTaskCommentBoxProps) {
  return (
    <Each of={props.taskId ? [props.taskId] : []} key={(id) => id}>
      {(id) => <NextTaskCommentSession {...props} taskId={id()} />}
    </Each>
  );
}

function NextTaskCommentSession(props: NextTaskCommentBoxProps) {
  const host = useHost();
  const origin = host.address()?.origin;
  const store = openTaskCommentDraft(origin, props.taskId);
  const files = openCommentFiles(commentFilesKey(origin, props.taskId));
  return (
    <If when={store.ready() && files.ready()}>
      {() => <NextTaskCommentBody {...props} store={store} files={files} />}
    </If>
  );
}

function NextTaskCommentBody(
  props: NextTaskCommentBoxProps & {
    store: ReturnType<typeof openTaskCommentDraft>;
    files: ReturnType<typeof openCommentFiles>;
  },
) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const note = signal(false);

  const input = createTaskCommentInput({
    taskId: props.taskId,
    store: props.store,
    files: props.files,
    task: () => props.task,
    activity: () => props.activity,
    note,
    wide: () => Boolean(props.compact),
  });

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
    input.mentions,
    note,
  );

  const wakeHint = () => {
    const line = preview.line();
    if (line) return line;
    return note()
      ? text("nextNoteOnlyHint")
      : `${text("nextWakeExecutorHint")} ${props.assigneeName}`;
  };

  /**
   * Over a parent's box: a task with subtasks does not run itself, so its comment starts no run —
   * unless a run of its executor is going (one splitting the task), which does read it.
   */
  const parentHint = () =>
    props.task?.subtasks != null &&
    !props.task.runs.some(
      (run) => run.agentId === null && isActiveRunStatus(run.status),
    );

  const canSend = () => !input.disabled();
  const shadowSet = () => nextShadowFor(c());
  const accessoryId = createComposerAccessoryId("next-task-comment-accessory");
  const accessoryPrefix = () =>
    props.inputTestID
      ? `${props.inputTestID}-accessory`
      : "next-task-comment-accessory";

  return (
    <View
      testID="next-task-comment-box"
      style={{
        position: "relative",
        // design-value: order inside task pane/sidebar so mention popover draws above scroll
        zIndex: 2,
        gap: space[4],
      }}
    >
      <If when={input.tooLong()}>
        <NextText variant="caption" tone="warningInk">
          {uiText("composerTooLong")}
        </NextText>
      </If>

      {/* What a comment does where it is not obvious: a parent's comment starts no run */}
      <If when={parentHint()}>
        <NextText variant="caption" tone="muted">
          {uiText("parentCommentHint")}
        </NextText>
      </If>

      {/* Main Composer Card */}
      <View
        style={{
          position: "relative",
          ...nextElevation(c()).composerStyle,
          borderRadius: radius.lg,
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          gap: space[8],
        }}
      >
        <TaskCommentInputField
          controller={input}
          surface="next"
          testID={props.inputTestID ?? "next-task-detail-comment-input"}
          label={text("nextCommentPlaceholder")}
          placeholder={text("nextCommentPlaceholder")}
          variant={props.compact ? "small" : undefined}
          minHeight={textareaMinHeight}
          maxHeight={textareaMaxHeight}
          clip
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
          <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
            <If when={input.takesFiles()}>
              <View
                testID="next-task-comment-attach-btn"
                role="button"
                accessibilityLabel={text("nextAttach")}
                onPress={input.pick}
                hitSlop={
                  windowSize().width < NEXT_PHONE_WIDTH
                    ? (control.touch - control.lg) / 2
                    : undefined
                }
                hoverStyle={
                  canHover ? { backgroundColor: c().selectedSoft } : undefined
                }
                activeStyle={{
                  backgroundColor: c().selectedSoft,
                  opacity: opacity.hover,
                }}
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
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="plus" sm />
              </View>
              <If
                when={
                  shouldShowMobilePhotoPicker(
                    windowSize().width < NEXT_PHONE_WIDTH,
                  ) && input.takesFiles()
                }
              >
                <View
                  testID="next-task-comment-photos-btn"
                  role="button"
                  accessibilityLabel={text("nextPickPhotos")}
                  onPress={input.pickPhotos}
                  hitSlop={
                    windowSize().width < NEXT_PHONE_WIDTH
                      ? (control.touch - control.lg) / 2
                      : undefined
                  }
                  hoverStyle={
                    canHover ? { backgroundColor: c().selectedSoft } : undefined
                  }
                  activeStyle={{
                    backgroundColor: c().selectedSoft,
                    opacity: opacity.hover,
                  }}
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
                    flexShrink: 0,
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="image" sm />
                </View>
              </If>
            </If>
            <View
              testID="next-task-comment-wake-preview"
              style={{ flex: 1, minWidth: 0 }}
            >
              <NextText
                variant="caption"
                tone={note() ? "ink" : "muted"}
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
              accessibilityState={{ checked: note() }}
              onPress={() => note.set(!note())}
              hitSlop={
                windowSize().width < NEXT_PHONE_WIDTH
                  ? (control.touch - control.lg) / 2
                  : undefined
              }
              hoverStyle={
                canHover ? { backgroundColor: c().selectedSoft } : undefined
              }
              activeStyle={{
                backgroundColor: c().selectedSoft,
                opacity: opacity.hover,
              }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height:
                  windowSize().width < NEXT_PHONE_WIDTH
                    ? control.lg
                    : control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: note() ? c().selected : "transparent",
                cursor: "pointer",
              }}
            >
              <NextText
                variant="caption"
                tone={note() ? "ink" : "muted"}
                weight={weight.medium}
              >
                {text("nextNoteOnly")}
              </NextText>
            </View>
            <View
              testID={props.sendTestID ?? "next-task-detail-send-btn"}
              role="button"
              accessibilityLabel={text("nextSend")}
              accessibilityState={{
                disabled: !canSend(),
                busy: input.posting(),
              }}
              onPress={() => void input.submit()}
              hitSlop={
                windowSize().width < NEXT_PHONE_WIDTH
                  ? (control.touch - control.lg) / 2
                  : undefined
              }
              hoverStyle={
                canHover && canSend() ? { opacity: opacity.hover } : undefined
              }
              activeStyle={canSend() ? { opacity: opacity.muted } : undefined}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                height:
                  windowSize().width < NEXT_PHONE_WIDTH
                    ? control.lg
                    : control.sm,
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
      <NextComposerAccessory
        nativeID={accessoryId}
        testIDPrefix={accessoryPrefix()}
        showAttach={input.takesFiles()}
        attachDisabled={!input.takesFiles()}
        showPhotos={
          shouldShowMobilePhotoPicker(windowSize().width < NEXT_PHONE_WIDTH) &&
          input.takesFiles()
        }
        photosDisabled={!input.takesFiles()}
        onMention={() => input.insertTrigger("@")}
        onTask={() => input.insertTrigger("#")}
        onSkill={() => input.insertTrigger("/")}
        onAttach={input.pick}
        onPhotos={input.pickPhotos}
        onDismiss={input.dismissKeyboard}
      />
    </View>
  );
}
