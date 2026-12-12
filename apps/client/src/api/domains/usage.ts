import type { UsageQueryResult, UsageWindow } from "@eta/client-contracts";
import type { QueryClient } from "tanstack-query-nsh";
import type { ApiTransport } from "../transport";
import { keepPreviousData, queryOptions, skipToken } from "tanstack-query-nsh";
import { etaMutationOptions } from "../eta-query";
import { queryKeys } from "../keys";

export const usageApi = {
  queries: {
    report: (
      transport: ApiTransport,
      window: UsageWindow,
      effectiveProvider: string,
    ) =>
      queryOptions({
        queryKey: queryKeys.usage.report(window, effectiveProvider),
        queryFn: transport.host.can("usage.query")
          ? () =>
              transport.rpc("usage", "query", {
                window,
                provider:
                  effectiveProvider === "all" ? null : effectiveProvider,
              })
          : skipToken,
        placeholderData: keepPreviousData<UsageQueryResult>,
        meta: { errorPolicy: "silent" as const },
      }),

    subscriptions: (transport: ApiTransport) =>
      queryOptions({
        queryKey: queryKeys.usage.subscriptions(),
        queryFn: transport.host.can("usage.subscriptions")
          ? () => transport.rpc("usage", "subscriptions", { fresh: false })
          : skipToken,
        staleTime: 0,
        meta: { errorPolicy: "inline" as const },
      }),
  },

  mutations: {
    refresh: (transport: ApiTransport, client: QueryClient) =>
      etaMutationOptions(transport, {
        mutationFn: async () => {
          const [, freshSubs] = await Promise.all([
            transport.host.can("llm.refresh")
              ? transport.rpc("llm", "refresh", {})
              : Promise.resolve(undefined),
            transport.host.can("usage.subscriptions")
              ? transport
                  .rpc("usage", "subscriptions", { fresh: true })
                  .catch(() => undefined)
              : Promise.resolve(undefined),
          ]);
          return freshSubs;
        },
        onSuccess: (
          freshSubs:
            | Awaited<
                ReturnType<typeof transport.rpc<"usage", "subscriptions">>
              >
            | undefined,
        ) => {
          if (freshSubs) {
            client.setQueryData(queryKeys.usage.subscriptions(), freshSubs);
          }
        },
        invalidates: [queryKeys.usage.reports()],
        errorPolicy: "global" as const,
      }),
  },
};
