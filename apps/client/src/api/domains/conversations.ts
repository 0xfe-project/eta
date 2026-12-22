import type { ConversationArgs } from "@eta/client-contracts";
import type { ApiTransport } from "../transport";
import { keepPreviousData, queryOptions, skipToken } from "tanstack-query-nsh";
import { etaMutationOptions, mutationOf } from "../eta-query";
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

    /** A change that shows only once the host has it. */
    updateAfterAnswer: mutationOf((trpc) => trpc.conversations.update),

    invite: mutationOf((trpc) => trpc.conversations.invite),

    remove: mutationOf((trpc) => trpc.conversations.remove),

    setSteward: mutationOf((trpc) => trpc.conversations.setSteward),

    stop: mutationOf((trpc) => trpc.conversations.stop),

    recall: mutationOf((trpc) => trpc.conversations.recall),

    cancelWatch: mutationOf((trpc) => trpc.conversations.cancelWatch),

    releaseSession: mutationOf((trpc) => trpc.conversations.releaseSession),

    resetContext: mutationOf((trpc) => trpc.conversations.resetContext),

    /**
     * Creates the directory's project unless `projectId` names it, then the conversation in it.
     * `onProject` hears the project, and only then is `conversation` read.
     */
    createInDirectory: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async ({
          machineId,
          path,
          projectId,
          onProject,
          conversation,
        }: {
          machineId: string;
          path: string;
          projectId?: string;
          onProject?: (projectId: string) => void;
          conversation: () => Omit<ConversationArgs["create"], "projectId">;
        }) => {
          const id =
            projectId ??
            (
              await transport.trpc.projects.create.mutate({
                machineId,
                path,
              })
            ).project.id;
          onProject?.(id);
          const created = await transport.trpc.conversations.create.mutate({
            projectId: id,
            ...conversation(),
          });
          return { projectId: id, conversationId: created.conversation.id };
        },
      }),
  },
};
