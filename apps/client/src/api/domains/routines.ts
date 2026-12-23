import type { RoutineArgs, RoutineFields } from "@eta/client-contracts";
import type { ApiTransport } from "../transport";
import { etaMutationOptions, mutationOf } from "../eta-query";
import { queryKeys } from "../keys";

export const routinesApi = {
  queries: {
    webhookInfo: (
      transport: ApiTransport,
      vars: RoutineArgs["webhookInfo"],
    ) => ({
      queryKey: queryKeys.routines.webhookInfo(vars.routineId),
      queryFn: async () => {
        const info = await transport.trpc.routines.webhookInfo.query(vars);
        return info && typeof info.path === "string" && info.path !== ""
          ? info
          : null;
      },
    }),
  },

  mutations: {
    setEnabled: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: { routineId: string; enabled: boolean }) =>
          transport.trpc.routines.update.mutate(vars),
        optimisticRow: (vars: { routineId: string; enabled: boolean }) => ({
          id: vars.routineId,
          fields: { enabled: vars.enabled },
        }),
      }),

    /** Creates a routine, or writes `fields` to `routineId`. */
    save: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: { routineId?: string; fields: RoutineFields }) =>
          vars.routineId
            ? transport.trpc.routines.update.mutate({
                ...vars.fields,
                routineId: vars.routineId,
              })
            : transport.trpc.routines.create.mutate(vars.fields),
      }),

    confirmDraft: mutationOf((trpc) => trpc.routines.confirmDraft),
    discardDraft: mutationOf((trpc) => trpc.routines.discardDraft),
    seen: mutationOf((trpc) => trpc.routines.seen),
    remove: mutationOf((trpc) => trpc.routines.delete),
    run: mutationOf((trpc) => trpc.routines.run),
    cancelRun: mutationOf((trpc) => trpc.routines.cancelRun),
    feedback: mutationOf((trpc) => trpc.routines.feedback),
    webhookRotate: mutationOf((trpc) => trpc.routines.webhookRotate),
    webhookSetSecret: mutationOf((trpc) => trpc.routines.webhookSetSecret),

    /** A read a button asks for once. */
    webhookUrl: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: RoutineArgs["webhookInfo"]) =>
          transport.trpc.routines.webhookInfo.query(vars),
      }),

    verifyScript: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: RoutineArgs["verifyScript"]) =>
          transport.trpc.routines.verifyScript.query(vars),
      }),
  },
};
