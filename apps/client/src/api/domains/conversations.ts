import type { ConversationResults } from "@eta/client-contracts";
import type { ApiTransport } from "../transport";
import { keepPreviousData, queryOptions, skipToken } from "tanstack-query-nsh";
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
        placeholderData: keepPreviousData<ConversationResults["skills"]>,
        meta: { errorPolicy: "silent" as const },
      }),
  },
};
