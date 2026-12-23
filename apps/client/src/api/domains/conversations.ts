import type { ApiTransport } from "../transport";
import { keepPreviousData, queryOptions, skipToken } from "tanstack-query-nsh";
import { etaMutationOptions } from "../eta-query";
import { queryKeys } from "../keys";

export const conversationsApi = {
  queries: {
    skills: (
      transport: ApiTransport,
      conversationId: string,
      options?: { enabled?: boolean },
    ) =>
      queryOptions({
        queryKey: queryKeys.conversations.skills(conversationId),
        queryFn:
          conversationId && options?.enabled !== false
            ? () =>
                transport.trpc.conversations.skills.query({
                  conversationId,
                })
            : skipToken,
        staleTime: 2_000,
        placeholderData: keepPreviousData,
        meta: { errorPolicy: "silent" as const },
      }),
  },

  mutations: {
    unarchive: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: (vars: { conversationId: string }) =>
          transport.trpc.conversations.update.mutate({
            ...vars,
            archived: false,
          }),
        optimisticRow: (vars: { conversationId: string }) => ({
          id: vars.conversationId,
          fields: { archived: false },
        }),
      }),
  },
};
