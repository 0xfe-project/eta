import type {
  BoardTaskDetail,
  BoardTaskStatus,
  TaskActivityView,
  TaskArgs,
  TaskRunChoices,
} from "@eta/client-contracts";
import type { ApiTransport } from "../transport";
import type { SubscriptionReader } from "../use-subscription";
import { etaMutationOptions, mutationOf } from "../eta-query";

export const tasksApi = {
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
        errorPolicy: "global" as const,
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
        errorPolicy: "global" as const,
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
        errorPolicy: "global" as const,
      }),

    cancelWatch: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: TaskArgs["cancelWatch"]) =>
          transport.trpc.tasks.cancelWatch.mutate(vars),
        errorPolicy: "global" as const,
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

    rerun: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: TaskArgs["rerun"]) =>
          transport.trpc.tasks.rerun.mutate(vars),
        errorPolicy: "global" as const,
      }),

    interrupt: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: TaskArgs["interrupt"]) =>
          transport.trpc.tasks.interrupt.mutate(vars),
        errorPolicy: "global" as const,
      }),

    remove: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: TaskArgs["delete"]) =>
          transport.trpc.tasks.delete.mutate(vars),
        errorPolicy: "global" as const,
      }),
  },
};
