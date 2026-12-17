import type { AgentRuntimeInfo, MachineView } from "@eta/client-contracts";
import type { QueryClient } from "tanstack-query-nsh";
import type { ApiTransport } from "../transport";
import { keepPreviousData, queryOptions, skipToken } from "tanstack-query-nsh";
import {
  askRuntimes,
  normalizeRuntimeMachineId,
} from "../../shared/agent-runtimes";
import { queryKeys } from "../keys";

export const RUNTIMES_STALE_TIME_MS = 60_000;

export const agentsApi = {
  queries: {
    runtimes: (
      transport: ApiTransport,
      machineId: string | null | undefined,
      options?: {
        enabled?: boolean;
        machines?: readonly MachineView[];
      },
    ) => {
      const normalized = normalizeRuntimeMachineId(
        machineId,
        options?.machines,
      );
      return queryOptions({
        queryKey: queryKeys.agents.runtimes(normalized),
        queryFn:
          options?.enabled !== false && transport.host.can("agents.runtimes")
            ? () => askRuntimes(transport.host, normalized)
            : skipToken,
        staleTime: RUNTIMES_STALE_TIME_MS,
        placeholderData: keepPreviousData<AgentRuntimeInfo[]>,
        meta: { errorPolicy: "silent" as const },
      });
    },
  },

  /**
   * Forces a fresh `agents.runtimes` probe (`fresh: true`) bypassing the host's cache,
   * and updates the `QueryClient` entry for the normalized machine key.
   */
  reprobeRuntimes: (
    queryClient: QueryClient,
    transport: ApiTransport,
    machineId: string | null | undefined,
    machines?: readonly MachineView[],
  ): Promise<AgentRuntimeInfo[]> => {
    const normalized = normalizeRuntimeMachineId(machineId, machines);
    return queryClient.fetchQuery({
      queryKey: queryKeys.agents.runtimes(normalized),
      queryFn: () => askRuntimes(transport.host, normalized, true),
      staleTime: 0,
      meta: { errorPolicy: "silent" as const },
    });
  },
};
