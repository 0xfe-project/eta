import { mutationOf } from "../eta-query";

export const sessionsApi = {
  mutations: {
    stopTask: mutationOf((trpc) => trpc.sessions.stopTask),
  },
};
