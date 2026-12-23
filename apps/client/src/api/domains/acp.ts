import type { AcpArgs } from "@eta/client-contracts";
import type { ApiTransport } from "../transport";
import { mutationOf } from "../eta-query";
import { queryKeys } from "../keys";

/** A test starts the agent's command on its machine, a save writes the machine's acp.json. */
const TEST_TIMEOUT_MS = 60_000;
const SAVE_TIMEOUT_MS = 30_000;

export const acpApi = {
  queries: {
    /** What removing the agent would delete along with it. */
    deletePreview: (
      transport: ApiTransport,
      vars: AcpArgs["deletePreview"],
    ) => ({
      queryKey: queryKeys.acp.deletePreview(vars.machineId ?? "", vars.id),
      queryFn: () => transport.trpc.acp.deletePreview.query(vars),
    }),
  },

  mutations: {
    test: mutationOf((trpc) => trpc.acp.test, { timeoutMs: TEST_TIMEOUT_MS }),
    /** A test of an agent already in the list, on the wire's own timeout. */
    testListed: mutationOf((trpc) => trpc.acp.test),
    save: mutationOf((trpc) => trpc.acp.save, { timeoutMs: SAVE_TIMEOUT_MS }),
    remove: mutationOf((trpc) => trpc.acp.delete),
  },
};
