import type {
  UsageQueryResult,
  UsageSubscriptionsResult,
  UsageWindow,
} from "@eta/client-contracts";
import type { QueryClient } from "tanstack-query-nsh";
import type { ModelPriceCatalog } from "../../shared/usage-model";
import type { ApiTransport } from "../transport";
import { keepPreviousData, queryOptions, skipToken } from "tanstack-query-nsh";
import { parseModelsDevPrices } from "../../shared/usage-model";
import { etaMutationOptions } from "../eta-query";
import { queryKeys } from "../keys";

export const MODELS_DEV_API_URL = "https://models.dev/api.json";
export const MODEL_PRICES_STALE_TIME_MS = 24 * 60 * 60 * 1000;

async function fetchModelPrices(
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<ModelPriceCatalog> {
  const response = await fetchFn(MODELS_DEV_API_URL, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`models.dev responded with ${response.status}`);
  }
  const payload: unknown = await response.json();
  return parseModelsDevPrices(payload);
}

export const usageApi = {
  queries: {
    modelPrices: (fetchFn: typeof fetch = globalThis.fetch) =>
      queryOptions({
        queryKey: queryKeys.usage.modelPrices(),
        queryFn: () => fetchModelPrices(fetchFn),
        staleTime: MODEL_PRICES_STALE_TIME_MS,
        gcTime: MODEL_PRICES_STALE_TIME_MS,
        networkMode: "always",
        meta: { errorPolicy: "silent" as const },
      }),

    report: (
      transport: ApiTransport,
      window: UsageWindow,
      effectiveProvider: string,
    ) =>
      queryOptions({
        queryKey: queryKeys.usage.report(window, effectiveProvider),
        queryFn: transport.host.can("usage.query")
          ? () =>
              transport.trpc.usage.query.query({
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
          ? () => transport.trpc.usage.subscriptions.query({ fresh: false })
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
              ? transport.trpc.llm.refresh.mutate({})
              : Promise.resolve(undefined),
            transport.host.can("usage.subscriptions")
              ? transport.trpc.usage.subscriptions
                  .query({ fresh: true })
                  .catch(() => undefined)
              : Promise.resolve(undefined),
          ]);
          return freshSubs;
        },
        onSuccess: (freshSubs: UsageSubscriptionsResult | undefined) => {
          if (freshSubs) {
            client.setQueryData(queryKeys.usage.subscriptions(), freshSubs);
          }
        },
        invalidates: [queryKeys.usage.reports()],
        errorPolicy: "global" as const,
      }),
  },
};
