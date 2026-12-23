import { mutationOf } from "../eta-query";

export const captainApi = {
  mutations: {
    setSetting: mutationOf((trpc) => trpc.captain.setSetting),
    decideOperation: mutationOf((trpc) => trpc.captain.decideOperation),
    direct: mutationOf((trpc) => trpc.captain.direct),
  },
};
