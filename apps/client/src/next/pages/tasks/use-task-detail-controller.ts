import type {
  BoardTaskDetail,
  BoardTaskStatus,
  BoardTaskView,
  TaskActivityView,
  TaskRunView,
} from "@eta/client-contracts";
import type { useHost } from "../../../services/host";
import type { ArtifactPreviewTarget } from "../../../shared/artifact-preview";
import { signal } from "nsh";
import { tasksApi } from "../../../api/domains/tasks";
import { useSubmit } from "../../../api/use-submit";
import { uiText } from "../../../i18n";
import { taskExecutorId, taskStatusLabel } from "../../../shared/chat-helpers";
import {
  extractTaskPulls,
  extractTaskSummaryComment,
} from "../../../shared/inbox-items";
import { useArchiveAhead } from "../../../shared/task-archive";
import {
  activeExternalWait,
  failedRunAgentId,
  followsSubtasks,
  taskBlockReason,
  taskRunTag,
} from "../../../shared/task-facts";
import {
  confirmNextTaskMove,
  confirmNextTaskRerun,
} from "../../../shared/task-run-confirm";
import {
  isActiveRunStatus,
  tasksRunningUnder,
} from "../../../shared/task-runs";

type HostClient = ReturnType<typeof useHost>;

export function isTaskRunActive(run: TaskRunView): boolean {
  return (
    run.status === "running" ||
    run.status === "starting" ||
    run.status === "queued"
  );
}

export interface NextTaskDetailControllerOptions {
  host: HostClient;
  taskId: () => string;
  detail: () => BoardTaskDetail | undefined;
  summary: () => BoardTaskView | undefined;
  onClose?: () => void;
  onOpenArtifact?: (artifact: ArtifactPreviewTarget, version?: number) => void;
  /** Whether description edits use `updateAfterAnswer` (modal) or `update` (pane). */
  descriptionMutation?: "update" | "updateAfterAnswer";
}

/**
 * Shared headless controller for Next task detail surfaces
 * (`NextTaskDetailModal` and `NextTaskDetailPane`):
 * inline title/description editing, status transitions with confirmation,
 * archive/unarchive, dependency management, watch cancellation, rerun/stop,
 * and artifact preview state.
 */
