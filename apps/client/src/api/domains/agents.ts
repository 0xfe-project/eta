import type {
  AgentArgs,
  AgentResults,
  AgentRuntime,
  AgentRuntimeInfo,
  MachineView,
} from "@eta/client-contracts";
import type { QueryClient } from "tanstack-query-nsh";
import type { ApiTransport } from "../transport";
import { keepPreviousData, queryOptions, skipToken } from "tanstack-query-nsh";
import {
  askProbeRuntimeModel,
  askRuntimes,
  mergeProbedRuntimeModels,
  normalizeRuntimeMachineId,
  RUNTIMES_TIMEOUT_MS,
} from "../../shared/agent-runtimes";
import { etaMutationOptions, mutationOf } from "../eta-query";
import { queryKeys } from "../keys";

type PersonaAgent = AgentArgs["create"] & { persona: string };

const RUNTIMES_STALE_TIME_MS = 60_000;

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
        placeholderData: keepPreviousData,
        meta: { errorPolicy: "silent" as const },
      });
    },
  },

  mutations: {
    create: mutationOf((trpc) => trpc.agents.create),
    update: mutationOf((trpc) => trpc.agents.update),
    remove: mutationOf((trpc) => trpc.agents.delete),

    /** One runtime's sign-in and plan usage. A read, run from the row that opens it. */
    runtimeAccount: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: AgentArgs["runtimeAccount"]) =>
          transport.trpc.agents.runtimeAccount.query(vars, {
            context: { timeoutMs: RUNTIMES_TIMEOUT_MS },
          }),
      }),

    /**
     * Creates one agent after another and stops at the first refusal. `skip` is asked right
     * before each, `started` and `created` report it.
     */
    createInTurn: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (vars: {
          agents: readonly PersonaAgent[];
          skip: (agent: PersonaAgent) => boolean;
          started: (agent: PersonaAgent) => void;
          created: (agent: PersonaAgent) => void;
        }) => {
          for (const agent of vars.agents) {
            if (vars.skip(agent)) continue;
            vars.started(agent);
            await transport.trpc.agents.create.mutate(agent);
            vars.created(agent);
          }
        },
      }),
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

  /** Lazily probe a single ACP model's `thought_level` options and update the cached runtime list. */
  probeRuntimeModel: async (
    queryClient: QueryClient,
    transport: ApiTransport,
    args: {
      runtime: AgentRuntime;
      modelId: string;
      machineId: string | null | undefined;
      machines?: readonly MachineView[];
    },
  ): Promise<AgentResults["probeModel"]> => {
    const normalized = normalizeRuntimeMachineId(args.machineId, args.machines);
    const result = await askProbeRuntimeModel(transport.host, {
      runtime: args.runtime,
      modelId: args.modelId,
      machineId: normalized,
    });
    queryClient.setQueryData<AgentRuntimeInfo[]>(
      queryKeys.agents.runtimes(normalized),
      (prev) =>
        prev ? mergeProbedRuntimeModels(prev, args.runtime, result) : prev,
    );
    return result;
  },
};
