import type { BoardTaskDetail } from "@eta/client-contracts";
import type { JSX, TextStyle } from "nsh";
import type { TaskDetailState } from "./task-detail-state";
import { keyboardFrame, platform, signal, View, windowSize } from "nsh";
import { tasksApi } from "../../api/domains/tasks";
import { useSubmit } from "../../api/use-submit";
import {
  commentFilesKey,
  createTaskCommentInput,
  openCommentFiles,
  openTaskCommentDraft,
  TaskCommentInputField,
} from "../../app/task-comment-input";
import {
  Button,
  colors,
  focusRing,
  grow,
  Icon,
  inCompact,
  Label,
  row,
  textFaces,
} from "../../components";
import { CheckControl } from "../../components/check-control";
import { Spinner } from "../../components/spinner";
import { StatusDot } from "../../components/status-dot";
import { densityDefaults } from "../../components/theme";
import {
  avatar,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { relativeTime, useHost } from "../../services/host";
import { taskFaceState } from "../../shared/avatar-state";
import { useCommentRoute } from "./comment-route";
import { ActorName } from "./creator";
import { activeExternalWait, externalWaitText, taskMoment } from "./facts";
import { confirmRerun } from "./run-confirm";
import { activeTaskRun, latestExecutorRun } from "./run-log";
import { statusName, TaskGlyph } from "./status";
import { StatusSelect } from "./status-select";
import { TaskStepsBlock } from "./steps-block";
import { TaskQuestions } from "./task-questions";

/** The width of a rail row's label; what goes under its value starts there. */
const railLabelWidth = 76;

/** A field's label column in the fields list. */
const fieldLabelWidth = 68;

/** The comment box's foot, under the editor: `regular` is the chat composer's (composer.tsx). */
const footHeight = { compact: 28, regular: 32, phone: 40 } as const;

export function TaskCommentBox(props: {
  state: TaskDetailState;
  /** The chat's task panel: the box `inset` in from its sides, the hint drawn by the panel. */
  panelInset?: number;
}) {
  const host = useHost();
  const origin = host.address()?.origin;
  const store = openTaskCommentDraft(origin, props.state.id);
  const files = openCommentFiles(commentFilesKey(origin, props.state.id));
  const c = colors();
  const phone = () => props.state.phone();
  return (
    <If when={store.ready() && files.ready()}>
      {() => (
        <View
          style={
            phone()
              ? {
                  backgroundColor: c().surface,
                  borderTopWidth: 1,
                  borderColor: c().border,
                  paddingHorizontal: space[12],
                  paddingVertical: space[12],
                  gap: space[8],
                }
              : {
                  gap: space[4],
                  marginHorizontal: props.panelInset,
                  flexShrink: 0,
                }
          }
        >
          <TaskQuestions state={props.state} />
          <CommentBox
            state={props.state}
            store={store}
            files={files}
            phone={phone()}
            hint={props.panelInset === undefined || phone()}
          />
        </View>
      )}
    </If>
  );
}

/**
 * The box itself, per Paper's "Task comment": the editor, 1 to 6 lines then it scrolls inside;
 * under it what ⏎ and ⇧⏎ do (with a keyboard) and a plain Comment button.
 */
function CommentBox(props: {
  state: TaskDetailState;
  store: ReturnType<typeof openTaskCommentDraft>;
  files: ReturnType<typeof openCommentFiles>;
  phone: boolean;
  /** The parent's line over the box (the chat's panel draws its own). */
  hint: boolean;
}) {
  const c = colors();
  const type = textFaces();
  const host = useHost();
  const note = signal(false);
  const input = createTaskCommentInput({
    taskId: props.state.id,
    store: props.store,
    files: props.files,
    task: props.state.task,
    activity: props.state.activity,
    note,
    posting: props.state.posting,
    post: props.state.post,
  });
  const preview = useCommentRoute(props.state, input.mentions, note);
  const { posting } = props.state;
  // In the conversation panel (compact): small text and a 28px foot; on a task's page the regular
  // body text and a 32px foot, the chat composer's. The button is 24 in both, 32 on a phone.
  const density = densityDefaults();
  const compact = inCompact();
  const line = () => type(density().editor).prose;
  const pad = space[8];
  return (
    <>
      <If when={props.hint}>
        <TaskCommentHint state={props.state} />
      </If>
      <If when={input.tooLong()}>
        <Label tone="warning" variant="caption">
          {uiText("composerTooLong")}
        </Label>
      </If>
      <View
        style={{
          borderWidth: 1,
          borderColor: input.editor.focused() ? c().ink : c().strong,
          backgroundColor: c().canvas,
          flexShrink: 0,
        }}
      >
        <TaskCommentInputField
          controller={input}
          label={uiText("comment")}
          placeholder={uiText("commentPlaceholder")}
          minHeight={line() + pad * 2}
          maxHeight={
            props.phone
              ? Math.max(
                  line() + pad * 2,
                  Math.min(
                    line() * 6 + pad * 2,
                    (windowSize().height - keyboardFrame().height) * 0.35,
                  ),
                )
              : line() * 6 + pad * 2
          }
          clip
          padding={{ top: pad, bottom: pad, left: space[12], right: space[12] }}
        />
        <View
          style={{
            ...row,
            justifyContent: "flex-end",
            gap: space[8],
            height: props.phone
              ? footHeight.phone
              : compact()
                ? footHeight.compact
                : footHeight.regular,
            paddingLeft: space[12],
            paddingRight: space[4],
          }}
        >
          <If when={input.takesFiles()}>
            <View
              role="button"
              accessibilityLabel={uiText("attachFiles")}
              onPress={input.pick}
              hoverStyle={{ opacity: opacity.muted }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                justifyContent: "center",
                width: props.phone ? control.lg : icon.md,
                height: props.phone ? control.lg : icon.md,
                flexShrink: 0,
                cursor: "pointer",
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
                testID="legacy-task-comment-photos-btn"
                role="button"
                accessibilityLabel={uiText("pickPhotos")}
                onPress={input.pickPhotos}
                hoverStyle={{ opacity: opacity.muted }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  justifyContent: "center",
                  width: props.phone ? control.lg : icon.md,
                  height: props.phone ? control.lg : icon.md,
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <Icon name="artifact" size={icon.md} tone="muted" />
              </View>
            </If>
          </If>
          <If when={host.can("tasks.commentRoute")}>
            <CheckControl
              label={uiText("commentNoteOnly")}
              checked={note()}
              onChange={note.set}
              size={icon.md}
              markSize={icon.sm}
              hoverStyle={{ opacity: opacity.muted }}
              style={{
                ...row,
                gap: space[4],
                height: props.phone ? control.lg : icon.md,
                flexShrink: 0,
                cursor: "pointer",
              }}
            >
              <Label variant="caption" tone={note() ? "ink" : "muted"}>
                {uiText("commentNoteOnly")}
              </Label>
            </CheckControl>
          </If>
          <View style={{ flex: 1 }} />
          <If when={!props.phone && input.enterSends}>
            <Label variant="caption" tone="faint">
              {uiText("commentKeysHint")}
            </Label>
          </If>
          <Button
            label={uiText("comment")}
            accessibilityLabel={uiText("sendComment")}
            size={props.phone ? control.lg : control.sm}
            labelTone={input.disabled() && !posting() ? "muted" : "ink"}
            // While a comment is on its way the button is busy (#380: a spinner after a moment,
            // shown for a while at least) and takes no press; ⏎ waits the same (`disabled`).
            busy={posting()}
            disabled={input.disabled() && !posting()}
            style={{ paddingHorizontal: props.phone ? space[16] : space[12] }}
            onPress={() => void input.submit()}
          />
        </View>
      </View>
      <If when={preview.line()}>
        <Label variant="caption" tone={note() ? "ink" : "muted"}>
          {preview.line()}
        </Label>
      </If>
    </>
  );
}

/** What a comment does where it is not obvious: over a parent's box, that it starts no run. */
export function TaskCommentHint(props: {
  state: TaskDetailState;
  style?: TextStyle;
}) {
  const { parentHint, task } = props.state;
  return (
    <If when={task() && parentHint(task()!)}>
      <Label variant="caption" tone="muted" style={props.style}>
        {uiText("parentCommentHint")}
      </Label>
    </If>
  );
}

export function TaskReviewActions(props: { state: TaskDetailState }) {
  const { executor, phone, review, submitting } = props.state;
  return (
    <View
      style={{
        ...row,
        gap: space[8],
      }}
    >
      <Button
        label={uiText("sendBack")}
        disabled={!executor() || submitting()}
        size={phone() ? control.touch : control.md}
        style={{ flex: phone() ? 1 : undefined }}
        onPress={() => review.set("todo")}
      />
      <Button
        label={uiText("acceptAsDone")}
        size={phone() ? control.touch : control.md}
        tone="primary"
        style={{ flex: phone() ? 1 : undefined }}
        onPress={() => review.set("done")}
      />
    </View>
  );
}

export function TaskFields(detail: {
  item: BoardTaskDetail;
  state: TaskDetailState;
}) {
  const host = useHost();
  const { phone } = detail.state;
  const item = () => detail.item;
  const executor = () =>
    host.agent(item().assigneeAgentId ?? item().createdBy.agentId);
  const fields = () =>
    [
      [uiText("executor"), executor()?.name ?? uiText("unassigned")],
      [
        uiText("taskBelongsTo"),
        item().ancestors?.at(-1)
          ? `#${item().ancestors!.at(-1)!.number} ${
              item().ancestors!.at(-1)!.title
            }`
          : "",
      ],
      [
        uiText("workspace"),
        item().workspace.mode === "worktree"
          ? uiText("draftWorktree")
          : (item().workspace.path ?? uiText("draftLocal")),
      ],
      [uiText("taskRun"), taskRunText(item(), executor()?.name)],
      [uiText("taskUpdated"), relativeTime(item().updatedAt)],
    ].filter(([, value]) => value);
  return (
    <View style={{ gap: space[8] }}>
      <View style={{ ...row, gap: space[8], alignItems: "flex-start" }}>
        <Label
          variant="caption"
          tone="muted"
          style={{ width: fieldLabelWidth }}
        >
          {uiText("status")}
        </Label>
        <View style={{ flex: 1, minWidth: 0 }}>
          <StatusSelect item={item()} state={detail.state} />
        </View>
      </View>
      <Each of={fields()} key={(field) => field[0]}>
        {(field) => (
          <View style={{ ...row, alignItems: "flex-start", gap: space[8] }}>
            <Label
              variant="caption"
              tone="muted"
              style={{ width: fieldLabelWidth }}
            >
              {field()[0]}
            </Label>
            <Label variant="small" style={{ flex: 1 }} weight={weight.regular}>
              {field()[1]}
            </Label>
          </View>
        )}
      </Each>
      <If
        when={
          item().status === "in_review" && !item().children?.length && !phone()
        }
      >
        <TaskReviewActions state={detail.state} />
      </If>
    </View>
  );
}

/**
 * Where the task's latest run stands, in a word or two: its executor's, not a mentioned agent's
 * answer. A failed run says whose it was when the caller knows the name of the agent that ran it.
 */
export function taskRunText(item: BoardTaskDetail, executorName?: string) {
  const extWait = activeExternalWait(item);
  if (extWait) return externalWaitText(extWait);
  const last = latestExecutorRun(item);
  if (!last) return uiText("taskNeverRun");
  if (last.status === "queued") return uiText("taskRunQueued");
  if (activeTaskRun(last)) return uiText("running");
  if (last.status === "completed" && last.startedAt && last.finishedAt)
    return uiText("taskRunCompleted", {
      time: uiText("taskMinutes", {
        count: Math.max(
          1,
          Math.round((last.finishedAt - last.startedAt) / 60_000),
        ),
      }),
    });
  if (last.status === "failed")
    return executorName
      ? uiText("taskRunFailedBy", { name: executorName })
      : uiText("taskRunFailed");
  return uiText(
    last.status === "completed" ? "taskCompleted" : "taskRunStopped",
  );
}

/** The desktop page's right rail: every property of the task, one row each. */
export function TaskRail(detail: {
  item: BoardTaskDetail;
  state: TaskDetailState;
  onTask: (id: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const { lock, replacing, search, submitting } = detail.state;
  const locked = { errorPolicy: "banner", lock } as const;
  const wait = useSubmit(tasksApi.mutations.addDependency, locked);
  const unwait = useSubmit(tasksApi.mutations.removeDependency, locked);
  const rerun = useSubmit(tasksApi.mutations.rerun, locked);
  const rerunning = () => rerun.pending();
  const item = () => detail.item;
  const executorId = () => item().assigneeAgentId ?? item().createdBy.agentId;
  const executor = () => host.agent(executorId());
  const parent = () => item().ancestors?.at(-1);
  const run = () => latestExecutorRun(item());
  const runText = () => taskRunText(item(), executor()?.name);
  /** A stopped or finished run starts over from the rail; a running one has Stop instead. */
  const canStartOver = () =>
    !item().children?.length && !!run() && !activeTaskRun(run()!);
  return (
    <View style={{ ...grow, gap: space[12] }}>
      <RailRow label={uiText("status")}>
        <StatusSelect item={item()} state={detail.state} />
      </RailRow>
      <RailRow label={uiText("executor")}>
        <If
          when={executor()}
          else={
            <Label variant="small" weight={weight.strong}>
              {uiText("unassigned")}
            </Label>
          }
        >
          {() => (
            <ActorName
              actor={{ kind: "agent", agentId: executorId() }}
              size={avatar.sm}
              state={taskFaceState(item())}
            />
          )}
        </If>
      </RailRow>
      <RailRow label={uiText("taskCreator")}>
        <ActorName actor={item().createdBy} size={avatar.sm} />
      </RailRow>
      <RailRow label={uiText("taskBelongsTo")}>
        <If
          when={parent()}
          else={
            <Label variant="caption" tone="muted">
              {uiText("pickAPieceOfWork")}
            </Label>
          }
        >
          {(entry) => (
            <View
              role="button"
              accessibilityLabel={entry().title}
              onPress={() => detail.onTask(entry().taskId)}
              style={{ cursor: "pointer", flex: 1, minWidth: 0 }}
            >
              <Label variant="small" weight={weight.strong} lines={2}>
                {`#${entry().number} ${entry().title}`}
              </Label>
            </View>
          )}
        </If>
      </RailRow>
      <RailRow label={uiText("workspace")}>
        <Label
          variant="small"
          weight={weight.strong}
          lines={2}
          style={{ flex: 1, minWidth: 0 }}
        >
          {item().workspace.mode === "worktree"
            ? uiText("taskOwnWorktree")
            : (item().workspace.path ?? uiText("taskProjectDirectory"))}
        </Label>
      </RailRow>
      <RailRow label={uiText("taskRun")}>
        <View style={{ ...row, gap: space[4] }}>
          <If when={run()}>
            {(last) => (
              <If
                when={activeTaskRun(last())}
                else={
                  <StatusDot
                    color={
                      last().status === "completed" ? c().green : c().muted
                    }
                  />
                }
              >
                <Spinner size={icon.sm} tone="muted" />
              </If>
            )}
          </If>
          <Label variant="caption" weight={weight.strong}>
            {runText()}
          </Label>
          <If when={canStartOver()}>
            <Button
              label={uiText("rerun")}
              icon="refresh"
              spinIcon
              tone="ghost"
              size={space[20]}
              iconSize={icon.sm}
              labelVariant="caption"
              labelWeight={weight.strong}
              busy={rerunning()}
              disabled={submitting() && !rerunning()}
              style={{ paddingHorizontal: space[4], gap: space[4] }}
              onPress={async () => {
                if (rerunning()) return;
                // It forgets the old session: asked first (#790).
                if (!(await confirmRerun(host, item().id))) return;
                void rerun.run({ taskId: item().id });
              }}
            />
          </If>
        </View>
      </RailRow>
      <If when={canStartOver()}>
        <View style={{ paddingLeft: railLabelWidth, marginTop: -space[12] }}>
          <Label variant="caption" tone="muted">
            {uiText("startOverHint")}
          </Label>
        </View>
      </If>
      <If when={item().dependsOn?.length}>
        <RailRow label={uiText("taskWaitsForLabel")} top>
          <View style={{ gap: space[4], flex: 1 }}>
            <Each of={item().dependsOn ?? []} key={(edge) => edge.taskId}>
              {(edge) => (
                <View style={{ gap: space[4] }}>
                  <View
                    role="button"
                    accessibilityLabel={edge().title}
                    onPress={() => detail.onTask(edge().taskId)}
                    style={{ ...row, gap: space[4], cursor: "pointer" }}
                  >
                    <TaskGlyph status={edge().status} size={icon.sm} />
                    <Label
                      variant="caption"
                      weight={weight.strong}
                      style={{ flex: 1 }}
                    >
                      {`#${edge().number} ${edge().title}`}
                    </Label>
                  </View>
                  <View
                    style={{ ...row, gap: space[8], paddingLeft: space[16] }}
                  >
                    <Label variant="caption" tone="muted">
                      {edge().state === "resolved"
                        ? uiText("taskReady")
                        : edge().state === "cancelled"
                          ? statusName("cancelled")
                          : uiText("taskWaitingState")}
                    </Label>
                    <CheckControl
                      label={uiText("mustBeDone")}
                      checked={edge().requireDone}
                      size={icon.sm}
                      disabled={submitting()}
                      style={{ ...row, gap: space[8] }}
                      onChange={(checked) =>
                        void wait.run({
                          taskId: item().id,
                          dependsOn: edge().taskId,
                          requireDone: checked,
                        })
                      }
                    >
                      <Label variant="caption" tone="muted">
                        {uiText("mustBeDone")}
                      </Label>
                    </CheckControl>
                    <View
                      role="button"
                      accessibilityLabel={uiText("removePrerequisite", {
                        number: edge().number,
                      })}
                      onPress={() =>
                        void unwait.run({
                          taskId: item().id,
                          dependsOn: edge().taskId,
                        })
                      }
                      style={{ cursor: "pointer" }}
                    >
                      <Icon name="close" size={icon.sm} />
                    </View>
                  </View>
                </View>
              )}
            </Each>
            <View
              role="button"
              accessibilityLabel={uiText("editPrerequisites")}
              onPress={() => {
                search.set("");
                replacing.set(true);
              }}
              style={{ paddingLeft: space[16], cursor: "pointer" }}
            >
              <Label variant="caption" tone="muted">
                {uiText("editPrerequisites")}
              </Label>
            </View>
          </View>
        </RailRow>
      </If>
      <If when={item().dependents?.length}>
        <RailRow label={uiText("waitedOnBy")} top>
          <View style={{ gap: space[4], flex: 1 }}>
            <Label variant="caption" tone="muted">
              {item().dependents!.length === 1
                ? uiText("oneTaskWaitsForIt")
                : uiText("taskDependentCount", {
                    count: item().dependents!.length,
                  })}
            </Label>
            <Each of={item().dependents ?? []} key={(edge) => edge.taskId}>
              {(edge) => (
                <View
                  role="button"
                  accessibilityLabel={edge().title}
                  onPress={() => detail.onTask(edge().taskId)}
                  style={{ gap: space[2], cursor: "pointer" }}
                >
                  <View style={{ ...row, gap: space[4] }}>
                    <TaskGlyph status={edge().status} size={icon.sm} />
                    <Label variant="caption" weight={weight.strong}>
                      {`#${edge().number} ${edge().title}`}
                    </Label>
                  </View>
                  <Label variant="caption" tone="muted">
                    {edge().status === "todo"
                      ? uiText("taskWaitingState")
                      : statusName(edge().status)}
                  </Label>
                </View>
              )}
            </Each>
          </View>
        </RailRow>
      </If>
      <RailRow label={uiText("taskUpdated")}>
        <Label variant="small" weight={weight.strong}>
          {taskMoment(item().updatedAt)}
        </Label>
      </RailRow>
      <TaskStepsBlock taskId={item().id} />
      <If when={item().status === "in_review" && !item().children?.length}>
        <TaskReviewActions state={detail.state} />
      </If>
    </View>
  );
}

function RailRow(props: {
  label: string;
  top?: boolean;
  children: JSX.Element;
}) {
  return (
    <View style={{ ...row, alignItems: props.top ? "flex-start" : "center" }}>
      <Label
        variant="caption"
        tone="muted"
        style={{ width: railLabelWidth, flexShrink: 0 }}
      >
        {props.label}
      </Label>
      {props.children}
    </View>
  );
}
