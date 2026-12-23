import type { ApiTransport } from "../transport";
import { etaMutationOptions, mutationOf } from "../eta-query";

export const llmApi = {
  mutations: {
    refresh: mutationOf((trpc) => trpc.llm.refresh),

    setEnabled: mutationOf((trpc) => trpc.llm.setEnabled),

    remove: mutationOf((trpc) => trpc.llm.remove),

    loginStart: mutationOf((trpc) => trpc.llm.loginStart),

    /** A login of its own for each attempt, with the key as its input; answers how it ended. */
    signInWithKey: (transport: ApiTransport) =>
      etaMutationOptions(transport, {
        mutationFn: async (vars: { connector: string; apiKey: string }) => {
          const { login } = await transport.trpc.llm.loginStart.mutate({
            connector: vars.connector,
          });
          const { login: done } = await transport.trpc.llm.loginSubmit.mutate({
            id: login.id,
            apiKey: vars.apiKey,
          });
          return done;
        },
      }),
  },
};
