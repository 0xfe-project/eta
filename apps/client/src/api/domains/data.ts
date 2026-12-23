import type { ApiTransport } from "../transport";
import { etaMutationOptions, mutationOf } from "../eta-query";

export const dataApi = {
  mutations: {
    check: mutationOf((trpc) => trpc.data.check),
    backupNow: mutationOf((trpc) => trpc.data.backupNow),
    setSettings: mutationOf((trpc) => trpc.data.setSettings),
    remove: mutationOf((trpc) => trpc.data.delete),
    maintain: mutationOf((trpc) => trpc.data.maintain),
    measureWorktrees: mutationOf((trpc) => trpc.data.measureWorktrees),
    stopWorktrees: mutationOf((trpc) => trpc.data.stopWorktrees),
    reveal: mutationOf((trpc) => trpc.data.reveal),

    /** A read a button asks for once. */
    space: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: () => transport.trpc.data.space.query({}),
      }),
  },
};