export function useNextTaskDetailController(
  options: NextTaskDetailControllerOptions,
) {
  const { host } = options;
  const open = { errorPolicy: "banner", lock: "open" } as const;
  const update = useSubmit(tasksApi.mutations.update, open);
  const describe = useSubmit(
    options.descriptionMutation === "updateAfterAnswer"
      ? tasksApi.mutations.updateAfterAnswer
      : tasksApi.mutations.update,
    open,
  );
  const archive = useSubmit(tasksApi.mutations.archive, open);
  const unarchive = useSubmit(tasksApi.mutations.unarchive, open);
  const changeWaits = useSubmit(tasksApi.mutations.changeWaits, open);
  const wait = useSubmit(tasksApi.mutations.addDependency, open);
  const unwait = useSubmit(tasksApi.mutations.removeDependency, open);
  const stopWatching = useSubmit(tasksApi.mutations.cancelWatch, open);
  const rerun = useSubmit(tasksApi.mutations.rerun, open);
  const interrupt = useSubmit(tasksApi.mutations.interrupt, open);
  const archiveAhead = useArchiveAhead();

  const editingTitle = signal(false);
  const titleDraft = signal("");
  const editingDesc = signal(false);
  const descDraft = signal("");
  const depPickerOpen = signal(false);
  const replacingBlock = signal(false);
  const confirmDelete = signal(false);
  const confirmArchive = signal(false);
  const confirmCancel = signal(false);
  const returning = signal(false);
  const previewArtifact = signal<
    { id: string; title: string; version?: number } | undefined
  >(undefined);

  const task = () => options.detail() ?? options.summary();

  const openArtifact = (artifact: {
    id: string;
    title: string;
    version?: number;
  }) => {
    if (options.onOpenArtifact) {
      options.onOpenArtifact(artifact, artifact.version);
    } else {
      previewArtifact.set(artifact);
    }
  };

  async function updateStatus(nextStatus: BoardTaskStatus): Promise<boolean> {
    const currentTask = task();
    if (!currentTask || currentTask.status === nextStatus) return false;
    const execId = taskExecutorId(currentTask);
    const executorName = execId
      ? (host.agent(execId)?.name ?? uiText("taskDeletedAgent"))
      : uiText("theExecutor");
    const res = await confirmNextTaskMove({
      host,
      task: currentTask,
      targetStatus: nextStatus,
      targetStatusLabel: taskStatusLabel(nextStatus),
      executorName,
    });
    if (!res.confirmed) return false;
    await update.run({
      taskId: options.taskId(),
      status: nextStatus,
      ...res.choices,
    });
    return true;
  }

  const activeArchiveTargets = () =>
    tasksRunningUnder(host.tasks(), options.taskId());

  function archiveConfirmed(stopRuns: boolean) {
    confirmArchive.set(false);
    if (stopRuns) {
      void archive.run({ taskId: options.taskId(), stopRuns });
      options.onClose?.();
      return;
    }
    archiveAhead(options.taskId());
    options.onClose?.();
  }

  async function toggleArchive(isArchived: boolean) {
    if (isArchived) {
      await unarchive.run({ taskId: options.taskId() });
      return;
    }
    confirmArchive.set(true);
  }

  function restoreArchived() {
    void unarchive.run({ taskId: options.taskId() });
  }

  async function saveTitle() {
    const next = titleDraft().trim();
    editingTitle.set(false);
    if (!next || next === task()?.title) return;
    await update.run({ taskId: options.taskId(), title: next });
  }

  async function saveDescription() {
    const next = descDraft().trim();
    editingDesc.set(false);
    if (next === (options.detail()?.description ?? "").trim()) return;
    await describe.run({ taskId: options.taskId(), description: next });
  }

  function directCancelledWaits() {
    return (task()?.waitingOn ?? []).filter(
      (edge) => edge.state === "cancelled" && edge.via === null,
    );
  }

  async function clearCancelledWaits() {
    const edges = directCancelledWaits();
    if (!edges.length) return;
    await changeWaits.run({
      taskId: options.taskId(),
      remove: edges.map((edge) => edge.taskId),
    });
  }

  function openReplaceWait() {
    replacingBlock.set(true);
    depPickerOpen.set(true);
  }

  async function addDependency(dependsOnId: string) {
    const replace = replacingBlock();
    replacingBlock.set(false);
    depPickerOpen.set(false);
    const edges = replace ? directCancelledWaits() : [];
    await changeWaits.run({
      taskId: options.taskId(),
      add: dependsOnId,
      remove: edges.map((edge) => edge.taskId),
    });
  }

  async function removeDependency(dependsOnId: string) {
    await unwait.run({ taskId: options.taskId(), dependsOn: dependsOnId });
  }

  async function cancelWatch() {
    await stopWatching.run({ taskId: options.taskId() });
  }

  const canRerun = () => {
    const current = task();
    return (
      !!current &&
      !followsSubtasks(current) &&
      !(current.runStatus && isActiveRunStatus(current.runStatus))
    );
  };

  async function rerunTask() {
    const currentTask = task();
    if (!currentTask) return;
    const execId = taskExecutorId(currentTask);
    const executorName = execId
      ? (host.agent(execId)?.name ?? uiText("taskDeletedAgent"))
      : uiText("theExecutor");
    const confirmed = await confirmNextTaskRerun({
      task: currentTask,
      executorName,
    });
    if (!confirmed) return;
    await rerun.run({ taskId: options.taskId() });
    options.onClose?.();
  }

  async function stopRun(runId: string) {
    await interrupt.run({ taskId: options.taskId(), runId });
  }

  return {
    task,
    editingTitle,
    titleDraft,
    editingDesc,
    descDraft,
    depPickerOpen,
    replacingBlock,
    confirmDelete,
    confirmArchive,
    confirmCancel,
    returning,
    previewArtifact,
    openArtifact,
    updateStatus,
    activeArchiveTargets,
    archiveConfirmed,
    toggleArchive,
    restoreArchived,
    saveTitle,
    saveDescription,
    directCancelledWaits,
    clearCancelledWaits,
    openReplaceWait,
    addDependency,
    removeDependency,
    cancelWatch,
    canRerun,
    rerunTask,
    stopRun,
    mutations: {
      update,
      describe,
      archive,
      unarchive,
      changeWaits,
      wait,
      unwait,
      stopWatching,
      rerun,
      interrupt,
    },
  };
}

/**
 * Shared derived presentation facts for a task detail view (executor, failure
 * attribution, run tag, block reason, active external wait, summary comment,
 * and PR deliverable links).
 */
export function deriveTaskDetailFacts(args: {
  item: () => BoardTaskView;
  detail: () => BoardTaskDetail | undefined;
  activity: () => readonly TaskActivityView[];
  host: HostClient;
  unassignedLabel: () => string;
  blockedFallbackLabel: () => string;
}) {
  const { item, detail, activity, host } = args;
  const execId = () => taskExecutorId(item());
  const assigneeName = () =>
    execId()
      ? (host.agent(execId())?.name ?? uiText("taskDeletedAgent"))
      : args.unassignedLabel();
  const failedByName = () => {
    const id = failedRunAgentId(item(), detail());
    return id === null
      ? undefined
      : (host.agent(id)?.name ?? uiText("taskDeletedAgent"));
  };
  const runTag = () => taskRunTag(item(), Date.now(), failedByName());
  const blockError = () => taskBlockReason(item(), detail());
  const blockedLead = () => {
    const name = failedByName();
    return name
      ? uiText("taskBlockedBy", { name })
      : args.blockedFallbackLabel();
  };
  const watch = () => detail()?.watchDetail ?? activeExternalWait(item());
  const taskSummary = () => extractTaskSummaryComment(activity(), item());
  const pullGroups = () => {
    const summaryId = taskSummary()?.id;
    const otherComments = activity()
      .filter((ev) => ev.kind === "comment" && ev.id !== summaryId)
      .map((ev) => ev.body);
    return extractTaskPulls({
      detail: detail(),
      summary: taskSummary()?.body,
      description: detail()?.description,
      comments: otherComments,
    });
  };
  const deliverables = () => pullGroups().deliverables;
  const primaryRepo = () => deliverables()[0]?.repo;

  return {
    execId,
    assigneeName,
    failedByName,
    runTag,
    blockError,
    blockedLead,
    watch,
    taskSummary,
    pullGroups,
    deliverables,
    primaryRepo,
  };
}
