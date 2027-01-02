import type {
  BoardTaskDetail,
  BoardTaskStatus,
  TaskActivityView,
  TaskArgs,
  TaskBoardSettings,
  TaskDraftTimeout,
  TaskResults,
  TaskRunChoices,
} from "@eta/client-contracts";
import type {
  WorkerListArgs,
  WorkerListResult,
  WorkerStopArgs,
  WorkerStopResult,
} from "../../shared/supervised-workers";
import type { ApiTransport } from "../transport";
import type { SubscriptionReader } from "../use-subscription";
import { queryOptions, skipToken } from "tanstack-query-nsh";
import { etaMutationOptions, mutationOf } from "../eta-query";
import { queryKeys } from "../keys";

type TaskSettingsChange = Omit<Partial<TaskBoardSettings>, "draftTimeout"> & {
  draftTimeout?: Partial<TaskDraftTimeout>;
};

export const tasksApi = {
  queries: {
    source: (transport: ApiTransport, taskId: string | undefined) =>
      queryOptions({
        queryKey: queryKeys.tasks.source(taskId),
        queryFn: taskId
          ? () => transport.trpc.tasks.source.query({ taskId })
          : skipToken,
        staleTime: 2_000,
        meta: { errorPolicy: "silent" as const },
      }),

    workers: (
      transport: ApiTransport,
      args: WorkerListArgs,
      options?: { enabled?: boolean },
    ) =>
      queryOptions({
        queryKey: queryKeys.tasks.workers(
          args.scope ?? "all",
          args.originConversationId,
        ),
        queryFn:
          options?.enabled !== false
            ? () =>
                transport.host.call<WorkerListResult>(
                  "tasks",
                  "listWorkers",
                  args,
                  { silent: true },
                )
            : skipToken,
        staleTime: 2_000,
        meta: { errorPolicy: "silent" as const },
      }),
  },

  subscriptions: {
    detail: (taskId: string | undefined) => ({
      target: taskId ? `tasks.${taskId}` : undefined,
      // Domain-locked predicate: board summary rows must never mark detail ready.
      ready: (reader: SubscriptionReader) =>
        Boolean(
          reader.section<BoardTaskDetail>("task") ??
            reader.section<BoardTaskDetail>("detail"),
        ),
      select: (reader: SubscriptionReader) => {
        const detail =
          reader.section<BoardTaskDetail>("task") ??
          reader.section<BoardTaskDetail>("detail");
        if (!detail) return undefined;
        return {
          detail,
          activity: reader.list<TaskActivityView>("activity"),
        };
      },
    }),
  },

  mutations: {
    update: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: TaskArgs["update"]) =>
          transport.trpc.tasks.update.mutate(vars),
        optimisticRow: (vars: TaskArgs["update"]) => {
          const fields: Record<string, unknown> = {};
          if (vars.status !== undefined) fields.status = vars.status;
          if (vars.title !== undefined) fields.title = vars.title;
          if (vars.description !== undefined)
            fields.description = vars.description;
          return Object.keys(fields).length > 0
            ? { id: vars.taskId, fields }
            : undefined;
        },
        errorPolicy: "global" as const,
      }),

    create: mutationOf((trpc) => trpc.tasks.create),

    confirmDraft: mutationOf((trpc) => trpc.tasks.confirmDraft),

    discardDraft: mutationOf((trpc) => trpc.tasks.discardDraft),

    comment: mutationOf((trpc) => trpc.tasks.comment),

    /** `update` for a change that shows only once the host has it. */
    updateAfterAnswer: mutationOf((trpc) => trpc.tasks.update),

    /** `choose` asks what the move does to the task's runs; `undefined` leaves the task alone. */
    move: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (vars: {
          taskId: string;
          status: BoardTaskStatus;
          choose: () => Promise<TaskRunChoices | undefined>;
        }) => {
          const { taskId, status } = vars;
          const choices = await vars.choose();
          if (choices === undefined) return;
          await transport.host.optimistic(taskId, { status }, () =>
            transport.trpc.tasks.update.mutate({ taskId, status, ...choices }),
          );
        },
      }),

    /** `archive` for one that shows only once the host has stopped the runs. */
    archiveAfterAnswer: mutationOf((trpc) => trpc.tasks.archive),

    addDependency: mutationOf((trpc) => trpc.tasks.addDependency),

    removeDependency: mutationOf((trpc) => trpc.tasks.removeDependency),

    /** Adds `add`, then removes each of `remove` one by one, stopping at the first refusal. */
    changeWaits: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (vars: {
          taskId: string;
          add?: string;
          remove: readonly string[];
        }) => {
          const { taskId } = vars;
          if (vars.add)
            await transport.trpc.tasks.addDependency.mutate({
              taskId,
              dependsOn: vars.add,
            });
          for (const dependsOn of vars.remove)
            await transport.trpc.tasks.removeDependency.mutate({
              taskId,
              dependsOn,
            });
        },
      }),

    /** Comments what is missing, then sends the task back to its executor. */
    sendBack: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (vars: {
          taskId: string;
          body: string;
          clientId: string;
        }) => {
          await transport.trpc.tasks.comment.mutate(vars);
          await transport.trpc.tasks.update.mutate({
            taskId: vars.taskId,
            status: "in_progress",
            start: true,
          });
        },
      }),

    cancelWatch: mutationOf((trpc) => trpc.tasks.cancelWatch),

    stopWorker: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: WorkerStopArgs) =>
          transport.host.call<WorkerStopResult>("tasks", "stopWorker", vars),
      }),

    archive: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: TaskArgs["archive"]) =>
          transport.trpc.tasks.archive.mutate(vars),
        optimisticRow: (vars: TaskArgs["archive"]) => ({
          id: vars.taskId,
          fields: { archivedAt: Date.now() },
        }),
        errorPolicy: "global" as const,
      }),

    unarchive: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: TaskArgs["unarchive"]) =>
          transport.trpc.tasks.unarchive.mutate(vars),
        optimisticRow: (vars: TaskArgs["unarchive"]) =>
          vars.taskId
            ? { id: vars.taskId, fields: { archivedAt: null } }
            : undefined,
        errorPolicy: "global" as const,
      }),

    rerun: mutationOf((trpc) => trpc.tasks.rerun),

    interrupt: mutationOf((trpc) => trpc.tasks.interrupt),

    /** A draft timeout may name only the fields that change: the host keeps the rest. */
    setSettings: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: TaskSettingsChange) =>
          transport.host.call<TaskResults["setSettings"]>(
            "tasks",
            "setSettings",
            vars,
            { silent: true },
          ),
      }),

    remove: mutationOf((trpc) => trpc.tasks.delete),
  },
};
