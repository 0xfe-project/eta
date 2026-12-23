import type { DiagnosticsArgs } from "@eta/client-contracts";
import type { ApiTransport } from "../transport";
import { Clipboard } from "nsh";
import { logProblem } from "../../services/problem-text";
import { etaMutationOptions, mutationOf } from "../eta-query";
import { queryKeys } from "../keys";
import { thrownBy } from "../use-submit";

export const diagnosticsApi = {
  queries: {
    /** A host that cannot say is only logged: asking is not the user's doing. */
    sources: (transport: ApiTransport) => ({
      queryKey: queryKeys.diagnostics.sources(),
      queryFn: () =>
        transport.trpc.diagnostics.sources.query({}).catch((error: unknown) => {
          logProblem(thrownBy(error));
          throw error;
        }),
    }),
  },

  mutations: {
    clear: mutationOf((trpc) => trpc.diagnostics.clear),
    setExport: mutationOf((trpc) => trpc.diagnostics.setExport),
    setHeader: mutationOf((trpc) => trpc.diagnostics.setHeader),
    testExport: mutationOf((trpc) => trpc.diagnostics.testExport),

    /** A read a button asks for once. */
    bundle: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: DiagnosticsArgs["bundle"]) =>
          transport.trpc.diagnostics.bundle.query(vars),
      }),

    copyReport: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async () => {
          const report = await transport.trpc.diagnostics.report.query({});
          await Clipboard.writeText(report.text);
        },
      }),
  },
};
