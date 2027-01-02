import type {
  BoardTaskDetail,
  BoardTaskView,
  TaskActivityView,
  TaskActor,
  TaskArchivedFilter,
  TaskArgs,
  TaskPullRequestView,
  TaskWorkspaceMode,
  WorkerListScope,
  WorkerStopReceipt,
  WorkerSummaryView,
} from "@eta/client-contracts";
/**
 * The `tasks` plugin: the board on the wire.
 *
 * `tasks` is eager, the whole board as one list; every task is a target of its own (`tasks.<id>`)
 * with its detail and its activity, made when the task is and taken away when it is deleted. What
 * the actions do is the board's (`board.ts`); this file reads the arguments and publishes. Every
 * action here is the user's: an agent changes the board with its tools. An agent's task is drafted
 * and confirmed by the user (`confirmDraft`); the user's own, from the page's form, is made by
 * `create`, whose call is the user pressing "Create" (`TaskBoard.make`).
 */
import type { CallFrame } from "@eta/client-wire-proto";
import type { AttachmentStore } from "../conversations/attachments";
import type { SettingStore } from "../settings/store";
import type {
  DependencyInput,
  FieldsInput,
  NewTaskInput,
  TaskBoard,
} from "./board";
import type { TaskRunner } from "./runner";
import type { TaskSteps } from "./steps";
import type { WorkerStoreFilter } from "./store";
import type { WorkspaceChoice } from "./tools";
import type { TaskUsageStore } from "./usage";
import type { WorkspaceResolver, WorkspaceTaskResolver } from "./workspace";
import {
  TASK_ARCHIVED_FILTERS,
  WORKER_LIST_SCOPES,
  WORKER_TERMINAL_PHASES,
} from "@eta/client-contracts";
import { Args, productPlugin, publish } from "../wire";
import { boardSettings, saveBoardSettings } from "./archiver";

export interface TasksDeps {
  board: TaskBoard;
  runner: TaskRunner;
  /** What the tasks' runs used, in tokens (`tasks.usage`, and each task's `usage` section). */
  usage?: Pick<
    TaskUsageStore,
    "ofTask" | "onChange" | "ancestorsOf" | "briefs"
  >;
  /** The plan of each task's executor (each task's `steps` section). */
  steps?: Pick<TaskSteps, "ofRuns" | "onChange">;
  /** The workspace a task made in a conversation gets, when its parent does not say. */
  workspaceFor?: WorkspaceChoice;
  /** Full resolver mapping `"auto"` / `"worktree"` / `"local"` / `<adapterId>` into `{ mode, adapter }`. */
  workspaceResolve?: WorkspaceResolver;
  /** Task-scoped resolver validating explicit compensating `workspace` updates. */
  workspaceTaskResolve?: WorkspaceTaskResolver;
  /** Where the board's settings (how soon quiet tasks are archived) are kept. */
  settings: Pick<SettingStore, "get" | "set">;
  /** The settings changed: a shorter wait may have made tasks due now. */
  settingsChanged?: () => void;
  /** Files attached to comments (`attach`, `unattach`, `attachment`). */
  attachments?: AttachmentStore;
  /** Supervised stop hook wired to `WorkerSupervisor.stopWorker` for `tasks.stopWorker`. */
  workerStop?:
    | ((
        args: TaskArgs["stopWorker"],
      ) => Promise<WorkerStopReceipt> | WorkerStopReceipt)
    | undefined;
  /** Live worker-round change notifications from `WorkerSupervisor` (never pushes board `tasks`). */
  onWorkerChange?:
    | ((listener: (taskId: string) => void) => () => void)
    | undefined;
}

const TERMINAL_PHASES = new Set<string>(WORKER_TERMINAL_PHASES);

function workerScopeOf(value: unknown): WorkerListScope {
  if (value === undefined) return "all";
  if (!(WORKER_LIST_SCOPES as readonly unknown[]).includes(value)) {
    throw new TypeError(
      `tasks.listWorkers: scope must be one of ${WORKER_LIST_SCOPES.join(", ")}`,
    );
  }
  return value as WorkerListScope;
}

