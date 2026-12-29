import type {
  ArtifactView,
  AttachmentView,
  BoardTaskDetail,
  BoardTaskStatus,
  BoardTaskView,
  TaskActivityView,
  TaskRunView,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import { effect, signal } from "nsh";
import { tasksApi } from "../../api/domains/tasks";
import { createSubmitLock, useSubmit } from "../../api/use-submit";
import { showToast } from "../../components/toast";
import { uiText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import { useLoadState } from "../../services/load-status";
import { problemText } from "../../services/problem-text";
import { randomUUID } from "../../shared/random-uuid";
import { confirmMove } from "./run-confirm";
import { isActiveRunStatus } from "./run-log";

export type TaskDetailState = ReturnType<typeof createTaskDetailState>;

/** What the comment box does as a comment goes (`post`). */
export interface CommentHooks {
  /** It is on its way (each try): the box gives it up. */
  sent?: () => void;
  /** The host refused it: the box takes it back. */
  failed?: () => void;
  /** The host has it. */
  done?: () => void;
}

export function createTaskDetailState(props: {
  id: string;
  layout: Layout;
  docked?: boolean;
}) {
  const host = useHost();
  const retryTick = signal(0);
  const target = () => `tasks.${props.id}`;
  follow(() => {
    retryTick();
    return target();
  });
  const task = () => host.section<BoardTaskDetail>(target(), "task");
  const missing = () => Boolean(host.state().missing[target()]);
  const retryTask = () => {
    retryTick.update((count) => count + 1);
    host.reconnect();
  };
  const load = useLoadState({
    targets: () => [target()],
    ready: () => task() !== undefined,
  });
  const listed = () =>
    host.tasks().some((item) => item.id === props.id) ||
    host
      .list<{ id: string }>("tasks", "archived")
      .some((item) => item.id === props.id);
  // Seen on the board once: one just made, not listed yet, is not taken for deleted.
  const seen = signal(false);
  effect(() => {
    if (listed()) seen.set(true);
  });
  /** Deleted, here or elsewhere (the board had it and has it no more), or not on this host. */
  const gone = () =>
    (seen() && !!host.state().targets.tasks && !listed()) ||
    load.failure() === "missing";
  const pendingComments = signal<TaskActivityView[]>([]);
  /**
   * The host's timeline, then the comments on their way. The host shows a comment (its row, with
   * the `clientId` it was sent with) before it answers the call: from then the row on its way is
   * not drawn, so a comment is on the timeline once at every moment.
   */
  const activity = () => {
    const hostItems = host.list<TaskActivityView>(target(), "activity");
    const pending = pendingComments();
    if (!pending.length) return hostItems;
    const landed = new Set<unknown>();
    for (const entry of hostItems)
      if (entry.kind === "comment" && entry.data.clientId !== undefined)
        landed.add(entry.data.clientId);
    const going = pending.filter((entry) => !landed.has(entry.data.clientId));
    return going.length ? [...hostItems, ...going] : hostItems;
  };
  const posting = signal(false);
  let lastStatusTarget: BoardTaskStatus | undefined;
  const archive = signal(false);
  const editing = signal(false);
  const panel = signal(false);
  const plan = signal(false);
  const editTitle = signal("");
  const editDescription = signal("");
  /** The desktop page's title and description, each edited in place on its own. */
  const renaming = signal(false);
  const describing = signal(false);
  const log = signal<TaskRunView | undefined>(undefined);
  /** The artifact the timeline opened, at the version its entry names. */
  const artifact = signal<
    { artifact: ArtifactView; version?: number } | undefined
  >(undefined);
  const status = signal(false);
  /** The status a change is on its way to, until the host answers. */
  const changing = signal<BoardTaskStatus | undefined>(undefined);
  /** Why the last status change failed, under the status until the menu opens again. */
  const statusError = signal("");
  const review = signal<"done" | "todo" | undefined>(undefined);
  const feedback = signal("");
  /** One submit at a time across the page, its dialogs and its fields. */
  const lock = createSubmitLock();
  const submitting = lock.pending;
  const locked = { errorPolicy: "banner", lock } as const;
  const comment = useSubmit(tasksApi.mutations.comment, locked);
  const changeWaits = useSubmit(tasksApi.mutations.changeWaits, locked);
  const interrupt = useSubmit(tasksApi.mutations.interrupt, locked);
  const cancelWatching = useSubmit(tasksApi.mutations.cancelWatch, locked);
  /** Title, description and status: each says its own failure where it was changed. */
  const update = useSubmit(tasksApi.mutations.update, {
    errorPolicy: "inline",
    lock: "open",
  });
  const replacing = signal(false);
  const cancelling = signal(false);
  const search = signal("");
  const executor = () =>
    host.agent(task()?.assigneeAgentId ?? task()?.createdBy.agentId);
  const activeArchiveTargets = () => {
    const current = task();
    if (!current) return [];
    const byId = new Map(host.tasks().map((item) => [item.id, item]));
    return [...byId.values()].filter((item) => {
      if (!item.runStatus || !isActiveRunStatus(item.runStatus)) return false;
      let next: BoardTaskView | undefined = item;
      while (next) {
        if (next.id === current.id) return true;
        next = next.parentId ? byId.get(next.parentId) : undefined;
      }
      return false;
    });
  };
  /**
   * Over a parent's comment box, as on the web: a task with subtasks does not run itself, so its
   * comment starts no run. Not while a run of its executor is going (one splitting the task), since
   * that run does read it. Every task takes comments, whatever its status (the host's rule).
   */
  const parentHint = (item: BoardTaskDetail) =>
    item.subtasks != null &&
    !item.runs.some(
      (run) => run.agentId === null && isActiveRunStatus(run.status),
    );
  const cancelledEdges = () =>
    (task()?.waitingOn ?? []).filter(
      (edge) => edge.state === "cancelled" && edge.via === null,
    );
  let feedbackId: string | undefined;
  const phone = () => props.layout === "phone";
  const side = () => props.layout === "desktop" && !props.docked;
  /** The last comment tried, with its id: a retry of the same words is the same comment. */
  let attempt: { key: string; id: string } | undefined;
  /**
   * Posts a comment optimistically (reusing idempotent `clientId` on retry). `hooks.sent` is
   * called as it goes (the box empties then, not when the host answers), `hooks.failed` when the
   * host refused it (the box takes it back), `hooks.done` once the host has it. A failure says so
   * in a toast whose Retry posts the same comment again, with the same `clientId`.
   */
  async function post(
    text: string,
    mentions: string[] = [],
    attachments: readonly AttachmentView[] = [],
    hooks: CommentHooks = {},
    /** `false`: a note, which wakes nobody (#790). */
    wake?: false,
  ): Promise<boolean> {
    const body = text.trim();
    if ((!body && !attachments.length) || posting()) return false;
    posting.set(true);
    // The same words with the same files: a retry of the same comment.
    const key = JSON.stringify([
      body,
      attachments.map((file) => file.id),
      wake ?? null,
    ]);
    if (attempt?.key !== key) attempt = { key, id: randomUUID() };
    const clientId = attempt.id;
    // Drawn as the host will draw it, so nothing moves when the host's row takes its place.
    const optimisticRow: TaskActivityView = {
      id: `optimistic-${clientId}`,
      kind: "comment",
      actor: { kind: "user", agentId: null },
      body,
      runId: null,
      data: {
        clientId,
        ...(mentions.length ? { mentions } : {}),
        ...(attachments.length ? { attachments } : {}),
      },
      createdAt: Date.now(),
    };
    pendingComments.update((all) => [
      ...all.filter((entry) => entry.id !== optimisticRow.id),
      optimisticRow,
    ]);
    hooks.sent?.();
    try {
      await host.call("tasks", "comment", {
        taskId: props.id,
        body,
        clientId,
        mentions: mentions.length ? mentions : undefined,
        attachments: attachments.length
          ? attachments.map((file) => file.id)
          : undefined,
        wake,
      });
      attempt = undefined;
      hooks.done?.();
      return true;
    } catch (problem) {
      hooks.failed?.();
      showToast({
        title: uiText("saveFailed"),
        body: problem instanceof Error ? problem.message : String(problem),
        tone: "red",
        action: {
          label: uiText("retry"),
          onPress: () => void post(text, mentions, attachments, hooks, wake),
        },
      });
      return false;
    } finally {
      pendingComments.update((all) =>
        all.filter((entry) => entry.id !== optimisticRow.id),
      );
      posting.set(false);
    }
  }
  function toastSaveFailed(problem: unknown, retry: () => void) {
    showToast({
      title: uiText("saveFailed"),
      body: problem instanceof Error ? problem.message : String(problem),
      tone: "red",
      action: { label: uiText("retry"), onPress: retry },
    });
  }
  function applyTitle(title: string) {
    void update.run(
      { taskId: props.id, title },
      {
        onError: (problem) => {
          editTitle.set(title);
          toastSaveFailed(problem, () => applyTitle(title));
        },
      },
    );
  }
  /** Saves the title being edited in place optimistically; an empty or unchanged one is dropped. */
  function saveTitle() {
    const title = editTitle().trim();
    if (!renaming()) return;
    renaming.set(false);
    if (!title || title === task()?.title) return;
    applyTitle(title);
  }
  function applyDescription(text: string) {
    void update.run(
      { taskId: props.id, description: text },
      {
        onError: (problem) => {
          editDescription.set(text);
          toastSaveFailed(problem, () => applyDescription(text));
        },
      },
    );
  }
  /** Saves `text` (the description editor's Markdown) optimistically; rolls back and preserves text on error. */
  function saveDescription(text: string) {
    editDescription.set(text);
    describing.set(false);
    applyDescription(text);
  }
  function retryStatus() {
    if (lastStatusTarget) void change(lastStatusTarget);
  }
  /**
   * Changes the status ahead of the host (#380): every place that shows the task shows the new
   * status at once, and the menu, the sheet or the dialog that asked closes. If the host refuses
   * it, the old status comes back and why is said under the status, where it was changed (not in
   * the app's error strip too).
   */
  async function change(next: BoardTaskStatus) {
    if (submitting()) return;
    // The current status again changes nothing: no call, as on the web.
    if (next === task()?.status) {
      status.set(false);
      return;
    }
    status.set(false);
    cancelling.set(false);
    review.set(undefined);
    // What the move does to the task's runs, asked when the host says it is not plain (#790).
    const choices = await confirmMove(host, props.id, next);
    if (choices === undefined) return;
    lastStatusTarget = next;
    statusError.set("");
    changing.set(next);
    void update
      .run(
        { taskId: props.id, status: next, ...choices },
        {
          onError: (problem) =>
            statusError.set(
              uiText("statusChangeFailed", { message: problemText(problem) }),
            ),
        },
      )
      .then(() => {
        if (changing() === next) changing.set(undefined);
      });
  }
  function submitReview(next: "done" | "todo") {
    if (next === "done") {
      void change("done");
      return;
    }
    const body = feedback().trim();
    if (!body) return;
    feedbackId ??= randomUUID();
    void comment.run(
      { taskId: props.id, body, clientId: feedbackId },
      {
        onSuccess: () => {
          feedbackId = undefined;
          feedback.set("");
          review.set(undefined);
        },
      },
    );
  }
  function resolveBlock(replacement?: string) {
    void changeWaits.run(
      {
        taskId: props.id,
        add: replacement,
        remove: cancelledEdges().map((edge) => edge.taskId),
      },
      { onSuccess: () => replacing.set(false) },
    );
  }
  function updateFeedback(value: string) {
    if (!submitting() && value !== feedback()) {
      feedbackId = undefined;
      feedback.set(value);
    }
  }
  function stop(run: TaskRunView) {
    void interrupt.run({ taskId: props.id, runId: run.id });
  }
  function cancelWatch() {
    void cancelWatching.run({ taskId: props.id });
  }
  return {
    id: props.id,
    activity,
    task,
    missing,
    retryTask,
    load,
    gone,
    posting,
    retryStatus,
    archive,
    editing,
    panel,
    plan,
    editTitle,
    editDescription,
    renaming,
    describing,
    saveTitle,
    saveDescription,
    log,
    artifact,
    status,
    changing,
    statusError,
    review,
    feedback,
    lock,
    submitting,
    replacing,
    cancelling,
    search,
    executor,
    activeArchiveTargets,
    parentHint,
    phone,
    side,
    post,
    change,
    submitReview,
    resolveBlock,
    stop,
    cancelWatch,
    updateFeedback,
  };
}
