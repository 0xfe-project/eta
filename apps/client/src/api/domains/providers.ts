import { mutationOf } from "../eta-query";

export const providersApi = {
  mutations: {
    setWebSearch: mutationOf((trpc) => trpc.providers.setWebSearch),

    setPrivateNetwork: mutationOf((trpc) => trpc.providers.setPrivateNetwork),
  },
};