function workerVisibilityOf(value: unknown): "ephemeral" | "all" {
  if (value === undefined || value === "ephemeral") return "ephemeral";
  if (value === "all") return "all";
  throw new TypeError(
    'tasks.listWorkers: visibility must be "ephemeral" or "all"',
  );
}

/** `archived` as a call sends it: absent is the board without the archived tasks. */
function archivedFilterOf(
  value: unknown,
  call: string,
): TaskArchivedFilter | undefined {
  if (value === undefined) return undefined;
  if (!(TASK_ARCHIVED_FILTERS as readonly unknown[]).includes(value))
    throw new TypeError(
      `${call}: archived is ${TASK_ARCHIVED_FILTERS.join(" or ")}`,
    );
  return value as TaskArchivedFilter;
}

const USER: TaskActor = { kind: "user", agentId: null };

/** The fields a call may carry, as strings: the board says which are valid. */
function fieldsOf(args: Args): FieldsInput {
  return {
    title: args.optionalString("title"),
    description: args.optionalString("description"),
    status: args.optionalString("status"),
  };
}

/** `confirmDraft`'s `edits`: an object of the same fields plus optional `branch`, or nothing. */
function editsOf(call: CallFrame): FieldsInput & { branch?: string } {
  const raw = (call.args as Record<string, unknown> | undefined)?.edits;
  if (raw === undefined) return {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new TypeError("tasks.confirmDraft: edits must be an object");
  const args = new Args({ ...call, args: raw });
  const branch = args.optionalString("branch");
  return {
    ...fieldsOf(args),
    ...(branch === undefined ? {} : { branch }),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A list of batch indexes; absent is none. */
function indexesOf(value: unknown, what: string): number[] | undefined {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    !value.every((n) => typeof n === "number" && Number.isInteger(n))
  )
    throw new TypeError(`tasks.create: ${what} must be a list of integers`);
  return value as number[];
}

/** A task's `base`: a string, the empty one being HEAD; absent is derived. */
function baseOf(value: unknown, i: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string")
    throw new TypeError(`tasks.create: tasks[${i}].base must be a string`);
  return value;
}

/** A task's `branch`: an optional string naming a semantic git branch for `worktree` mode. */
function branchOf(value: unknown, i: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string")
    throw new TypeError(`tasks.create: tasks[${i}].branch must be a string`);
  return value;
}

/** `create`'s `tasks`: what each one is, as the board reads it (`NewTaskInput`). */
function newTasksOf(call: CallFrame): NewTaskInput[] {
  const raw = (call.args as Record<string, unknown> | undefined)?.tasks;
  if (!Array.isArray(raw) || raw.length === 0)
    throw new TypeError("tasks.create: tasks must be a list of at least one");
  return raw.map((entry, i) => {
    if (!isObject(entry))
      throw new TypeError(`tasks.create: tasks[${i}] must be an object`);
    const args = new Args({ ...call, args: entry });
    const dependsOn = entry.dependsOn ?? [];
    if (!Array.isArray(dependsOn))
      throw new TypeError(`tasks.create: tasks[${i}].dependsOn must be a list`);
    return {
      title: args.string("title"),
      description: args.optionalString("description"),
      assignee: args.string("assignee"),
      dependsOn: dependsOn.map((edge, j): DependencyInput => {
        if (!isObject(edge) || typeof edge.task !== "string")
          throw new TypeError(
            `tasks.create: tasks[${i}].dependsOn[${j}] needs a task`,
          );
        return { task: edge.task, requireDone: edge.requireDone === true };
      }),
      after: indexesOf(entry.after, `tasks[${i}].after`),
      under: args.optionalInteger("under"),
      base: baseOf(entry.base, i),
      branch: branchOf(entry.branch, i),
    };
  });
}

const PR_URL_PATTERN =
  /https:\/\/(?:github\.com|[\w.-]+\.ghe\.com|git\.[\w.-]+)\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/#][^\s)>\]"'`]*)?/g;

function extractSummaryPullRequests(
  activity: readonly TaskActivityView[],
  task: BoardTaskView,
): TaskPullRequestView[] {
  const executorId =
    task.assigneeAgentId ??
    (task.createdBy.kind === "agent" ? task.createdBy.agentId : null);
  let movedIndex = -1;
  for (let i = activity.length - 1; i >= 0; i -= 1) {
    const entry = activity[i]!;
    if (entry.kind === "status" && entry.data.to === task.status) {
      movedIndex = i;
      break;
    }
  }
  const isExecutorComment = (entry: TaskActivityView) =>
    entry.kind === "comment" &&
    entry.actor.kind === "agent" &&
    (executorId === null || entry.actor.agentId === executorId) &&
    !!entry.body?.trim();
  let summary: TaskActivityView | undefined;
  if (movedIndex >= 0) {
    for (let i = movedIndex - 1; i >= 0; i -= 1) {
      if (isExecutorComment(activity[i]!)) {
        summary = activity[i];
        break;
      }
    }
  }
  if (!summary) {
    for (let i = activity.length - 1; i >= 0; i -= 1) {
      if (isExecutorComment(activity[i]!)) {
        summary = activity[i];
        break;
      }
    }
  }
  const body = summary?.body ?? "";
  if (!body) return [];
  const seen = new Set<string>();
  const out: TaskPullRequestView[] = [];
  for (const match of body.matchAll(PR_URL_PATTERN)) {
    const repo = match[1]!;
    const number = Number(match[2]);
    const key = `${repo.toLowerCase()}#${number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const originMatch = /^https:\/\/[^/]+/.exec(match[0]);
    const baseUrl = `${originMatch ? originMatch[0] : "https://github.com"}/${repo}/pull/${number}`;
    out.push({
      url: baseUrl,
      repo,
      number,
      state: "open",
      source: "summary",
    });
  }
  return out;
}

export function tasksPlugin(deps: TasksDeps, applied: () => void) {
  const { board, runner, workspaceFor, settings, usage, steps } = deps;
  const attachmentsOf = (): AttachmentStore => {
    if (deps.attachments === undefined)
      throw new Error("this host takes no files with a comment");
    return deps.attachments;
  };
  /** The task's id, once it is known to exist: a file is only ever a real task's. */
  const taskOf = (taskId: string): string => {
    const task = board.find(taskId);
    if (task === undefined) throw new Error(`no such task: ${taskId}`);
    return task.id;
  };
  // The board's tasks with their usage in brief, read in one pass for the whole list.
  /** A task with what its parked run waits on (background work or an external watch). */
  const withRuntimeState = <T extends BoardTaskView>(task: T): T => {
    const pending = runner.pendingOf(task.id);
    const activeWatch = runner.activeWatchOf(task.id);
    const pullRequest = runner.pullRequestBadgeOf(task.id);
    if (
      pending === undefined &&
      activeWatch === undefined &&
      pullRequest === undefined
    ) {
      return task;
    }
    return {
      ...task,
      ...(pending === undefined ? {} : { pending }),
      ...(activeWatch === undefined ? {} : { activeWatch }),
      ...(pullRequest === undefined ? {} : { pullRequest }),
    };
  };
  const detailOf = (id: string): BoardTaskDetail | undefined => {
    const detail = board.detail(id);
    if (detail === undefined) return undefined;
    const watchDetail = runner.watchDetailOf(id);
    const fromWatch = runner.pullRequestsOf(id, detail.workspace.branch);
    const fromSummary = extractSummaryPullRequests(board.activity(id), detail);
    const mergedPrs: TaskPullRequestView[] = [...fromWatch];
    const seenKeys = new Set(
      mergedPrs.map((pr) => `${pr.repo.toLowerCase()}#${pr.number}`),
    );
    for (const pr of fromSummary) {
      const key = `${pr.repo.toLowerCase()}#${pr.number}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        mergedPrs.push(pr);
      }
    }
    const enriched: BoardTaskDetail = {
      ...detail,
      ...(watchDetail === undefined ? {} : { watchDetail }),
      ...(mergedPrs.length > 0 ? { pullRequests: mergedPrs } : {}),
    };
    return withRuntimeState(enriched);
  };
  const listed = (all: BoardTaskView[]): BoardTaskView[] => {
    const tasks = all.map(withRuntimeState);
    if (usage === undefined) return tasks;
    const { own, withSubtasks } = usage.briefs();
    return tasks.map((task) => ({
      ...task,
      usage: own.get(task.id) ?? null,
      ...(withSubtasks.has(task.id)
        ? { usageWithSubtasks: withSubtasks.get(task.id)! }
        : {}),
    }));
  };

  const listedWorkers = (
    filter: WorkerStoreFilter = {},
  ): WorkerSummaryView[] => {
    const items = board.listWorkerSummaries(filter);
    if (usage === undefined) return items;
    const { own } = usage.briefs();
    return items.map((worker) => ({
      ...worker,
      usage: own.get(worker.workerId) ?? null,
    }));
  };

  return productPlugin(
    "tasks",
    (ctx) => {
      const { wire } = ctx;
      const targets = new Map<string, () => void>();
      const workerIds = new Set<string>();
      const workerOrigins = new Map<
        string,
        { conversationId: string | null; originTaskId: string | null }
      >();
      const originTargets = new Map<string, () => void>();

      const ensureOriginTarget = (
        kind: "conv" | "task",
        originId: string | null,
      ): void => {
        if (originId === null) return;
        const targetName = `tasks.workers.${kind}.${originId}`;
        if (originTargets.has(targetName)) return;
        originTargets.set(
          targetName,
          publish(wire, targetName, {
            list: () =>
              listedWorkers(
                kind === "conv"
                  ? { originConversationId: originId }
                  : { originTaskId: originId },
              ),
          }),
        );
      };

      const trackWorker = (id: string): void => {
        const record = board.find(id, { includeEphemeral: true });
        if (record?.visibility !== "ephemeral") return;
        workerIds.add(id);
        workerOrigins.set(id, {
          conversationId: record.originConversationId,
          originTaskId: record.originTaskId,
        });
        ensureOriginTarget("conv", record.originConversationId);
        ensureOriginTarget("task", record.originTaskId);
      };

      const isWorkerTask = (id: string): boolean => {
        if (workerIds.has(id)) return true;
        return (
          board.find(id, { includeEphemeral: true })?.visibility === "ephemeral"
        );
      };

      const pushWorkerTargets = (id: string, immediate: boolean): void => {
        const push = immediate ? wire.pushNow.bind(wire) : wire.push.bind(wire);
        push("tasks.workers");
        const origin = workerOrigins.get(id);
        if (origin?.conversationId) {
          const name = `tasks.workers.conv.${origin.conversationId}`;
          if (originTargets.has(name)) push(name);
        }
        if (origin?.originTaskId) {
          const name = `tasks.workers.task.${origin.originTaskId}`;
          if (originTargets.has(name)) push(name);
        }
      };

      const add = (id: string): void => {
        trackWorker(id);
        if (targets.has(id)) return;
        targets.set(
          id,
          publish(wire, `tasks.${id}`, {
            task: () => detailOf(id)!,
            activity: () => board.activity(id),
            ...(usage === undefined
              ? {}
              : { usage: () => usage.ofTask(id, true) }),
            ...(steps === undefined
              ? {}
              : { steps: () => steps.ofRuns(board.detail(id)!.runs) }),
          }),
        );
      };
      // Every task (board and supervised worker) gets its detail target on startup for reconnects.
      for (const task of board.listAll({ archived: "include" })) add(task.id);

      const offs = [
        publish(
          wire,
          "tasks",
          {
            list: () => listed(board.list()),
            archived: () => listed(board.list({ archived: "only" })),
            drafts: () => board.pendingDrafts(),
            settings: () => boardSettings(settings),
          },
          { eager: true },
        ),

        // Lazy aggregate target for supervised workers; never pushes on board-only snapshots.
        publish(wire, "tasks.workers", {
          list: () => listedWorkers(),
        }),

        // A run's tokens were counted: its task's page moved, and so did every task above it,
        // whose section adds its subtasks in. Paced: a busy run is counted on every request.
        usage?.onChange((taskId) => {
          if (isWorkerTask(taskId)) {
            trackWorker(taskId);
            if (targets.has(taskId)) wire.push(`tasks.${taskId}`);
            pushWorkerTargets(taskId, false);
            return;
          }
          wire.push("tasks");
          for (const id of [taskId, ...usage.ancestorsOf(taskId)])
            if (targets.has(id)) wire.push(`tasks.${id}`);
        }) ?? (() => undefined),

        // A step of the executor's plan moved: its task's page, paced like the usage.
        steps?.onChange((taskId) => {
          if (targets.has(taskId)) wire.push(`tasks.${taskId}`);
        }) ?? (() => undefined),

        deps.onWorkerChange?.((taskId) => {
          add(taskId);
          if (targets.has(taskId)) wire.pushNow(`tasks.${taskId}`);
          pushWorkerTargets(taskId, true);
        }) ?? (() => undefined),

        wire.handle("tasks", "source", (call) => ({
          result: { source: board.source(new Args(call).string("taskId")) },
        })),

        wire.handle("tasks", "usage", (call) => {
          if (usage === undefined)
            throw new Error("tasks.usage: this host does not count usage");
          const args = new Args(call);
          const taskId = args.string("taskId");
          if (board.detail(taskId) === undefined)
            throw new Error(`tasks.usage: no task ${taskId}`);
          return {
            result: {
              usage: usage.ofTask(
                taskId,
                args.optionalBoolean("includeSubtasks") ?? false,
              ),
            },
          };
        }),

        wire.handle("tasks", "list", (call) => {
          const archived = archivedFilterOf(
            (call.args as Record<string, unknown> | undefined)?.archived,
            "tasks.list",
          );
          return { result: { tasks: listed(board.list({ archived })) } };
        }),

        wire.handle("tasks", "archive", (call) => {
          const args = new Args(call);
          const task = board.archive(args.string("taskId"), USER, {
            stopRuns: args.optionalBoolean("stopRuns"),
          });
          return { result: { task } };
        }),

        wire.handle("tasks", "unarchive", (call) => {
          const args = new Args(call);
          const one = args.optionalString("taskId");
          const ids = [
            ...(one === undefined ? [] : [one]),
            ...args.strings("taskIds"),
          ];
          if (ids.length === 0)
            throw new Error("tasks.unarchive needs taskId or taskIds");
          return { result: { tasks: board.unarchive(ids, USER) } };
        }),

        wire.handle("tasks", "setSettings", (call) => {
          const raw = (call.args ?? {}) as Record<string, unknown>;
          const saved = saveBoardSettings(settings, {
            archiveAfterDays: raw.archiveAfterDays,
            reactToResults: raw.reactToResults,
            captainAcceptance: raw.captainAcceptance,
            autoAnswerAsks: raw.autoAnswerAsks,
            draftTimeout: raw.draftTimeout,
            crossGroupMode: raw.crossGroupMode,
            maxAutoWakeLimit: raw.maxAutoWakeLimit,
          });
          wire.pushNow("tasks");
          wire.pushNow("captain");
          deps.settingsChanged?.();
          return { result: { settings: saved } };
        }),

        // A run parked on background work, or that work moving: the card and the page say so.
        runner.onPending((taskId) => {
          if (isWorkerTask(taskId)) {
            if (targets.has(taskId)) wire.pushNow(`tasks.${taskId}`);
            pushWorkerTargets(taskId, true);
            return;
          }
          wire.pushNow("tasks");
          if (targets.has(taskId)) wire.pushNow(`tasks.${taskId}`);
        }),

        // An external wait created, updated, or ended: the card and the page say so.
        runner.onWatch((taskId) => {
          if (isWorkerTask(taskId)) {
            if (targets.has(taskId)) wire.pushNow(`tasks.${taskId}`);
            pushWorkerTargets(taskId, true);
            return;
          }
          wire.pushNow("tasks");
          if (targets.has(taskId)) wire.pushNow(`tasks.${taskId}`);
        }),

        board.onDraftsChange(() => {
          wire.pushNow("tasks");
        }),

        board.onChange(({ taskId, kind, visibility }) => {
          const ephemeral = visibility === "ephemeral" || isWorkerTask(taskId);
          if (kind === "created") add(taskId);
          if (kind === "removed") {
            targets.get(taskId)?.();
            targets.delete(taskId);
          }
          if (ephemeral) {
            if (kind !== "removed") wire.pushNow(`tasks.${taskId}`);
            pushWorkerTargets(taskId, true);
            if (kind === "removed") {
              workerIds.delete(taskId);
              workerOrigins.delete(taskId);
            }
            return;
          }
          wire.pushNow("tasks");
          if (kind !== "removed") wire.pushNow(`tasks.${taskId}`);
        }),

        wire.handle("tasks", "update", async (call) => {
          const args = new Args(call);
          const taskId = args.string("taskId");
          const workspaceArg = args.optionalString("workspace");
          let workspaceSelection:
            | { mode: TaskWorkspaceMode; adapter: string | null }
            | undefined;
          if (workspaceArg !== undefined) {
            board.assertCanSwitchWorkspace(taskId);
            if (deps.workspaceTaskResolve === undefined) {
              throw new Error(
                "workspace switching is not configured on this host",
              );
            }
            workspaceSelection = await deps.workspaceTaskResolve(
              taskId,
              workspaceArg,
            );
          }
          const task = board.update(
            taskId,
            {
              ...fieldsOf(args),
              ...(workspaceSelection === undefined
                ? {}
                : { workspaceSelection }),
            },
            USER,
            {
              start: args.optionalBoolean("start"),
              stopRun: args.optionalBoolean("stopRun"),
            },
          );
          return { result: { task } };
        }),

        wire.handle("tasks", "moveAnswer", (call) => {
          const args = new Args(call);
          return {
            result: {
              answer: board.moveAnswer(
                args.string("taskId"),
                args.string("status"),
              ),
            },
          };
        }),

        wire.handle("tasks", "comment", (call) => {
          const args = new Args(call);
          return {
            result: board.comment(
              args.string("taskId"),
              args.optionalString("body") ?? "",
              USER,
              {
                clientId: args.optionalString("clientId"),
                mentions: args.strings("mentions"),
                attachments: args.strings("attachments"),
                wake: args.optionalBoolean("wake"),
              },
            ),
          };
        }),

        // Whom a draft comment of the user would wake, for the composer to say before it is sent.
        wire.handle("tasks", "commentRoute", (call) => {
          const args = new Args(call);
          return {
            result: {
              route: board.routeComment(args.string("taskId"), USER, {
                mentions: args.strings("mentions"),
                wake: args.optionalBoolean("wake"),
              }),
            },
          };
        }),

        // A comment's files, as a message's: uploaded first, claimed by the comment that carries them.
        wire.handle("tasks", "attach", async (call) => {
          const args = new Args(call);
          const taskId = args.string("taskId");
          const attachment = await attachmentsOf().receive({
            owner: { taskId: taskOf(taskId) },
            uploadId: args.string("uploadId"),
            name: args.string("name"),
            contentType:
              args.optionalString("contentType") || "application/octet-stream",
            index: args.integer("index"),
            last: args.optionalBoolean("last") ?? false,
            data: args.optionalString("data") ?? "",
          });
          return { result: { attachment } };
        }),

        wire.handle("tasks", "unattach", async (call) => {
          const args = new Args(call);
          return {
            result: {
              removed: await attachmentsOf().remove(
                { taskId: taskOf(args.string("taskId")) },
                args.string("attachmentId"),
              ),
            },
          };
        }),

        wire.handle("tasks", "attachment", async (call) => {
          const args = new Args(call);
          return {
            result: await attachmentsOf().picture(
              { taskId: taskOf(args.string("taskId")) },
              args.string("attachmentId"),
            ),
          };
        }),

        wire.handle("tasks", "delete", (call) => {
          const taskId = new Args(call).string("taskId");
          board.remove(taskId);
          return { result: { taskId } };
        }),

        wire.handle("tasks", "link", (call) => {
          const args = new Args(call);
          const conversationId = args.nullableString("conversationId");
          if (conversationId === undefined)
            throw new Error("tasks.link needs conversationId (or null)");
          const task = board.link(args.string("taskId"), conversationId, USER);
          return { result: { task } };
        }),

        wire.handle("tasks", "interrupt", (call) => {
          const args = new Args(call);
          const taskId = args.string("taskId");
          board.assertBoardTask(taskId, "interrupt");
          return {
            result: {
              task: runner.interrupt(taskId, args.string("runId")),
            },
          };
        }),

        wire.handle("tasks", "cancelWatch", (call) => {
          const taskId = new Args(call).string("taskId");
          board.assertBoardTask(taskId, "cancelWatch");
          runner.cancelWatch(taskId);
          return { result: { task: detailOf(taskId)! } };
        }),

        wire.handle("tasks", "rerun", (call) => {
          const taskId = new Args(call).string("taskId");
          board.assertBoardTask(taskId, "rerun");
          const { task, run } = runner.rerun(taskId);
          const { taskId: _, ...view } = run;
          return { result: { task, run: view } };
        }),

        wire.handle("tasks", "listWorkers", (call) => {
          const raw = (call.args ?? {}) as Record<string, unknown>;
          const args = new Args(call);
          const scope = workerScopeOf(raw.scope);
          const visibility = workerVisibilityOf(raw.visibility);
          const originConversationId = args.optionalString(
            "originConversationId",
          );
          const originMessageId = args.optionalString("originMessageId");
          const originTaskId = args.optionalString("originTaskId");
          const originAgentId = args.optionalString("originAgentId");
          const requestedLimit = args.optionalInteger("limit") ?? 50;
          if (requestedLimit < 1 || requestedLimit > 200) {
            throw new RangeError(
              "tasks.listWorkers: limit must be between 1 and 200",
            );
          }
          const cursorRaw = args.optionalString("cursor");
          const offset = cursorRaw === undefined ? 0 : Number(cursorRaw);
          if (!Number.isInteger(offset) || offset < 0) {
            throw new TypeError("tasks.listWorkers: invalid cursor");
          }
          const all = listedWorkers({
            originConversationId,
            originMessageId,
            originTaskId,
            originAgentId,
            visibility,
          });
          const activeCount = all.filter(
            (w) => !TERMINAL_PHASES.has(w.phase),
          ).length;
          const filtered =
            scope === "active"
              ? all.filter((w) => !TERMINAL_PHASES.has(w.phase))
              : scope === "completed"
                ? all.filter((w) => TERMINAL_PHASES.has(w.phase))
                : all;
          const page = filtered.slice(offset, offset + requestedLimit);
          const nextCursor =
            offset + page.length < filtered.length
              ? String(offset + page.length)
              : null;
          return {
            result: {
              workers: page,
              activeCount,
              totalCount: filtered.length,
              nextCursor,
            },
          };
        }),

        wire.handle("tasks", "stopWorker", async (call) => {
          const args = new Args(call);
          const workerId = args.string("workerId");
          const worker = board.find(workerId, { includeEphemeral: true });
          if (worker === undefined || worker.visibility !== "ephemeral") {
            throw new Error(`no such supervised worker: ${workerId}`);
          }
          if (deps.workerStop === undefined) {
            throw new Error(
              "supervised worker stop is not configured on this host",
            );
          }
          const receipt = await deps.workerStop({
            workerId: worker.id,
            generation: args.optionalInteger("generation"),
            reason: args.optionalString("reason"),
            cleanupWorktree: args.optionalBoolean("cleanupWorktree"),
          });
          if (targets.has(worker.id)) wire.pushNow(`tasks.${worker.id}`);
          pushWorkerTargets(worker.id, true);
          return { result: { receipt } };
        }),

        wire.handle("tasks", "addDependency", (call) => {
          const args = new Args(call);
          const task = board.addDependency(
            args.string("taskId"),
            args.string("dependsOn"),
            { requireDone: args.optionalBoolean("requireDone") },
            USER,
          );
          return { result: { task } };
        }),

        wire.handle("tasks", "removeDependency", (call) => {
          const args = new Args(call);
          const task = board.removeDependency(
            args.string("taskId"),
            args.string("dependsOn"),
            USER,
          );
          return { result: { task } };
        }),

        wire.handle("tasks", "setParent", (call) => {
          const args = new Args(call);
          const parent = args.nullableString("parent");
          if (parent === undefined)
            throw new Error("tasks.setParent needs parent (or null)");
          const task = board.setParent(args.string("taskId"), parent, USER);
          return { result: { task } };
        }),

        wire.handle("tasks", "create", async (call) => {
          const args = new Args(call);
          const tasks = newTasksOf(call);
          const parent = args.optionalString("parent");
          const conversationId = args.optionalString("conversationId");
          const workspaceArg = args.optionalString("workspace");
          let chosenMode: TaskWorkspaceMode | undefined;
          let chosenAdapter: string | null | undefined;
          if (workspaceArg === "local" || workspaceArg === "worktree") {
            chosenMode = workspaceArg;
            chosenAdapter = workspaceArg === "local" ? "local" : undefined;
          } else if (workspaceArg !== undefined) {
            if (
              deps.workspaceResolve !== undefined &&
              conversationId !== undefined
            ) {
              const resolved = await deps.workspaceResolve(
                conversationId,
                workspaceArg,
              );
              chosenMode = resolved.mode;
              chosenAdapter = resolved.adapter;
            } else {
              throw new TypeError(
                'tasks.create: workspace must be "auto", "worktree", "local", or a registered adapter id (with conversationId)',
              );
            }
          } else if (parent === undefined && conversationId !== undefined) {
            if (deps.workspaceResolve !== undefined) {
              const resolved = await deps.workspaceResolve(
                conversationId,
                undefined,
              );
              chosenMode = resolved.mode;
              chosenAdapter = resolved.adapter;
            } else {
              chosenMode = await workspaceFor?.(conversationId, undefined);
            }
          }
          const made = board.make(
            {
              tasks,
              parent,
              conversationId,
              status: args.optionalString("status"),
              workspace: chosenMode,
              workspaceAdapter: chosenAdapter,
            },
            USER,
          );
          return { result: { tasks: made } };
        }),

        wire.handle("tasks", "workspaceFor", async (call) => {
          const args = new Args(call);
          const parent = args.optionalString("parent");
          if (parent !== undefined && parent.trim() !== "")
            return { result: { mode: board.workspaceOf(parent) } };
          const conversationId = args.optionalString("conversationId");
          if (conversationId === undefined)
            throw new TypeError(
              "tasks.workspaceFor needs a parent or a conversationId",
            );
          const mode =
            (await workspaceFor?.(conversationId, undefined)) ?? "local";
          return { result: { mode } };
        }),

        wire.handle("tasks", "confirmDraft", (call) => {
          const args = new Args(call);
          return {
            result: board.confirmDraft({
              conversationId: args.string("conversationId"),
              messageId: args.string("messageId"),
              edits: editsOf(call),
            }),
          };
        }),

        wire.handle("tasks", "discardDraft", (call) => {
          const args = new Args(call);
          return {
            result: board.discardDraft({
              conversationId: args.string("conversationId"),
              messageId: args.string("messageId"),
            }),
          };
        }),
      ];

      return () => {
        for (const off of offs.splice(0)) off();
        for (const off of targets.values()) off();
        targets.clear();
        for (const off of originTargets.values()) off();
        originTargets.clear();
      };
    },
    applied,
  );
}
